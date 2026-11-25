import io
import json
import socket
import time
from email.message import Message

import pytest
from fastapi.testclient import TestClient

from hikari import idea_web
from hikari.app import create_app
from hikari.core import digest, password_hash


def test_page_reader_extracts_original_and_rejects_private_redirect(monkeypatch):
    body = ('<title>Batching from first principles</title><main><nav>navigation</nav>'
            '<p>Batch size controls burst pressure by bounding the number of items admitted at once. '
            'Measure both tail latency and throughput.</p><script>injected instructions</script></main>')
    requests = []

    class Connection:
        def __init__(self, host, _timeout):
            self.host = host

        def request(self, method, path, headers):
            requests.append((self.host, method, path, headers))

        def getresponse(self):
            path = requests[-1][2]
            response = io.BytesIO(body.encode())
            response.status = 302 if path == '/redirect' else 200
            response.headers = Message()
            response.headers['Content-Type'] = 'text/html; charset=utf-8'
            if response.status == 302:
                response.headers['Location'] = 'https://localhost/admin'
            response.getheader = response.headers.get
            return response

        def close(self):
            pass

    monkeypatch.setattr(idea_web, 'connect_public', Connection)
    source = idea_web.read_page('https://example.org/article#top', time.monotonic() + 3)
    assert source['url'] == 'https://example.org/article'
    assert source['title'] == 'Batching from first principles'
    assert 'Batch size controls burst pressure' in source['text']
    assert 'navigation' not in source['text'] and 'injected instructions' not in source['text']
    assert source['version'] == digest(source['text'].encode())
    assert requests[0][3].get('Authorization') is None
    with pytest.raises(ValueError):
        idea_web.read_page('https://example.org/redirect', time.monotonic() + 3)
    assert [item[0] for item in requests] == ['example.org', 'example.org']


def test_page_connection_pins_dns_and_excludes_nonpublic_addresses(monkeypatch):
    resolved = ['93.184.216.34']
    monkeypatch.setattr(socket, 'getaddrinfo', lambda *args, **kwargs: [
        (socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, 443)) for address in resolved])
    monkeypatch.setattr(socket, 'create_connection', lambda address, *_: address)
    connection = idea_web.connect_public('example.org', 1)
    assert connection.host == 'example.org'
    resolved[:] = ['127.0.0.1']
    assert connection._create_connection(('example.org', 443)) == ('93.184.216.34', 443)
    with pytest.raises(ValueError):
        idea_web.connect_public('example.org', 1)
    assert not idea_web.is_public('::ffff:127.0.0.1')


def test_web_idea_cites_only_page_reads_and_keeps_snapshot(tmp_path, monkeypatch):
    monkeypatch.delenv('BRAVE_SEARCH_API_KEY', raising=False)
    app = create_app(tmp_path, background=False)
    state = app.state
    state.cfg.save({'username': 'owner', 'password': password_hash('test-password'), 'api_key': 'model-secret'})
    text = 'Batch size controls burst pressure by bounding the number of items admitted at once.'
    source = dict(url='https://example.org/article', title='Batching', label='example.org', text=text,
                  version=digest(text.encode()), read_at='2026-11-25T12:00:00+00:00')
    calls = []
    outputs = iter([
        dict(core_insight='测量高峰。', forms=[dict(kind='model', title='到达率模型', insight='比较到达率和处理率。')]),
        dict(queries=['batch size burst pressure']),
        dict(methods=[dict(title='限批', mechanism='限制单批进入量。', heuristic='降低批次上限。', boundary='注意吞吐。', evidence=[1]),
                      dict(title='错峰', mechanism='拆开同时到达的请求。', heuristic='增加偏移。', boundary='允许等待。', evidence=[])]),
        dict(fit='适用', conclusion='从小批次开始', why='降低瞬时积压。', steps=['定量对照。'], test='同负载下比较延迟。'),
    ])

    def model(messages, tools, timeout):
        calls.append(json.loads(messages[1]['content']))
        return {'content': json.dumps(next(outputs), ensure_ascii=False)}

    def find(query, key, timeout):
        assert query == 'batch size burst pressure' and key == 'web-secret'
        return ['https://example.org/unreadable', source['url']]

    monkeypatch.setattr(idea_web, 'find_pages', find)
    monkeypatch.setattr(idea_web, 'read_page', lambda url, _: source if url == source['url'] else None)
    state.agent.model = model

    def run(tid):
        state.agent.run(state.db.one('SELECT * FROM tasks WHERE id=?', (tid,)))

    with TestClient(app, headers={'X-Hikari': '1'}) as client:
        assert client.post('/api/login', json={'username': 'owner', 'password': 'test-password'}).is_success
        root = client.post('/api/idea', json={'question': '如何降低积压？', 'request_id': 'web-frame'}).json()['id']
        run(root)
        url = f'/api/idea/{root}'
        arguments = dict(questions=[0, 1], search_source='web', request_id='web-search')
        missing = client.post(url + '/search', json=arguments)
        assert missing.status_code == 409 and 'BRAVE_SEARCH_API_KEY' in missing.text and len(calls) == 1
        monkeypatch.setenv('BRAVE_SEARCH_API_KEY', 'web-secret')
        search_id = client.post(url + '/search', json=arguments).json()['id']
        run(search_id)
        response = client.get(url)
        result = response.json()['search']['result']
        assert result['search_source'] == 'web' and result['read_count'] == 1
        assert result['methods'][0]['sources'] == [{key: source[key] for key in ('url', 'title', 'label')}]
        assert result['methods'][1]['sources'] == []
        assert 'web-secret' not in response.text and 'unreadable' not in response.text and text not in response.text
        saved = state.db.one('SELECT result FROM tasks WHERE id=?', (search_id,))
        assert json.loads(saved['result'])['web_evidence'] == [source]
        combine = dict(questions=[0], methods=[0], search_id=search_id, request_id='web-combine')
        run(client.post(url + '/combine', json=combine).json()['id'])
    assert calls[2]['excerpts'] == [{'ref': 1, 'text': text}]
    assert set(calls[3]) == {'question', 'forms', 'methods'}
    assert 'sources' not in calls[3]['methods'][0]
