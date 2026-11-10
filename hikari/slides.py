"""On-demand, serialized PowerPoint previews; originals never enter Office directly."""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from pypdf import PdfReader

from .core import ROOT, digest, within
from .library import fingerprint


class SlidePreview:
    def __init__(self, library):
        self.library = library
        self.root = ROOT / 'local' / 'slide-previews' / digest(str(library.cfg.home))[:20]
        self.lock = threading.Lock()
        self.active = None
        self.error = None
        self.worker = None

    def close(self):
        with self.lock:
            worker = self.worker
        if worker:
            worker.join()

    def source(self, doc, version):
        row = self.library.db.one('SELECT * FROM documents WHERE id=?', (doc,))
        if not row or not self.library.current(doc, version):
            raise ValueError('原件已变化或不可用，不能用新版本替代旧来源')
        path = within(self.library.root, row['path'])
        if path.suffix.lower() != '.pptx':
            raise ValueError('仅支持 PPTX 幻灯片预览')
        return row, path

    def target(self, doc, version):
        return self.root / (digest(doc + ':' + version + ':powerpoint-v1') + '.pdf')

    def prepare(self, doc, version):
        key = (doc, version)
        with self.lock:
            if self.active == key:
                return 'processing'
        self.source(doc, version)
        with self.lock:
            if self.target(*key).is_file():
                return 'ready'
            if self.active == key:
                return 'processing'
            if self.active:
                return 'busy'
            if self.error and self.error[0] == key:
                # Report once, allowing an explicit reload to retry.
                message = self.error[1]
                self.error = None
                raise RuntimeError(message)
            self.active = key
            self.worker = threading.Thread(target=self._build, args=key, daemon=True)
            self.worker.start()
            return 'processing'

    def _build(self, doc, version):
        key = (doc, version)
        try:
            row, path = self.source(*key)
            self.root.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(prefix='build-', dir=self.root) as folder:
                folder = Path(folder)
                staged, output = folder / 'slides.pptx', folder / 'slides.pdf'
                shutil.copyfile(path, staged)
                if fingerprint(staged) != version:
                    raise ValueError('原件已变化，请重新检索后打开')
                self.convert(staged, output)
                if output.stat().st_size > 150 * 1024 * 1024:
                    raise ValueError('预览超过 150 MB，请下载原件查看')
                with output.open('rb') as stream:
                    if len(PdfReader(stream).pages) != row['units']:
                        raise ValueError('预览页数与幻灯片数不一致，已停止显示以免引用错页')
                self.source(*key)
                # Retain at most 512 MB of completed previews per data directory.
                cached = sorted(self.root.glob('*.pdf'), key=lambda p: p.stat().st_mtime)
                size = sum(p.stat().st_size for p in cached) + output.stat().st_size
                for old in cached:
                    if size <= 512 * 1024 * 1024:
                        break
                    try:
                        old_size = old.stat().st_size
                        old.unlink()
                        size -= old_size
                    except OSError:
                        pass  # An active Windows download may hold the file open.
                os.replace(output, self.target(*key))
        except Exception as error:
            message = str(error) if isinstance(error, (ValueError, RuntimeError)) else '幻灯片预览生成失败，请确认主机 PowerPoint 可正常打开文件后刷新重试。'
            with self.lock:
                self.error = (key, message)
        finally:
            with self.lock:
                self.active = None

    @staticmethod
    def convert(source, output):
        if os.name != 'nt':
            raise RuntimeError('幻灯片预览需要 Windows 主机安装并激活桌面版 Microsoft PowerPoint。手机无需安装。')
        try:
            result = subprocess.run(
                ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
                 '-File', str(ROOT / 'scripts' / 'render_slides.ps1'), str(source), str(output)],
                capture_output=True, timeout=120, creationflags=subprocess.CREATE_NO_WINDOW)
        except subprocess.TimeoutExpired:
            raise RuntimeError('幻灯片转换超过两分钟，已停止等待。请检查主机 PowerPoint 是否有对话框，再刷新重试。') from None
        if result.returncode or not output.is_file():
            raise RuntimeError('无法生成幻灯片预览。请确认主机已安装、激活桌面版 PowerPoint，且该文件可正常打开；然后刷新重试或下载原件。')
