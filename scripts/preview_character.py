"""Public character assets only; loopback preview without model calls."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.css': 'text/css'}


if __name__ == '__main__':
    root = Path(__file__).resolve().parent.parent / 'web'
    print('Character: http://127.0.0.1:8774/character.html', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8774), partial(Handler, directory=str(root))).serve_forever()
