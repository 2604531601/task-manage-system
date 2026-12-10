import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

from scripts.background_service import acquire_lock


@unittest.skipUnless(os.name == 'nt', 'Windows background service')
class BackgroundTests(unittest.TestCase):
    def test_lock_rejects_duplicate_and_can_be_reacquired(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'lock'
            first = acquire_lock(path)
            try:
                with self.assertRaises(RuntimeError):
                    acquire_lock(path)
            finally:
                first.close()
            acquire_lock(path).close()

    def test_background_http_logs_and_recovery_after_forced_exit(self):
        # Real HTTP + Excel persistence, isolated from the user's workbook and port.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                port = sock.getsockname()[1]
            command = [sys.executable, '-c',
                       'from scripts.background_service import serve; import sys; '
                       'serve(sys.argv[1], int(sys.argv[2]), sys.argv[3])',
                       str(root / 'runtime'), str(port), str(root / 'tasks.xlsx')]
            for attempt in range(2):
                process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                try:
                    response = None
                    for _ in range(80):
                        if process.poll() is not None:
                            self.fail('Background service exited during startup')
                        try:
                            with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/tasks', timeout=.3) as request:
                                response = json.load(request)
                            break
                        except OSError:
                            time.sleep(.1)
                    self.assertIsNotNone(response)
                    self.assertEqual(response['tasks'], [])
                    pid = json.loads((root / 'runtime' / 'service.json').read_text())['pid']
                    self.assertGreater(pid, 0)
                    # Windows venv launchers may create a child interpreter.
                    self.assertTrue((root / 'tasks.xlsx').exists())
                    self.assertTrue((root / 'runtime' / 'service.log').exists())
                finally:
                    subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    process.wait(timeout=10)


if __name__ == '__main__':
    unittest.main()
