"""Local Excel-backed task planner. Run: python app.py."""
from datetime import datetime, timedelta
from pathlib import Path
from threading import RLock
from uuid import uuid4
import hashlib
import json
import math
import os
import shutil

from flask import Flask, jsonify, request, send_file
from openpyxl import Workbook, load_workbook

ROOT = Path(__file__).resolve().parent
FIELDS = ['id', 'description', 'status', 'tags', 'effort', 'start', 'end', 'notes', 'order', 'created', 'updated']
DEFAULTS = {'statuses': ['未开始', '进行中', '已完成', '已暂停'], 'tags': ['BUG', '现网问题', '功能开发', '优化', '测试']}


def stamp():
    return datetime.now().isoformat(timespec='seconds')


def date_value(value):
    return datetime.fromisoformat(str(value))


def normalize(task):
    task = dict(task)
    task['description'] = str(task.get('description', '')).strip()
    if not task['description']:
        raise ValueError('请填写任务说明')
    if len(task['description']) > 10000:
        raise ValueError('任务说明过长')
    task['effort'] = float(task.get('effort', 1))
    if not math.isfinite(task['effort']) or not 0 <= task['effort'] <= 36500:
        raise ValueError('工作量必须是 0～36500 之间的数值')
    start = date_value(task['start'])
    if start.tzinfo:
        raise ValueError('开始时间请使用本地时间')
    task['start'] = start.isoformat(timespec='minutes')
    task['end'] = (start + timedelta(days=task['effort'])).isoformat(timespec='minutes')
    task['status'] = str(task.get('status', '未开始')).strip() or '未开始'
    tags = task.get('tags', [])
    if not isinstance(tags, list):
        raise ValueError('标签必须是列表')
    task['tags'] = list(dict.fromkeys(str(t).strip() for t in tags if str(t).strip()))
    task['notes'] = str(task.get('notes', ''))
    return task


def plan(tasks, payload):
    tasks = [dict(t) for t in tasks]
    action = payload.get('action')
    old = next((t for t in tasks if t['id'] == payload.get('id')), None)
    if action in ('update', 'delete') and old is None:
        raise ValueError('任务不存在，请刷新页面')
    if action == 'create':
        task = normalize(payload.get('task', {}))
        task.update(id=str(uuid4()), created=stamp(), updated=stamp())
        after = payload.get('after')
        index = next((i + 1 for i, t in enumerate(tasks) if t['id'] == after), len(tasks))
        tasks.insert(index, task)
        delta = timedelta(days=task['effort'])
        following = tasks[index + 1:]
    elif action == 'update':
        index = tasks.index(old)
        task = normalize({**old, **payload.get('task', {})})
        task.update(id=old['id'], created=old['created'], updated=stamp())
        delta = date_value(task['end']) - date_value(old['end'])
        tasks[index] = task
        following = tasks[index + 1:]
    elif action == 'delete':
        index = tasks.index(old)
        tasks.pop(index)
        delta = -timedelta(days=old['effort'])
        following = tasks[index:]
    else:
        raise ValueError('未知操作')
    if payload.get('cascade', True):
        for t in following:
            if t['status'] == '已完成':
                continue
            t['start'] = (date_value(t['start']) + delta).isoformat(timespec='minutes')
            t['end'] = (date_value(t['end']) + delta).isoformat(timespec='minutes')
            if delta:
                t['updated'] = stamp()
    for i, t in enumerate(tasks):
        t['order'] = i
    return tasks


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = RLock()
        if not self.path.exists():
            self.write([], DEFAULTS)

    def revision(self):
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def read(self):
        book = load_workbook(self.path, data_only=True)
        try:
            tasks = []
            for row in book['Tasks'].iter_rows(min_row=2, values_only=True):
                if not row[0]:
                    continue
                t = dict(zip(FIELDS, row))
                t['tags'] = json.loads(t['tags'] or '[]')
                for key in ('start', 'end', 'created', 'updated'):
                    if isinstance(t[key], datetime):
                        t[key] = t[key].isoformat(timespec='minutes')
                t['notes'] = t['notes'] or ''
                tasks.append(normalize(t))
            config = {key: [str(row[0]) for row in book[sheet].iter_rows(min_row=2, values_only=True) if row[0]] for key, sheet in [('tags', 'Tags'), ('statuses', 'Statuses')]}
            return sorted(tasks, key=lambda t: int(t['order'])), config
        finally:
            book.close()

    def write(self, tasks, config):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        book = Workbook()
        sheet = book.active
        sheet.title = 'Tasks'
        sheet.append(FIELDS)
        for t in tasks:
            sheet.append([json.dumps(t[f], ensure_ascii=False) if f == 'tags' else t.get(f, '') for f in FIELDS])
        for key, name in [('tags', 'Tags'), ('statuses', 'Statuses')]:
            ws = book.create_sheet(name)
            ws.append([key])
            for value in config[key]:
                ws.append([value])
        for ws in book:
            ws.freeze_panes = 'A2'
            ws.auto_filter.ref = ws.dimensions
            for column in ws.columns:
                ws.column_dimensions[column[0].column_letter].width = 24
                for cell in column:
                    if isinstance(cell.value, str):
                        cell.data_type = 's'  # Treat Excel formula-like user text as literal text.
        temp = self.path.with_suffix('.tmp')
        try:
            book.save(temp)
            if self.path.exists():
                backup = self.path.parent / 'backups'
                backup.mkdir(exist_ok=True)
                shutil.copy2(self.path, backup / (datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '.xlsx'))
                for file in sorted(p for p in backup.glob('*.xlsx') if not p.name.startswith('manual-'))[:-20]:
                    file.unlink()
            os.replace(temp, self.path)
        finally:
            book.close()
            temp.unlink(missing_ok=True)


def create_app(path=None):
    app = Flask(__name__, static_folder='static', static_url_path='/static')
    store = Store(path or ROOT / 'data' / 'tasks.xlsx')
    app.config['MAX_CONTENT_LENGTH'] = 1024 * 1024

    @app.get('/')
    def index():
        return app.send_static_file('index.html')

    @app.get('/api/tasks')
    def get_tasks():
        with store.lock:
            tasks, config = store.read()
            return jsonify(tasks=tasks, config=config, revision=store.revision())

    @app.post('/api/tasks')
    def mutate():
        # Only same-origin browser requests may mutate the local workbook.
        if request.headers.get('X-Task-App') != '1':
            return jsonify(error='非法请求'), 403
        with store.lock:
            payload = request.get_json()
            if payload.get('revision') != store.revision():
                return jsonify(error='数据已被其他页面或 Excel 修改，请刷新后重试'), 409
            tasks, config = store.read()
            result = plan(tasks, payload)
            before = {t['id']: t for t in tasks}
            changes = [{'description': t['description'], 'before': before[t['id']]['start'], 'after': t['start'], 'end': t['end']} for t in result if t['id'] in before and t['start'] != before[t['id']]['start']]
            if payload.get('preview'):
                return jsonify(changes=changes)
            for t in result:
                config['tags'] = list(dict.fromkeys(config['tags'] + t['tags']))
                config['statuses'] = list(dict.fromkeys(config['statuses'] + [t['status']]))
            store.write(result, config)
            return jsonify(tasks=result, config=config, revision=store.revision())

    @app.get('/api/export')
    def export():
        from io import BytesIO
        with store.lock:
            return send_file(BytesIO(store.path.read_bytes()), download_name='tasks.xlsx', as_attachment=True)

    @app.get('/api/backups')
    def list_backups():
        with store.lock:
            directory = store.path.parent / 'backups'
            return jsonify(backups=[dict(name=p.name, size=p.stat().st_size,
                                         created=datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec='seconds'),
                                         manual=p.name.startswith('manual-'))
                                    for p in sorted(directory.glob('*.xlsx'), reverse=True) if not p.is_symlink()])

    @app.post('/api/backups')
    def create_backup():
        if request.headers.get('X-Task-App') != '1':
            return jsonify(error='非法请求'), 403
        with store.lock:
            directory = store.path.parent / 'backups'
            directory.mkdir(exist_ok=True)
            name = 'manual-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '.xlsx'
            shutil.copy2(store.path, directory / name)
            os.utime(directory / name, None)
            return jsonify(name=name), 201

    @app.route('/api/backups/<name>', methods=['GET', 'DELETE'])
    def backup_file(name):
        with store.lock:
            directory = store.path.parent / 'backups'
            file = directory / name
            if Path(name).name != name or '/' in name or '\\' in name or file.suffix != '.xlsx' or file.is_symlink() or not file.is_file():
                return jsonify(error='备份不存在'), 404
            if request.method == 'DELETE':
                if request.headers.get('X-Task-App') != '1':
                    return jsonify(error='非法请求'), 403
                file.unlink()
                return jsonify(deleted=name)
            from io import BytesIO
            return send_file(BytesIO(file.read_bytes()), download_name=name, as_attachment=True)

    @app.errorhandler(ValueError)
    @app.errorhandler(KeyError)
    @app.errorhandler(TypeError)
    @app.errorhandler(OverflowError)
    def invalid(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(PermissionError)
    def locked(error):
        return jsonify(error='Excel 文件正被占用，请关闭 Excel 后重试'), 423

    return app


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=5000)
    args = parser.parse_args()
    print(f'任务管理系统：http://127.0.0.1:{args.port}')
    create_app().run(host='127.0.0.1', port=args.port, debug=False)
