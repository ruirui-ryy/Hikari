"""Isolated gallery preview. All assets are generated, never personal data."""
import io
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.pop('DEEPSEEK_API_KEY', None)
from PIL import Image, ImageDraw, ImageFont
from hikari.app import create_app
from hikari.core import ROOT, password_hash
import uvicorn


def sample():
    image = Image.new('RGB', (1100, 750), '#edf3ee')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 62)
    small = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 38)
    draw.rectangle((80, 60, 1020, 300), fill='#1e4942')
    draw.text((130, 100), '香港旅行 · 图片库测试', font=font, fill='white')
    draw.text((130, 210), '天星小輪  STAR FERRY', font=small, fill='white')
    draw.rectangle((80, 400, 1020, 700), fill='#95c4d5')
    draw.polygon([(300, 490), (820, 490), (730, 600), (400, 600)], fill='#3e5d4f')
    draw.rectangle((420, 400, 680, 490), fill='white')
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


from image_knowledge_samples import seed

app = create_app(ROOT / 'local' / 'image-relations-preview', background=False)
app.state.demo = True
app.state.cfg.save({'username': 'preview', 'password': password_hash('local-preview-only')})
seed(app)

if __name__ == '__main__':
    uvicorn.run(app, host='127.0.0.1', port=8768, access_log=False, proxy_headers=False)
