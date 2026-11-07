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


@pytest.mark.parametrize('mode', ['external', 'user', 'undo', 'delete'])
def test_protected_automatic_file_never_overwritten(app, mode):
    mem = app.state.memory
    mem.apply_personal([update()], [], '我喜欢先看例子', 'old')
    old = mem.list()[0]
    if mode == 'external':
        (mem.root / old['path']).write_text('手工整理', encoding='utf-8')
    elif mode == 'user':
        mem.write(old['path'], '网页编辑', 'user', old['hash'])
    elif mode == 'delete':
        mem.delete(old['id'], old['hash'])
    else:
        mem.undo(app.state.db.one('SELECT id FROM revisions')['id'])
    before = (mem.root / old['path']).read_text('utf-8')
    with pytest.raises(ValueError):
        mem.apply_personal([update('偏好先推导。', '我喜欢先推导')], mem.list(), '我喜欢先推导', 'new')
    assert (mem.root / old['path']).read_text('utf-8') == before


def test_snapshot_race_and_invalid_batch_are_rejected_before_write(app):
    mem = app.state.memory
    mem.apply_personal([update()], [], '我喜欢先看例子', 'old')
    snapshot = mem.list()
    mem.write(snapshot[0]['path'], '并发修改', 'user', snapshot[0]['hash'])
    with pytest.raises(ValueError):
        mem.apply_personal([update('偏好先推导。', '我喜欢先推导')], snapshot, '我喜欢先推导', 'new')
    assert mem.list()[0]['content'] == '并发修改'
    with pytest.raises(ValueError):
        mem.apply_personal([update(path='learning/自动记忆.md'), update(quote='伪造用户原话')], mem.list(), '我喜欢先看例子', 'new')
    assert not (mem.root / 'learning/自动记忆.md').exists()


def test_answer_marks_pending_and_next_chat_receives_relevant_memory(app):
    mem = app.state.memory
    for i in range(35):
        mem.write(f'understanding/a{i}.md', '资料理解', 'user')
    mem.apply_personal([update()], mem.list(), '我喜欢先看例子', 'old')
    tid = turn(app, '给我一个例子', chat='new-chat', status='queued', age=0)
    contexts = []
    def model(messages, tools, timeout):
        contexts.append(messages[0]['content'])
        return {'role': 'assistant', 'content': '例子：……'}
    app.state.agent.model = model
    app.state.agent.run(app.state.db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
    assert len(contexts) == 1 and '偏好先看例子' in contexts[0]
    assert app.state.db.one('SELECT memory_status FROM tasks WHERE id=?', (tid,))['memory_status'] == 'pending'


def test_credentials_rejected_without_partial_write(app):
    app.state.cfg.save({'api_key': 'private-test-key'})
    with pytest.raises(ValueError):
        app.state.memory.apply_personal([update(), update('private-test-key', 'private-test-key', '密钥')], [],
                                        '我喜欢先看例子 private-test-key', 'new')
    assert app.state.memory.list() == []


