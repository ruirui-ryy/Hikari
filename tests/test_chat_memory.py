"""Synthetic tool contracts and ordinary chat endpoint; no model quality claims."""
import json

import pytest

from test_hikari import service, chat
from test_note_writing import chain
from hikari.core import uid
from hikari.agent import TOOLS


def toolcall(name, args):
    return dict(role='assistant', content=None, reasoning_content='private test reasoning', tool_calls=[
        dict(id=uid(), type='function', function=dict(name=name, arguments=json.dumps(args)))])


def entry(quote, **extra):
    return dict(key='decision', title='虚构远航决定', body=quote, quote=quote, type='semantic',
                nature='user_statement', relations=[]) | extra


def run(app, tid, model):
    app.state.agent.model = model
    app.state.agent.run(app.state.db.one('SELECT * FROM tasks WHERE id=?', (tid,)))


def test_write_recall_correction_and_snapshot(service):
    app, client = service
    agent, db = app.state.agent, app.state.db
    quote = '请记住虚构远航决定：选蓝帆，因为便宜。'
    cid, tid = chat(client, quote)
    seen = []
    def write(messages, tools, timeout):
        seen.append(messages)
        if messages[-1]['role'] == 'user':
            return toolcall('memory_add', dict(request_key='save', entries=[entry(quote)]))
        return dict(role='assistant', content='已记住。', _usage={'total_tokens': 10, 'secret': 'excluded'})
    run(app, tid, write)
    assert len(seen) == 2
    assert db.one('SELECT memory_status FROM tasks WHERE id=?', (tid,))['memory_status'] == 'updated'
    mid = app.state.memory.notes.scan()[0]['meta']['id']
    # Exact retry uses the shared idempotent writer.
    assert agent.dispatch(tid, '', 'memory_add', dict(request_key='save', entries=[entry(quote)]))['duplicate']
    _, recall = chat(client, '虚构远航决定是什么？', uid())
    def read(messages, tools, timeout):
        if messages[-1]['role'] == 'user':
            assert quote not in messages[0]['content']
            return toolcall('memory_read', dict(query='远航', mode='keyword'))
        result = json.loads(messages[-1]['content'])
        if isinstance(result, list):
            assert set(result[0]) == {'id', 'title', 'status', 'score'}
            return toolcall('memory_read', dict(id=result[0]['id']))
        return dict(role='assistant', content='选蓝帆，因为便宜。' + result['citation'])
    run(app, recall, read)
    answer = db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (recall,))['content']
    eid = answer.split('/api/sources/')[1].split(')')[0]
    assert client.get('/api/sources/' + eid).json()['current']
    correction = '请纠正虚构远航决定：选蓝帆是因为耐用，不是便宜。'
    _, correct = chat(client, correction, uid())
    n = 0
    def correct_model(messages, tools, timeout):
        nonlocal n
        n += 1
        if n == 1:
            return toolcall('memory_read', dict(id=mid))
        if n == 2:
            return toolcall('memory_add', dict(request_key='correct', entries=[entry(correction,
                relations=[dict(type='corrects', target=mid, reason='原理由记错')])]))
        return dict(role='assistant', content='已纠正，保留旧依据。')
    run(app, correct, correct_model)
    snapshot = client.get('/api/sources/' + eid).json()
    assert not snapshot['current'] and '便宜' in snapshot['text'] and 'corrected_by' not in snapshot['text']
    assert any(e['type'] == 'corrected_by' for e in app.state.memory.notes.read(mid)['meta']['relations'])
    assert len(db.rows('SELECT * FROM chat_model_usage')) == 8
    assert 'private test reasoning' not in db.path.read_bytes().decode('utf-8', errors='ignore')
    client.cookies.clear()
    assert client.get('/api/sources/' + eid).status_code == 401


def test_no_automatic_context_no_old_tools_and_unrelated(service, monkeypatch):
    app, client = service
    monkeypatch.setattr(app.state.memory, 'context', lambda _: pytest.fail('automatic memory context'))
    _, tid = chat(client, '2+2等于几？')
    names = {t['function']['name'] for t in TOOLS}
    assert {'memory_read', 'memory_add'} <= names
    assert not {'remember', 'memories'} & names
    def model(messages, tools, timeout):
        assert '相关记忆（' not in messages[0]['content']
        return dict(role='assistant', content='4')
    run(app, tid, model)
    assert not app.state.db.rows('SELECT * FROM memory_read_evidence')
    assert not app.state.memory.notes.scan()
    for name in ['remember', 'memories']:
        with pytest.raises(ValueError, match='未授权'):
            app.state.agent.dispatch(tid, '', name, {})


def test_validation_fabrication_read_isolation_and_conflict(service):
    app, client = service
    _, tid = chat(client, '请记住这条虚构决定')
    agent = app.state.agent
    for args in [dict(query='决定'), dict(id='x', mode='keyword'), dict(query='x', mode='auto')]:
        with pytest.raises(ValueError):
            agent.dispatch(tid, '', 'memory_read', args)
    with pytest.raises(ValueError, match='连续原话'):
        agent.dispatch(tid, '', 'memory_add', dict(request_key='save', entries=[entry('伪造')]))
    ids = chain(app.state.memory.writing)
    old = ids['event']
    result = agent.dispatch(tid, '', 'memory_read', dict(id=old))
    _, other = chat(client, '另一个问题', uid())
    with pytest.raises(ValueError, match='读取核验'):
        agent.finalize(result['citation'], other)
    change = entry('请记住', relations=[dict(type='corrects', target=old, reason='纠正')])
    with pytest.raises(ValueError, match='推测'):
        agent.dispatch(tid, '', 'memory_add', dict(request_key='bad', entries=[change]))
    agent.dispatch(tid, '', 'memory_read', dict(id=ids['conclusion']))
    row = app.state.memory.notes.read(old)
    (app.state.cfg.home / 'memory' / 'notes' / row['path']).write_text(row['content'] + '\n用户手改\n', encoding='utf-8')
    with pytest.raises(ValueError, match='修改'):
        agent.dispatch(tid, '', 'memory_add', dict(request_key='conflict', entries=[change]))


def test_correction_reads_dependent_and_structural_review(service):
    app, client = service
    ids = chain(app.state.memory.writing)
    _, tid = chat(client, '请纠正：其实是同学请求图解')
    agent = app.state.agent
    for mid in [ids['event'], ids['conclusion']]:
        agent.dispatch(tid, '', 'memory_read', dict(id=mid))
    args = dict(request_key='correct', entries=[entry('其实是同学请求图解',
        relations=[dict(type='corrects', target=ids['event'], reason='原请求人错误')])])
    agent.dispatch(tid, '', 'memory_add', args)
    assert agent.dispatch(tid, '', 'memory_add', args)['duplicate']
    rows = app.state.memory.notes.scan()
    assert len(rows) == 4 and all(r['available'] for r in rows)
    assert app.state.memory.notes.read(ids['conclusion'])['review_hints']


def test_configured_key_is_rejected_before_write_ledger(service):
    app, client = service
    app.state.cfg.save(dict(api_key='synthetic-service-key'))
    _, tid = chat(client, '请记住 synthetic-service-key')
    with pytest.raises(ValueError, match='密钥'):
        app.state.agent.dispatch(tid, '', 'memory_add', dict(request_key='save', entries=[entry('synthetic-service-key')]))
    assert not app.state.memory.notes.scan()
    assert not app.state.db.rows('SELECT * FROM memory_write_requests')
