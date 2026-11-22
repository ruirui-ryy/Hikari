"""DeepSeek-compatible chat transport."""
import json

import httpx


class ModelOutputLimit(ValueError):
    def __init__(self, usage):
        super().__init__('模型输出达到长度上限，请缩小问题范围后重试')
        self.usage = usage


def call_model(cfg, messages, tools, timeout, *, json_output=False):
    key = cfg.get('api_key')
    if not key:
        raise ValueError('请先在设置中填写 DeepSeek API 密钥')
    messages = json.loads(json.dumps(messages, ensure_ascii=False).replace(key, '[密钥已隐藏]'))
    body = {'model': cfg.get('model'), 'messages': messages, 'tools': tools,
            'max_tokens': 8192, 'stream': False, 'thinking': {'type': 'enabled'}}
    if json_output:
        body.update(response_format={'type': 'json_object'}, thinking={'type': 'disabled'})
    with httpx.Client(timeout=httpx.Timeout(timeout, connect=min(15, timeout)), trust_env=False) as client:
        response = client.post(cfg.get('base_url').rstrip('/') + '/chat/completions',
                               headers={'Authorization': 'Bearer ' + key},
                               json=body)
        response.raise_for_status()
        data = response.json()
        choice = data['choices'][0]
        if choice.get('finish_reason') == 'length':
            raise ModelOutputLimit(data.get('usage', {}))
        return choice['message'] | {'_usage': data.get('usage', {})}
