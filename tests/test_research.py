import json
import time
import zipfile

import pytest
from fastapi.testclient import TestClient

from hikari.app import create_app
from hikari.core import password_hash
from hikari import research, work


@pytest.fixture
def trial(tmp_path):
    app = create_app(tmp_path / 'app', background=False)
    app.state.cfg.save({'username': 'owner', 'password': password_hash('isolated-password'),
                        'api_key': 'fixture-secret'})
    with TestClient(app, headers={'X-Hikari': '1'}) as client:
        assert client.post('/api/login', json={'username': 'owner', 'password': 'isolated-password'}).status_code == 200
        yield app, client


def enqueue(client, effort='high'):
    cid = client.post('/api/chats', json={}).json()['id']
    payload = dict(content='比较两种方案', effort=effort, criteria='核对证据和限制',
                   request_id='research-test-request')
    response = client.post(f'/api/chats/{cid}/messages', json=payload)
    assert response.status_code == 200
    return cid, response.json()['id'], payload


def tree(app, tid):
    path = app.state.cfg.home / 'workspace' / tid / 'tree.json'
    return json.loads(path.read_text(encoding='utf-8'))


def run(app, tid, model):
    agent, db = app.state.agent, app.state.db
    agent.model = model
    agent.run(db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
    return db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))['content']


def response(data):
    return dict(role='assistant', content=json.dumps(data, ensure_ascii=False),
                reasoning_content='private internal reasoning',
                _usage=dict(prompt_tokens=7, completion_tokens=3, total_tokens=10, arbitrary='private'))


def review(ids, **decision):
    return dict(reason='比较了证据', unresolved=['需要更多验证'], opinions=dict.fromkeys(ids, '逐项检查'),
                accepted=False) | decision


@pytest.mark.parametrize('effort,comparison,accepted,parents,best', [
    ('direct', None, False, [None], 'n0'),
    ('low', None, False, [None, 'n0', 'n0'], 'n1'),
    ('high', None, True, [None, 'n0', 'n0'], 'n1'),
    ('high', 'worse', False, [None, 'n0', 'n0', 'n2'], 'n1'),
    ('high', 'equal', False, [None, 'n0', 'n0', 'n2', 'n3'], 'n4'),
    ('high', 'improved', True, [None, 'n0', 'n0', 'n2'], 'n3'),
])
def test_search_tree(trial, effort, comparison, accepted, parents, best):
    app, client = trial
    cid, tid, _ = enqueue(client, effort)
    seen = []

    def model(messages, tools, timeout):
        assert len(messages) == 2 and timeout > 0
        assert {tool['function']['name'] for tool in tools} == {'catalog', 'search', 'read', 'submit_result'}
        data = json.loads(messages[1]['content'])
        assert data['criteria'] == '核对证据和限制'
        snapshot = tree(app, tid)
        if 'direction' in data:
            assert 'Solver' in messages[0]['content']
            node_id = f'n{sum(role == "solver" for role in seen)}'
            assert len(snapshot['nodes']) == int(node_id[1:])
            seen.append('solver')
            if len(snapshot['nodes']) > 2:
                assert data['feedback']['unresolved'] == ['需要更多验证']
            return response(dict(answer=node_id, unresolved=[], draft='fixture-secret'))
        assert 'Reviewer' in messages[0]['content']
        seen.append('reviewer')
        ids = [node['id'] for node in data['candidates']]
        if len(ids) == 3:
            assert ids == ['n0', 'n1', 'n2']
            return response(review(ids, best_node='n1', deepen_node='n2', deepen_reason='更能补齐缺口',
                                   accepted=accepted and comparison is None))
        assert ids[0] == 'n1'
        return response(review(ids, comparison=comparison if ids[-1] == 'n3' else 'improved', accepted=accepted))

    assert run(app, tid, model) == best
    saved = tree(app, tid)
    assert [node['parent'] for node in saved['nodes']] == parents
    assert saved['best_node'] == best
    assert saved['usage']['calls'] == len(seen)
    assert saved['usage']['tokens']['total_tokens'] == 10 * len(seen)
    assert saved['usage']['missing_usage_calls'] == 0
    serialized = json.dumps(saved)
    assert 'internal reasoning' not in serialized and 'fixture-secret' not in serialized
    assert saved['nodes'][0]['sources'] == []
    if effort == 'direct':
        assert not saved['reviews']
    else:
        assert saved['nodes'][1]['direction'] != saved['nodes'][2]['direction']
    task = client.get(f'/api/chats/{cid}').json()['tasks'][0]
    assert task['status'] == 'completed' and task['memory_status'] == ''
    assert 'criteria' not in task and 'nodes' not in task


def test_request_identity_and_retry_preserve_effort(trial):
    app, client = trial
    cid, tid, payload = enqueue(client, 'low')
    route = f'/api/chats/{cid}/messages'
    assert client.post(route, json=payload).json()['id'] == tid
    assert client.post(route, json=payload | {'effort': 'high'}).status_code == 409
    assert client.post(route, json=payload | {'effort': 'invalid'}).status_code == 422
    app.state.db.execute("UPDATE tasks SET status='failed' WHERE id=?", (tid,))
    retry = client.post(f'/api/tasks/{tid}/retry').json()['id']
    tasks = {task['id']: task for task in app.state.db.rows('SELECT * FROM tasks')}
    assert retry != tid and tasks[retry]['effort'] == 'low'
    assert tasks[retry]['criteria'] == payload['criteria']


def test_time_budget_returns_best_and_preserves_usage(trial, monkeypatch):
    app, client = trial
    _, tid, _ = enqueue(client)
    app.state.cfg.values['max_seconds'] = 60
    start = time.monotonic()
    ticks = [start]
    monkeypatch.setattr(research, 'time', type('Clock', (), {'monotonic': lambda: ticks[0]}))
    seen = []

    def model(messages, tools, timeout):
        seen.append(timeout)
        if len(seen) == 2:
            ticks[0] += 61
            raise TimeoutError()
        return response(dict(answer='根答案', unresolved=[]))

    assert run(app, tid, model) == '根答案'
    saved = tree(app, tid)
    assert saved['stop_reason'] == 'time_budget'
    assert saved['usage']['calls'] == 2 and saved['usage']['missing_usage_calls'] == 1


def test_invalid_submission_gets_one_structured_correction(trial):
    app, client = trial
    _, tid, _ = enqueue(client, 'direct')

    def model(messages, tools, timeout):
        correcting = len(tools) == 1
        if correcting:
            assert 'missing' in messages[0]['content']
            assert json.loads(messages[1]['content'])['observations'] == []
        result = {'answer': '修正后的答复', 'unresolved': []} if correcting else {'answer': '遗漏必填字段'}
        return dict(role='assistant', tool_calls=[dict(id='submission', type='function',
                    function=dict(name='submit_result', arguments=json.dumps(result)))])

    assert run(app, tid, model) == '修正后的答复'
    assert tree(app, tid)['usage']['calls'] == 2


def test_read_versions_and_reviewer_has_own_evidence(trial):
    app, client = trial
    library = app.state.library
    file = library.root / '资料.md'
    file.write_text('项目仅在限定条件下生效', encoding='utf-8')
    library.scan()
    doc = library.catalog()[0]['id']
    _, tid, _ = enqueue(client, 'low')

    def model(messages, tools, timeout):
        context = json.loads(messages[1]['content'])
        if len(messages) == 2:
            return dict(role='assistant', tool_calls=[dict(id='read-doc', type='function',
                        function=dict(name='read', arguments=json.dumps(dict(doc=doc, position=1))))])
        read = json.loads(messages[-1]['content'])[0]
        assert read['text'] == '项目仅在限定条件下生效'
        if 'candidates' in context:
            assert read['citation'] == '[[source:r0-1]]'
            assert all('[[source:' + c['sources'][0]['id'] + ']]' in c['answer'] for c in context['candidates'])
            return response(review(['n0', 'n1', 'n2'], best_node='n1', deepen_node='n2', deepen_reason='可复核'))
        return response(dict(answer='限定条件 ' + read['citation'], unresolved=[]))

    answer = run(app, tid, model)
    saved = tree(app, tid)
    source = saved['nodes'][1]['sources'][0]
    assert '/api/sources/' + source['id'] in answer and source['position'] == 1
    assert source['version'] == saved['reviews'][0]['sources'][0]['version']
    assert len({n['sources'][0]['id'] for n in saved['nodes']}) == 3
    assert saved['usage']['missing_usage_calls'] == 4


def test_candidate_cannot_publish_another_nodes_source(trial, monkeypatch):
    app, client = trial
    _, tid, _ = enqueue(client, 'direct')
    app.state.db.execute('INSERT INTO evidence VALUES(?,?,?,?,?,?,?,?)',
                         ('old', tid, 'doc-id', 'version', 'path', 1, 'position', 'text'))
    monkeypatch.setattr(app.state.library, 'current', lambda *_: True)
    with pytest.raises(ValueError, match='本节点'):
        run(app, tid, lambda *_: response(dict(answer='[[source:old]]', unresolved=[])))
    assert tree(app, tid)['status'] == 'failed'
    assert not app.state.db.one("SELECT id FROM messages WHERE task=? AND role='assistant'", (tid,))


def test_research_rejects_a_version_changed_after_read(trial):
    app, client = trial
    library = app.state.library
    file = library.root / '资料.md'
    file.write_text('旧版本', encoding='utf-8')
    library.scan()
    doc = library.catalog()[0]['id']
    _, tid, _ = enqueue(client, 'direct')

    def model(messages, tools, timeout):
        if len(tools) == 1:
            read = json.loads(messages[1]['content'])['observations'][0]
            return response(dict(answer=read['citation'], unresolved=[]))
        if len(messages) == 2:
            return dict(role='assistant', tool_calls=[dict(id='read-doc', type='function',
                        function=dict(name='read', arguments=json.dumps(dict(doc=doc, position=1))))])
        read = json.loads(messages[-1]['content'])[0]
        file.write_text('新版本', encoding='utf-8')
        return response(dict(answer=read['citation'], unresolved=[]))

    with pytest.raises(ValueError, match='原件版本'):
        run(app, tid, model)
    assert tree(app, tid)['status'] == 'failed'


def test_unresolved_citation_is_visible_and_not_published_as_evidence(trial):
    app, client = trial
    library = app.state.library
    (library.root / '资料.md').write_text('证据正文', encoding='utf-8')
    library.scan()
    doc = library.catalog()[0]['id']
    _, tid, _ = enqueue(client, 'direct')

    def model(messages, tools, timeout):
        if len(tools) > 1 and len(messages) == 2:
            return dict(role='assistant', tool_calls=[dict(id='read-doc', type='function',
                        function=dict(name='read', arguments=json.dumps(dict(doc=doc, position=1))))])
        return response(dict(answer='旧答复中的 `/api/sources/...`、`[[memory:...]]`。支持 [[source:n0-1]]；待查 [[source:n0-99]]',
                             unresolved=[]))

    answer = run(app, tid, model)
    assert answer.count('/api/sources/') == 2
    assert '此处依据待核对' in answer and 'n0-99' not in answer
    assert '历史来源链接' in answer and '/api/sources/...' not in answer
    assert '记忆引用标记' in answer and '[[memory:...]]' not in answer
    assert '1 处引用' in tree(app, tid)['unresolved'][0]


def test_work_mode_uses_its_own_queue_entry_and_projects_checkpoints(trial):
    app, client = trial
    payload = dict(content='检查作业 fixture-secret', criteria='核对原文', scope='/课程/', effort='direct',
                   request_id='standalone-work-001')
    tid = client.post('/api/work', json=payload).json()['id']
    assert client.post('/api/work', json=payload).json()['id'] == tid
    assert client.post('/api/work', json=payload | {'scope': '其他'}).status_code == 409
    assert client.post('/api/work', json=payload | {'effort': ''}).status_code == 422
    queued = client.get('/api/work/' + tid)
    assert queued.headers['Cache-Control'] == 'no-store'
    assert queued.json()['nodes'] == [] and queued.json()['status'] == 'queued'
    assert 'fixture-secret' not in queued.text
    state = app.state
    state.agent.model = lambda *_: response(dict(answer='答复正文', unresolved=['确认范围'], summary='核查后的摘要'))
    state.agent.run(state.db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
    view = client.get('/api/work/' + tid).json()
    assert view['status'] == 'completed' and view['result'] == '答复正文'
    assert view['best_node'] == 'n0' and view['nodes'][0]['summary'] == '核查后的摘要'
    assert view['scope'] == '课程'
    assert 'usage' not in view and 'requests' not in view and 'reasoning_content' not in view['nodes'][0]
    assert tree(app, tid)['status'] == 'completed'
    assert not state.db.rows('SELECT * FROM messages') and client.get('/api/chats').json() == []
    assert client.get('/api/work').json()[0]['id'] == tid
    backup = client.post('/api/backup').json()['filename']
    with zipfile.ZipFile(state.cfg.home / 'backups' / backup) as archive:
        assert f'workspace/{tid}/tree.json' in archive.namelist()
    client.cookies.clear()
    assert client.get('/api/work').status_code == 401
    assert client.get('/api/work/' + tid).status_code == 401


def test_migration_copies_only_trees_associated_with_this_database(trial, tmp_path, monkeypatch):
    app, client = trial
    _, tid, _ = enqueue(client, 'direct')
    legacy = tmp_path / 'local' / 'research'
    monkeypatch.setattr(work, 'ROOT', tmp_path)
    for task_id in (tid, 'unrelated'):
        path = legacy / task_id / 'tree.json'
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({'task_id': task_id, 'nodes': []}), encoding='utf-8')
    work.migrate_workspaces(app.state.cfg, app.state.db)
    work.migrate_workspaces(app.state.cfg, app.state.db)
    assert tree(app, tid)['task_id'] == tid
    assert client.get('/api/work/' + tid).status_code == 200
    assert client.get('/api/work/unrelated').status_code == 404
    assert (legacy / tid / 'tree.json').exists()
    assert not (app.state.cfg.home / 'workspace' / 'unrelated').exists()
