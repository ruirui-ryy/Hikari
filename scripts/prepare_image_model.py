"""Prepare/start the pinned portable local vision runtime, without system installation."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
VERSION = '0.40.16'
SHA256 = '50fcf5ad54277f2fa5d173ebfc93bcb017adbc0c9ef2314daabc96ca9e6aa64e'
MODEL = 'qwen3-vl:8b-instruct-q4_K_M'
URL = f'https://github.com/ollama/ollama/releases/download/v{VERSION}/ollama-windows-amd64.zip'
RUNTIME = ROOT / 'local' / ('ollama-v' + VERSION)
STATE = ROOT / 'local' / 'image-model'


def request(path):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open('http://127.0.0.1:11434' + path, timeout=3) as response:
        return json.load(response)


def start():
    try:
        return request('/api/version')
    except OSError:
        pass
    exe = RUNTIME / 'ollama.exe'
    if not exe.exists():
        raise RuntimeError('Portable Ollama missing; run with --prepare first')
    STATE.mkdir(parents=True, exist_ok=True)
    runtime_profile = STATE / 'profile'
    temp = STATE / 'tmp'
    runtime_profile.mkdir(exist_ok=True)
    temp.mkdir(exist_ok=True)
    env = dict(os.environ)
    # Go's Windows UserHomeDir reads USERPROFILE. Scope this to the child only;
    # its local keys/config and temporary runtime files stay inside local/.
    env.update(USERPROFILE=str(runtime_profile), TEMP=str(temp), TMP=str(temp),
               OLLAMA_MODELS=r'D:\Models\ollama', OLLAMA_HOST='127.0.0.1:11434',
               OLLAMA_NO_CLOUD='1', OLLAMA_DEBUG='0', OLLAMA_DEBUG_LOG_REQUESTS='0',
               OLLAMA_NUM_PARALLEL='1', OLLAMA_MAX_LOADED_MODELS='1',
               OLLAMA_CONTEXT_LENGTH='4096', OLLAMA_KEEP_ALIVE='2m')
    env.pop('DEEPSEEK_API_KEY', None)
    with (STATE / 'server.out.log').open('ab') as stdout, (STATE / 'server.err.log').open('ab') as stderr:
        proc = subprocess.Popen([str(exe), 'serve'], cwd=STATE, env=env,
                                stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                creationflags=subprocess.CREATE_NO_WINDOW)
    (STATE / 'server.pid').write_text(str(proc.pid), encoding='ascii')
    for _ in range(40):
        try:
            return request('/api/version')
        except OSError:
            if proc.poll() is not None:
                raise RuntimeError('Local model service failed; inspect local/image-model logs')
            time.sleep(.25)
    raise RuntimeError('Local model service startup timed out')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--prepare', action='store_true', help='Download pinned portable runtime if absent')
    parser.add_argument('--pull', action='store_true', help='Download the selected model into D:\\Models\\ollama')
    args = parser.parse_args()
    if args.prepare and not (RUNTIME / 'ollama.exe').exists():
        archive = ROOT / 'local' / 'downloads' / f'ollama-v{VERSION}-windows-amd64.zip'
        archive.parent.mkdir(parents=True, exist_ok=True)
        if not archive.exists():
            urllib.request.urlretrieve(URL, archive)
        with archive.open('rb') as stream:
            actual = hashlib.file_digest(stream, 'sha256').hexdigest()
        if actual != SHA256:
            raise RuntimeError('Runtime checksum mismatch; file was not executed')
        with zipfile.ZipFile(archive) as z:
            for name in z.namelist():
                if not (RUNTIME / name).resolve().is_relative_to(RUNTIME.resolve()):
                    raise RuntimeError('Unsafe runtime archive')
            z.extractall(RUNTIME)
    version = start()
    print('Local model service version:', version['version'], flush=True)
    if args.pull:
        env = dict(os.environ, OLLAMA_HOST='127.0.0.1:11434')
        with (STATE / 'pull.log').open('wb') as log:
            subprocess.run([str(RUNTIME / 'ollama.exe'), 'pull', MODEL], env=env,
                           stdout=log, stderr=log, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        entry = next(m for m in request('/api/tags')['models'] if m['name'] == MODEL)
        manifest = dict(runtime_version=version['version'], runtime_sha256=SHA256,
                        name=entry['name'], digest=entry['digest'], size=entry['size'],
                        model_directory=r'D:\Models\ollama')
        (STATE / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
        print(json.dumps(manifest))


if __name__ == '__main__':
    main()
