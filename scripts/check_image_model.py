"""Small real-local-model check with a public photo and a generated OCR card.

This is not a private-photo, Hong Kong landmark, or phone acceptance test.
"""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from PIL import Image, ImageDraw, ImageFont
import httpx
from hikari.core import Config, ROOT
from hikari.images import ImageLibrary


def main():
    root = ROOT / 'local' / 'image-validation'
    root.mkdir(parents=True, exist_ok=True)
    # Each run gets an isolated directory; no user records or previous failures are retried.
    run = root / ('run-' + time.strftime('%Y%m%d-%H%M%S'))
    library = ImageLibrary(Config(run))
    public = root / 'qwen-public-demo.jpeg'
    if not public.exists():
        raise RuntimeError('Place the Qwen model-card public demo in local/image-validation first')
    image = Image.new('RGB', (1100, 400), 'white')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 60)
    draw.text((70, 60), '香港旅行 · 測試圖片', fill='#17463b', font=font)
    draw.text((70, 190), '天星小輪  STAR FERRY', fill='black', font=font)
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    ids = [library.import_bytes(public.read_bytes(), 'public-photo.jpeg')['id'],
           library.import_bytes(buffer.getvalue(), 'generated-ocr.png')['id']]
    memory = []
    stopped = threading.Event()
    def measure():
        while not stopped.is_set():
            sample = subprocess.run(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'],
                                    capture_output=True, text=True, timeout=5,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
            if sample.returncode == 0 and sample.stdout.strip().isdigit():
                memory.append(int(sample.stdout.strip()))
            stopped.wait(.5)
    monitor = threading.Thread(target=measure, daemon=True)
    monitor.start()
    try:
        for _ in ids:
            if not library.recognize_one():
                raise RuntimeError('No pending sample was processed')
    finally:
        stopped.set()
        monitor.join(timeout=6)
    records = [library.read(mid)['record'] for mid in ids]
    with httpx.Client(trust_env=False, timeout=5) as client:
        loaded = client.get('http://127.0.0.1:11434/api/ps').json()
    samples = [dict(name=r['title'], vision=r['vision'],
                    scene_search=bool(library.search('海滩 狗')) if i == 0 else None,
                    text_search=bool(library.search('天星小輪')) if i == 1 else None)
               for i, r in enumerate(records)]
    report = dict(samples=samples, gpu_baseline_used_mib=memory[0] if memory else None,
                  gpu_peak_total_used_mib=max(memory) if memory else None,
                  loaded_models=loaded, paid_api_calls=0,
                  public_source='https://qianwen-res.oss-cn-beijing.aliyuncs.com/Qwen-VL/assets/demo.jpeg',
                  scope='One public photo plus one generated OCR card, not personal-photo/phone acceptance')
    (run / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if any(r['vision']['state'] != 'complete' for r in records):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
