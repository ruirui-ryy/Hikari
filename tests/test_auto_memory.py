"""Deterministic contract tests, not a real-model memory quality evaluation."""
import json
import threading
import time

import pytest

from hikari.app import create_app
from hikari.core import uid


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    return create_app(tmp_path, background=False)


def turn(app, prompt, chat='chat', status='completed', age=180):
    tid, now = uid(), time.time() - age
    db = app.state.db
    db.execute('INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated,memory_status) VALUES(?,?,?,?,?,?,?,?)',
               (tid, chat, prompt, status, uid(), now, now, 'pending' if status == 'completed' else ''))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), chat, 'user', prompt, tid, now))
    if status == 'completed':
        db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), chat, 'assistant', '示例回答', tid, now + .01))
    return tid


def update(text='偏好先看例子。', quote='我喜欢先看例子', key='表达偏好', kind='用户事实', path='profile/自动记忆.md'):
    return dict(path=path, key=key, kind=kind, text=text, quote=quote)


def reviewer(app, updates):
    calls = []
    def model(messages, tools, timeout):
        assert tools == [] and 0 < timeout <= 45
        payload = json.loads(messages[-1]['content'])
        calls.append(payload)
        entries = []
        for i, item in enumerate(updates):
            source = next((t for t in payload['turns'] if item['quote'] in t['user']), payload['turns'][0])
            entries.append(dict(key=str(i), title=item['key'], body=item['text'], type='semantic',
                                nature='user_statement', sources=[dict(type='chat', conversation_id=payload['chat'],
                                message_id=source['message_id'], excerpt=item['quote'])]))
        return {'role':'assistant','content':json.dumps({'entries':entries},ensure_ascii=False),
                '_usage':{'prompt_tokens':100,'completion_tokens':20,'total_tokens':120,'private':'not stored'}}
    app.state.agent.model = model
    return calls


def test_idle_uses_notes_and_records_safe_usage(app):
    turn(app, '我喜欢先看例子')
    calls = reviewer(app, [update()])
    assert app.state.agent.review_idle()
    assert len(calls) == 1
    rows = app.state.memory.notes.scan()
    assert len(rows) == 1 and rows[0]['meta']['sources'][0]['type'] == 'chat'
    assert app.state.memory.list() == []
    usage = app.state.db.one('SELECT * FROM memory_model_usage')
    assert json.loads(usage['usage']) == {'prompt_tokens':100,'completion_tokens':20,'total_tokens':120}
    assert not app.state.agent.review_idle()
    turn(app, '我喜欢先看例子')
    assert app.state.agent.review_idle()
    assert len(app.state.memory.notes.scan()) == 1


def test_fabricated_quote_rejects_whole_batch(app):
    tid = turn(app, '我喜欢先看例子')
    reviewer(app, [update(), update(quote='伪造原话')])
    assert app.state.agent.review_idle()
    assert not app.state.memory.notes.scan()
    assert app.state.db.one('SELECT memory_status FROM tasks WHERE id=?',(tid,))['memory_status'] == 'failed'


def test_idle_uses_shared_write_path_for_correction_and_review(app):
    from test_note_writing import chain
    ids = chain(app.state.memory.writing)
    tid = turn(app, '其实当时是替同学请求图解。')
    calls = []
    def model(messages, tools, timeout):
        payload = json.loads(messages[-1]['content'])
        calls.append(payload)
        source = payload['turns'][0]
        return {'content': json.dumps({'entries': [dict(key='correct', title='纠正请求人',
                body=source['user'], type='episodic', nature='user_statement',
                sources=[dict(type='chat', conversation_id='chat', message_id=source['message_id'], excerpt=source['user'])],
                relations=[dict(type='corrects', target=ids['event'], reason='原请求人记录错误')])]}, ensure_ascii=False)}
    app.state.agent.model = model
    assert app.state.agent.review_idle()
    assert len(calls) == 1 and len(app.state.memory.notes.scan()) == 4
    assert app.state.memory.notes.read(ids['conclusion'])['review_hints']
    assert app.state.db.one('SELECT memory_status FROM tasks WHERE id=?',(tid,))['memory_status'] == 'updated'


def test_idle_preserves_repeated_occasions_as_evidence_for_one_conclusion(app):
    from test_note_writing import chain
    ids = chain(app.state.memory.writing)
    turn(app, '这次也请先画图。')
    turn(app, '另一场合也请先画图。', age=170)
    calls = []
    def model(messages, tools, timeout):
        payload = json.loads(messages[-1]['content'])
        calls.append(payload)
        assert all('sources' in r for r in payload['existing'])
        entries = [dict(key=str(i), title='再次请求图解', body='这次请求先画图。', type='episodic',
                        nature='user_statement', sources=[dict(type='chat', conversation_id='chat',
                        message_id=t['message_id'], excerpt='先画图')],
                        relations=[dict(type='supports', target=ids['conclusion'], reason='另一次独立经历')])
                   for i, t in enumerate(payload['turns'])]
        return {'content': json.dumps({'entries': entries}, ensure_ascii=False)}
    app.state.agent.model = model
    assert app.state.agent.review_idle() and len(calls) == 1
    rows = app.state.memory.notes.scan()
    events = [r for r in rows if r['meta']['title'] == '再次请求图解']
    assert len(events) == 2
    assert len({r['meta']['sources'][0]['message_id'] for r in events}) == 2
    conclusion = app.state.memory.notes.read(ids['conclusion'])
    assert sum(e['type'] == 'derived_from' for e in conclusion['meta']['relations']) == 3
    assert all(r['available'] for r in rows)


def test_queue_and_recent_activity_delay_review(app):
    turn(app, '我喜欢先看例子')
    new = turn(app, '刚说的话', age=0)
    calls = reviewer(app, [])
    assert not app.state.agent.review_idle()
    app.state.db.execute('UPDATE tasks SET updated=? WHERE id=?', (time.time() - 180, new))
    queued = turn(app, '其他聊天排队', chat='other', status='queued')
    assert not app.state.agent.review_idle()
    app.state.db.execute("UPDATE tasks SET status='cancelled' WHERE id=?", (queued,))
    assert app.state.agent.review_idle() and len(calls) == 1


@pytest.mark.parametrize('result', ['not json', '{"updates":{}}', '{"updates":[{"bad":true}]}'])
def test_bad_review_does_not_lose_answer_or_repeat(app, result):
    tid = turn(app, '普通问题')
    app.state.agent.model = lambda *args: {'content': result}
    assert app.state.agent.review_idle()
    row = app.state.db.one('SELECT * FROM tasks WHERE id=?', (tid,))
    assert row['status'] == 'completed' and row['memory_status'] == 'failed'
    assert app.state.db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))['content'] == '示例回答'
    assert app.state.memory.list() == []
    assert not app.state.agent.review_idle()


def test_recovery_does_not_replay_uncertain_review(app):
    tid = turn(app, '我喜欢先看例子')
    app.state.db.execute("UPDATE tasks SET memory_status='reviewing' WHERE id=?", (tid,))
    app.state.agent.recover()
    assert app.state.db.one('SELECT memory_status,status FROM tasks WHERE id=?', (tid,)) == {'memory_status': 'interrupted', 'status': 'completed'}
    assert not app.state.agent.review_idle()


def test_new_message_during_model_request_defers_write(app):
    tid = turn(app, '我喜欢先看例子')
    def model(*args):
        turn(app, '其实我现在喜欢先推导', status='queued', age=0)
        return {'content': json.dumps({'entries': []}, ensure_ascii=False)}
    app.state.agent.model = model
    assert app.state.agent.review_idle()
    assert app.state.memory.list() == []
    assert app.state.db.one('SELECT memory_status FROM tasks WHERE id=?', (tid,))['memory_status'] == 'pending'


def test_worker_automatically_processes_idle_pending_turn(app):
    tid = turn(app, '我喜欢先看例子')
    reviewer(app, [update()])
    agent = app.state.agent
    worker = threading.Thread(target=agent.loop)
    worker.start()
    try:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            row = app.state.db.one('SELECT memory_status FROM tasks WHERE id=?', (tid,))
            if row['memory_status'] == 'updated':
                break
            time.sleep(.02)
        assert row['memory_status'] == 'updated'
        assert app.state.memory.notes.scan()
    finally:
        agent.stop.set()
        agent.wake.set()
        worker.join(5)
    assert not worker.is_alive()


def test_timeout_preserves_answer_and_no_private_exception_details(app):
    tid = turn(app, '我喜欢先看例子')
    def model(*args):
        raise TimeoutError('敏感异常原文')
    app.state.agent.model = model
    assert app.state.agent.review_idle()
    row = app.state.db.one('SELECT * FROM tasks WHERE id=?', (tid,))
    assert row['status'] == 'completed' and row['memory_status'] == 'failed'
    assert '敏感异常原文' not in row['memory_error']


def test_model_empty_updates_changes_no_markdown(app):
    tid = turn(app, '什么是特征向量？')
    reviewer(app, [])
    assert app.state.agent.review_idle()
    assert app.state.memory.list() == []
    assert app.state.db.one('SELECT memory_status FROM tasks WHERE id=?', (tid,))['memory_status'] == 'unchanged'


def test_delete_chat_cannot_remove_inflight_review(app):
    tid = turn(app, '我喜欢先看例子')
    app.state.db.execute("UPDATE tasks SET memory_status='reviewing' WHERE id=?", (tid,))
    endpoint = next(r.endpoint for r in app.routes if getattr(r, 'path', '') == '/api/chats/{cid}' and 'DELETE' in r.methods)
    with pytest.raises(ValueError, match='整理记忆'):
        endpoint('chat')
    assert app.state.db.one('SELECT id FROM tasks WHERE id=?', (tid,))
