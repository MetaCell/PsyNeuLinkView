"""Stops the backend when the viewer that started it is gone.

After a Force Quit or a crash the viewer can't stop its backend, which would keep running and hold
port 50051, so the viewer couldn't start again. The viewer holds the other end of the backend's
standard input and never writes to it: when that input ends, the viewer is gone, however it ended.

Only when the viewer asks for it (PSNLV_EXIT_WITH_APP=1), so that a backend started by hand, whose
input may be closed or /dev/null, keeps running.
"""
import os
import threading


def _wait_for_app():
    try:
        # os.read, not sys.stdin: no Python-level lock is held while waiting.
        while os.read(0, 1024):
            pass
    except OSError:
        pass
    # Not sys.exit, which would only end this thread.
    os._exit(0)


def exit_with_app():
    if os.environ.get("PSNLV_EXIT_WITH_APP") == "1":
        threading.Thread(target=_wait_for_app, name="exit-with-app", daemon=True).start()
