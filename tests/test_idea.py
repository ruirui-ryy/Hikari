import json

from fastapi.testclient import TestClient

from hikari.app import create_app
from hikari.core import password_hash


def test_idea_reads_original_and_keeps_combination_contexts_independent(tmp_path):
    app = create_app(tmp_path, background=False)
    state = app.state
    state.cfg.save({'username': 'owner', 'password': password_hash('test-password'), 'api_key': 'private-test-key'})
    source = state.library.root / 'mechanisms.md'
    source.write_text('# Mechanisms\n\nA queue absorbs short arrival bursts. Apply backpressure beyond capacity.', encoding='utf-8')
    state.library.scan()
    calls = []
    outputs = iter([
        {'core_insight': '优先测量峰值超过容量的时段。', 'forms': [{'kind': 'model', 'title': '排队模型', 'insight': '用到达率和处理率描述积压。'},
                   {'kind': 'analogy', 'title': '道路类比', 'insight': '比较红灯期间的车流积压。'}]},
        {'fit': '有条件适用', 'conclusion': '先试用户方法', 'why': '保证积压可观察。', 'steps': ['测量。'], 'test': '累积过快则失败。'},
        {'queries': ['queue backpressure']},
        {'methods': [
            {'title': '入口背压', 'mechanism': '控制进入速率。', 'heuristic': '积压过阈值就减流。', 'boundary': '只适合可延迟的输入。', 'evidence': [1]},
            {'title': '分散到达', 'mechanism': '拆开同时到达的请求。', 'heuristic': '为批次增加偏移。', 'boundary': '需要允许错峰。', 'evidence': []},
        ]},
        {'fit': '适用', 'conclusion': '第一轮决策', 'why': '缓冲长度由到达率决定。', 'steps': ['设置阈值。'], 'test': '积压过长则失败。'},
        {'fit': '有条件适用', 'conclusion': '第二轮决策', 'why': '峰值才是压垮队列的因素。', 'steps': ['测量峰值。'], 'test': '峰值未降低则失败。'},
    ])

    def model(messages, tools, timeout):
        assert [message['role'] for message in messages] == ['system', 'user']
        assert '第一性原理' in messages[0]['content'] and not tools and timeout > 0
        calls.append(json.loads(messages[1]['content']))
        return {'content': json.dumps(next(outputs), ensure_ascii=False), 'reasoning_content': 'raw-reasoning',
                '_usage': {'total_tokens': 10}}

    state.agent.model = model

    def run(task_id):
        state.agent.run(state.db.one('SELECT * FROM tasks WHERE id=?', (task_id,)))

    with TestClient(app, headers={'X-Hikari': '1'}) as client:
        assert client.get('/api/idea').status_code == 401
        assert client.post('/api/login', json={'username': 'owner', 'password': 'test-password'}).is_success
        start = {'question': '怎么平滑高峰？private-test-key', 'request_id': 'idea-frame'}
        root = client.post('/api/idea', json=start).json()['id']
        assert client.post('/api/idea', json=start).json()['id'] == root
        space = '/api/idea/' + root
        search = {'questions': [1, 2], 'request_id': 'idea-search'}
        assert client.post(space + '/search', json=search).status_code == 409
        run(root)
        manual = {'title': '缩小批次', 'description': '先在一组输入上试用更小的批次。'}
        assert client.post(space + '/methods', json=manual).json()['index'] == 0
        assert client.post(space + '/methods', json=manual).json()['index'] == 0
        assert len(calls) == 1
        solo = dict(questions=[0], manual_methods=[0], request_id='idea-solo')
        run(client.post(space + '/combine', json=solo).json()['id'])
        assert client.get(space).json()['paths'][0]['result']['conclusion'] == '先试用户方法'
        assert client.post(space + '/search', json=search | {'questions': [-1]}).status_code == 409
        search_id = client.post(space + '/search', json=search).json()['id']
        assert client.post(space + '/search', json=search).json()['id'] == search_id
        assert client.post(space + '/search', json=search | {'request_id': 'idea-duplicate'}).status_code == 409
        run(search_id)
        response = client.get(space)
        assert 'private-test-key' not in response.text and 'raw-reasoning' not in response.text
        result = response.json()['search']['result']
        assert result['read_count'] == 1
        cite = client.get('/api/sources/' + result['methods'][0]['sources'][0]['id']).json()
        assert cite['current'] and 'short arrival bursts' in cite['text']
        assert result['methods'][1]['sources'] == []
        bad = {'questions': [0], 'methods': [0], 'search_id': root, 'request_id': 'idea-invalid'}
        assert client.post(space + '/combine', json=bad).status_code == 409
        for index in range(2):
            selection = dict(questions=[0, 1], methods=[0, 1] if index == 0 else [1], search_id=search_id,
                             manual_methods=[0] if index == 0 else [], request_id=f'idea-combine-{index}')
            run(client.post(space + '/combine', json=selection).json()['id'])
        assert [row['result']['conclusion'] for row in client.get(space).json()['paths']] == ['第二轮决策', '第一轮决策', '先试用户方法']
        assert client.get('/api/work').json() == []
        assert client.get('/api/chats').json() == []

    assert len(calls) == 6
    assert calls[1]['methods'] == [{'title': '缩小批次', 'mechanism': manual['description'], 'origin': 'user'}]
    assert 'short arrival bursts' in calls[3]['excerpts'][0]['text']
    assert [method['title'] for method in calls[4]['methods']] == ['缩小批次', '入口背压', '分散到达']
    assert set(calls[5]) == {'question', 'forms', 'methods'}
    assert [method['title'] for method in calls[5]['methods']] == ['分散到达']
    assert len(state.db.rows('SELECT * FROM chat_model_usage')) == 6
