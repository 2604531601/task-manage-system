import tempfile
import unittest
from pathlib import Path
from app import create_app, plan, normalize


def task(name, start, effort=1, status='未开始'):
    return normalize(dict(id=name, description=name, start=start, effort=effort,
                          status=status, tags=['BUG'], notes='', created='', updated='', order=0))


class SchedulingTests(unittest.TestCase):
    def test_manual_backups_survive_retention_restart_download_and_delete(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'tasks.xlsx'
            client = create_app(path).test_client()
            headers = {'X-Task-App': '1'}
            original = client.get('/api/tasks').json
            payload = dict(action='create', revision=original['revision'],
                           task=task('历史任务', '2026-12-10'), cascade=False)
            saved = client.post('/api/tasks', json=payload, headers=headers).json
            contents = path.read_bytes()
            self.assertEqual(client.post('/api/backups').status_code, 403)
            response = client.post('/api/backups', headers=headers)
            self.assertEqual(response.status_code, 201)
            name = response.json['name']
            self.assertEqual(path.read_bytes(), contents)
            self.assertEqual(client.get('/api/backups/' + name).data, contents)
            for _ in range(22):
                saved = client.post('/api/tasks', json=dict(action='update', id=saved['tasks'][0]['id'],
                                    task={'notes': '保留数据'}, revision=saved['revision']), headers=headers).json
            restarted = create_app(path).test_client()
            self.assertEqual(restarted.get('/api/tasks').json, saved)
            backups = restarted.get('/api/backups').json['backups']
            self.assertEqual(len(backups), 21)
            self.assertIn(name, [b['name'] for b in backups])
            self.assertEqual(restarted.delete('/api/backups/' + name).status_code, 403)
            self.assertEqual(restarted.delete('/api/backups/tasks.xlsx', headers=headers).status_code, 404)
            self.assertEqual(restarted.delete('/api/backups/' + name, headers=headers).status_code, 200)
            self.assertEqual(restarted.get('/api/backups/' + name).status_code, 404)
            self.assertEqual(restarted.get('/api/tasks').json, saved)

    def test_middle_insert_cross_half_and_fixed_completed(self):
        tasks = [task('A', '2026-06-29'), task('B', '2026-06-30'), task('C', '2026-07-01', status='已完成'), task('D', '2026-07-04')]
        result = plan(tasks, dict(action='create', after='A', task=task('new', '2026-06-30', 2)))
        self.assertEqual([t['description'] for t in result], ['A', 'new', 'B', 'C', 'D'])
        self.assertEqual(result[2]['start'], '2026-07-02T00:00')
        self.assertEqual(result[3]['start'], '2026-07-01T00:00')
        self.assertEqual(result[4]['start'], '2026-07-06T00:00')
        self.assertEqual(tasks[1]['start'], '2026-06-30T00:00')

    def test_fractional_effort_update_delete_and_no_cascade(self):
        tasks = [task('A', '2026-12-10', .5), task('B', '2026-12-10T12:00')]
        self.assertEqual(tasks[0]['end'], '2026-12-10T12:00')
        result = plan(tasks, dict(action='update', id='A', task={'effort': 1}))
        self.assertEqual(result[1]['start'], '2026-12-11T00:00')
        result = plan(result, dict(action='delete', id='A'))
        self.assertEqual(result[0]['start'], '2026-12-10T00:00')
        result = plan(tasks, dict(action='update', id='A', task={'effort': 2}, cascade=False))
        self.assertEqual(result[1]['start'], tasks[1]['start'])

    def test_status_change_keeps_dates_and_manual_start_moves_suffix(self):
        tasks = [task('A', '2026-12-10'), task('B', '2026-12-14')]
        result = plan(tasks, dict(action='update', id='A', task={'status': '已完成'}))
        self.assertEqual(result[1]['start'], tasks[1]['start'])
        result = plan(tasks, dict(action='update', id='A', task={'start': '2026-12-12'}))
        self.assertEqual(result[1]['start'], '2026-12-16T00:00')

    def test_excel_roundtrip_preview_conflict_and_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'tasks.xlsx'
            client = create_app(path).test_client()
            original = client.get('/api/tasks').json
            payload = dict(action='create', revision=original['revision'], task=task('=SUM(A1)', '2026-12-10', .5), preview=True)
            headers = {'X-Task-App': '1'}
            self.assertEqual(client.post('/api/tasks', json=payload, headers=headers).status_code, 200)
            self.assertEqual(client.get('/api/tasks').json['tasks'], [])
            payload['preview'] = False
            result = client.post('/api/tasks', json=payload, headers=headers)
            self.assertEqual(result.status_code, 200)
            reloaded = create_app(path).test_client().get('/api/tasks').json
            self.assertEqual(reloaded['tasks'][0]['description'], '=SUM(A1)')
            self.assertEqual(reloaded['tasks'][0]['end'], '2026-12-10T12:00')
            self.assertEqual(client.post('/api/tasks', json=payload, headers=headers).status_code, 409)
            payload['revision'] = reloaded['revision']
            payload['task']['effort'] = -1
            self.assertEqual(client.post('/api/tasks', json=payload, headers=headers).status_code, 400)
            self.assertEqual(client.post('/api/tasks', json=payload).status_code, 403)
            self.assertEqual(client.get('/api/export').status_code, 200)
            with client.get('/') as response:
                self.assertEqual(response.status_code, 200)


if __name__ == '__main__':
    unittest.main()
