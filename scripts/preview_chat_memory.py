"""Ordinary chat page with isolated synthetic data and an explicitly enabled model."""
import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hikari.app import create_app
from hikari.core import ROOT, password_hash


def model_settings():
    # Read only service credentials/settings, never its DB, notes, or original files.
    path = Path(os.environ.get('HIKARI_DATA', ROOT / 'data')) / 'config.json'
    values = json.loads(path.read_text('utf-8')) if path.exists() else {}
    settings = {k: values[k] for k in ['base_url', 'model', 'api_key'] if k in values}
    # Match Config.get: deployed services may keep the key only in their environment.
    settings['api_key'] = settings.get('api_key') or os.environ.get('DEEPSEEK_API_KEY', '')
    settings.setdefault('model', 'deepseek-flash')
    settings.setdefault('base_url', 'https://api.deepseek.com')
    return settings


def preview_app():
    app = create_app(ROOT / 'local' / 'chat-memory-preview', background=True)
    app.state.demo = True
    app.state.cfg.save(dict(username='preview', password=password_hash('local-preview-only'),
                            memory_idle_seconds=120))
    # Credentials stay in process memory; never copy them to the preview config.
    app.state.cfg.values.update(model_settings())
    if not app.state.cfg.get('api_key'):
        raise ValueError('主机未配置模型密钥；请先在正式服务设置中配置后再启动。')
    return app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--real-model', action='store_true', required=True,
                        help='启用真实模型；普通聊天和闲置整理会产生 API 用量')
    parser.parse_args()
    import uvicorn
    uvicorn.run(preview_app(), host='127.0.0.1', port=8768, access_log=False, proxy_headers=False)
