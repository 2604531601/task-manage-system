"""Hidden Windows entry point; managed by windows.ps1, no auto-registration."""
import atexit
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def acquire_lock(path):
    import msvcrt
    handle = open(path, 'a+b')
    handle.seek(0)
    try:
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        handle.close()
        raise RuntimeError('Background service is already running')
    return handle


class LogStream:
    def __init__(self, logger, level):
        self.logger, self.level = logger, level

    def write(self, text):
        if text.strip():
            self.logger.log(self.level, text.rstrip())
        return len(text)

    def flush(self):
        pass

    def isatty(self):
        return False


def serve(runtime=None, port=5000, workbook=None):
    runtime = Path(runtime or ROOT / 'data' / 'runtime')
    runtime.mkdir(parents=True, exist_ok=True)
    # The OS releases the lock even when a process is forcibly stopped.
    lock = acquire_lock(runtime / 'service.lock')
    handler = RotatingFileHandler(runtime / 'service.log', maxBytes=2_000_000,
                                  backupCount=3, encoding='utf-8')
    handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(message)s'))
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    sys.stdout = LogStream(logging.getLogger('stdout'), logging.INFO)
    sys.stderr = LogStream(logging.getLogger('stderr'), logging.ERROR)
    pid_path = runtime / 'service.json'
    pid_path.write_text(json.dumps({'pid': os.getpid(), 'port': port}), encoding='utf-8')

    def cleanup():
        pid_path.unlink(missing_ok=True)
        lock.close()

    atexit.register(cleanup)
    try:
        from app import create_app
        logging.info('Starting task manager at http://127.0.0.1:%s', port)
        create_app(workbook).run(host='127.0.0.1', port=port, debug=False, use_reloader=False)
    except BaseException:
        logging.exception('Background service exited')
        raise


if __name__ == '__main__':
    serve()
