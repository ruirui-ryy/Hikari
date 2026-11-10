"""Loopback-only static room preview; no account, personal data or model calls."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class PreviewHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            self.send_response(302)
            self.send_header('Location', '/static/room.html')
            self.end_headers()
            return
        if not self.path.startswith('/static/'):
            self.send_error(404)
            return
        self.path = self.path.removeprefix('/static')
        super().do_GET()


if __name__ == '__main__':
    # Keep server/test caches and logs under local/, never beside source files.
    os.chdir(ROOT)
    handler = partial(PreviewHandler, directory=str(ROOT / 'web'))
    print('Room preview: http://127.0.0.1:8769/static/room.html', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8769), handler).serve_forever()
