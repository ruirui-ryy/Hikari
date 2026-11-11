"""Removal is tested with generated assets and fictional records only."""
import copy
import json
import time

import pytest
from fastapi.testclient import TestClient

from hikari.app import create_app
from hikari.core import digest, password_hash, uid
from hikari.note_format import create, parse
from test_images import picture
from test_knowledge import memory, link


@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path, background=False)


def photo(app, color='red'):
    return app.state.images.import_bytes(picture(color), str(color) + '.png')['id']


def remove(app, iid, mode='forget'):
    service = app.state.image_removal
    preview = service.preview(iid, mode)
    service.execute(iid, mode, preview['token'])
    return preview


def sourced_note(app, iid):
    images = app.state.images
    row = images.read(iid)
    images.edit(iid, row['hash'], '虚构照片', '虚构：香港旅行时拍的。')
    text = create('虚构香港旅行', '虚构：香港旅行时拍的。', type='episodic', nature='user_statement',
                  sources=[dict(type='image', image_id=iid, field='user_notes',
                                version=digest('虚构：香港旅行时拍的。'), excerpt='虚构：香港旅行时拍的。')])
    mid = parse(text)[0]['id']
    app.state.memory.notes.add(text)
    link(app, iid, mid)
    return mid


def test_catalog_is_metadata_only_then_bounded_by_month(app, monkeypatch):
    images = app.state.images
    for i in range(43):
        iid = photo(app, (i, 50, 80))
        row = images.read(iid)
        r = copy.deepcopy(row['record'])
        r['capture'] = {'datetime_original': '2025-05-02T12:00:00'}
        images.save(row, r, 'fixture')
    original = images.summary
    monkeypatch.setattr(images, 'summary', lambda row: pytest.fail('Overview must not open original photos'))
    overview = images.catalog()
    assert overview == dict(total=43, buckets=[dict(key='2025-05', count=43)], issues=[])
    monkeypatch.setattr(images, 'summary', original)
    a, b = images.catalog('2025-05'), images.catalog('2025-05', 40)
    assert len(a['images']) == 40 and len(b['images']) == 3
    assert not {r['id'] for r in a['images']} & {r['id'] for r in b['images']}


def test_delete_original_keeps_text_history_event_and_cannot_restore_pixels(app):
    images = app.state.images
    iid = photo(app)
    mid = sourced_note(app, iid)
    row = images.read(iid)
    cached = images.preview(iid)
    original = images.locate(row['record'])
    alias = original.with_name('renamed.png')
    alias.write_bytes(original.read_bytes())
    backup = images.cfg.home / 'backups' / 'old.zip'
    backup.write_bytes(b'fixture archive')
    p = remove(app, iid, 'original')
    assert p['originals'] == 2 and p['memories'] == []
    assert not original.exists() and not alias.exists() and not cached.exists()
    assert backup.exists()
    current = images.read(iid)
    assert current['record']['user_notes'] == row['record']['user_notes']
    assert current['record']['events'] == row['record']['events']
    assert app.state.memory.notes.read(mid)['available']
    images.restore(iid, current['hash'], 0)
    with pytest.raises(ValueError, match='原图已删除'):
        images.locate(images.read(iid)['record'])
    assert not images.recognize_one()
    assert images.import_bytes(picture(), 'restored.png')['duplicate']
    assert images.locate(images.read(iid)['record']).exists()
    current = images.read(iid)
    images.restore(iid, current['hash'], len(current['record']['history']) - 1)
    assert images.locate(images.read(iid)['record']).exists()


def test_forget_removes_sources_derived_notes_snapshots_backups_and_preserves_shared_manual_event(app):
    images, notes, db = app.state.images, app.state.memory.notes, app.state.db
    iid, other = photo(app), photo(app, 'blue')
    mid = sourced_note(app, iid)
    manual = memory(app, '保留的手写经历')
    link(app, iid, manual)
    link(app, other, mid)
    link(app, other, manual)
    derived = memory(app, '虚构派生结论', type='semantic')
    notes.relate(derived, mid, 'derived_from', '虚构推导')
    neighbour = memory(app, '保留的相关记忆', type='semantic')
    notes.relate(neighbour, mid, 'related_to', '虚构关联')
    cached = images.preview(iid)
    db.execute('INSERT INTO image_read_evidence VALUES(?,?,?,?,?)', ('image-evidence', 'task-one', iid, images.read(iid)['hash'], json.dumps({'private': 'fixture secret'})))
    db.execute('INSERT INTO memory_read_evidence VALUES(?,?,?,?,?)', ('memory-evidence', 'task-one', mid, notes.read(mid)['hash'], json.dumps({'private': 'fixture secret'})))
    now = time.time()
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', ('chat-one', '虚构照片讨论', '', now))
    db.execute("INSERT INTO tasks(id,chat,prompt,status,created,updated) VALUES(?,?,?,?,?,?)", ('task-one', 'chat-one', '虚构讨论', 'completed', now, now))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', ('message-one', 'chat-one', 'assistant', '/api/sources/image-evidence', 'task-one', now))
    # An unrelated conversation must survive.
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', ('keep-chat', '保留聊天', '', now))
    db.execute('INSERT INTO image_organization_jobs VALUES(?,?,?,?,?)', ('old-job', json.dumps({'image': iid}), '{}', '[]', 'applied'))
    for name in ['test.zip', 'old.sqlite3']:
        (images.cfg.home / 'backups' / name).write_bytes(b'fictional backup')
    generated = images.cfg.home / 'generated' / 'quote.md'
    generated.write_text('引用 /api/sources/image-evidence', encoding='utf-8')
    before = images.read(iid)
    p = app.state.image_removal.preview(iid, 'forget')
    assert {n['id'] for n in p['memories']} == {mid, derived}
    assert {n['id'] for n in p['updated_memories']} == {neighbour}
    assert len(p['chats']) == 1 and len(p['backups']) == 2 and len(p['other_images']) == 1
    assert before['path'].exists() and cached.exists()  # Preview does not mutate.
    app.state.image_removal.execute(iid, 'forget', p['token'])
    assert not before['path'].exists() and not cached.exists() and not generated.exists()
    assert not list((images.cfg.home / 'backups').iterdir())
    assert {n['meta']['id'] for n in notes.scan()} == {manual, neighbour}
    assert notes.read(neighbour)['available'] and notes.read(neighbour)['meta']['relations'] == []
    survivor = images.read(other)['record']
    assert [e['target'] for e in survivor['events']] == [manual]
    assert survivor['history'] == []
    assert db.one('SELECT id FROM chats WHERE id=?', ('keep-chat',))
    for table in ['image_read_evidence', 'memory_read_evidence', 'image_organization_jobs', 'messages']:
        assert not db.rows('SELECT * FROM ' + table)
    assert not db.one('SELECT id FROM tasks WHERE id=?', ('task-one',))
    for op in db.rows('SELECT * FROM memory_operations'):
        assert all(mid not in (notes._unpack(i[k]) or b'').decode('utf-8') for i in json.loads(op['plan']) for k in ['before', 'after'])
    assert all(h['id'] != iid for h in app.state.knowledge.search('虚构照片', 'image'))
    assert not app.state.agent.image_review.recover()


@pytest.mark.parametrize('change', ['photo', 'note', 'backup', 'chat'])
def test_stale_preview_never_deletes_changed_scope(app, change):
    iid = photo(app)
    mid = sourced_note(app, iid)
    removal = app.state.image_removal
    p = removal.preview(iid, 'forget')
    if change == 'photo':
        row = app.state.images.read(iid)
        app.state.images.edit(iid, row['hash'], '新标题', '保留的新说明')
    elif change == 'note':
        memory(app, '新增记忆')
    elif change == 'backup':
        (app.state.cfg.home / 'backups' / 'new.zip').write_bytes(b'new archive')
    else:
        app.state.db.execute('INSERT INTO chats VALUES(?,?,?,?)', ('new-chat', '新聊天', '', time.time()))
    with pytest.raises(ValueError, match='重新预览'):
        removal.execute(iid, 'forget', p['token'])
    assert app.state.images.read(iid)
    assert app.state.memory.notes.read(mid)


@pytest.mark.parametrize('stage', ['persisted', 'file_written', 'database_cleaned'])
def test_restart_finishes_interrupted_forget_without_model_or_recreation(app, monkeypatch, stage):
    iid = photo(app)
    sourced_note(app, iid)
    r = app.state.image_removal
    p = r.preview(iid, 'forget')
    def fail(point):
        if point == stage:
            raise RuntimeError('simulated power loss')
    monkeypatch.setattr(r, '_checkpoint', fail)
    with pytest.raises(RuntimeError):
        r.execute(iid, 'forget', p['token'])
    fresh = create_app(app.state.cfg.home, background=False)
    assert not fresh.state.images.scan()[0]  # Pending erasure is never offered to retrieval.
    fresh.state.image_removal.recover()
    fresh.state.agent.recover()
    assert not fresh.state.images.scan()[0] and not fresh.state.memory.notes.scan()
    assert fresh.state.db.rows('SELECT state,plan FROM image_removal_jobs') == [dict(state='applied', plan='{}')]


def test_external_change_during_recovery_is_preserved_and_isolated(app, monkeypatch):
    iid = photo(app)
    sourced_note(app, iid)
    r = app.state.image_removal
    row = app.state.images.read(iid)
    p = r.preview(iid, 'forget')
    monkeypatch.setattr(r, '_checkpoint', lambda stage: (_ for _ in ()).throw(RuntimeError()) if stage == 'persisted' else None)
    with pytest.raises(RuntimeError):
        r.execute(iid, 'forget', p['token'])
    row['path'].write_text(row['markdown'] + '\n保留外部编辑\n', encoding='utf-8')
    r.recover()
    assert row['path'].read_text('utf-8').endswith('保留外部编辑\n')
    assert not app.state.images.scan()[0]
    assert app.state.db.one('SELECT state FROM image_removal_jobs')['state'] == 'conflict'


def test_removal_routes_require_login_and_current_preview(app):
    cfg = app.state.cfg
    cfg.save(dict(username='test', password=password_hash('test-password')))
    iid = photo(app)
    with TestClient(app) as client:
        client.headers['X-Hikari'] = '1'
        path = '/api/images/' + iid + '/removal'
        assert client.get(path, params={'mode': 'forget'}).status_code == 401
        assert client.post('/api/login', json=dict(username='test', password='test-password')).status_code == 200
        assert client.get('/api/images?overview=true').json()['total'] == 1
        p = client.get(path, params={'mode': 'original'}).json()
        assert client.post(path, json=dict(mode='original', token=p['token']), headers={'Origin': 'https://evil.example'}).status_code == 403
        assert client.post(path, json=dict(mode='original', token=p['token'])).status_code == 200
        assert client.get('/api/images/' + iid + '/file').status_code == 409


def test_source_file_is_read_only_and_caches_are_removed(app):
    source = app.state.cfg.home.parent / (uid() + '-source.png')
    source.write_bytes(picture())
    iid = app.state.images.import_bytes(source.read_bytes(), source.name)['id']
    for index in [app.state.knowledge.memory, app.state.knowledge.image_index]:
        index.cache.parent.mkdir(parents=True, exist_ok=True)
        index.cache.write_bytes(b'fixture disposable cache')
    remove(app, iid)
    assert source.read_bytes() == picture()
    assert all(not index.cache.exists() for index in [app.state.knowledge.memory, app.state.knowledge.image_index])


def test_forget_follows_chat_grounding_and_correction_versions(app):
    iid = photo(app)
    db, notes = app.state.db, app.state.memory.notes
    now = time.time()
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', ('chat-source', '虚构旅行说明', '', now))
    db.execute("INSERT INTO tasks(id,chat,prompt,status,created,updated) VALUES(?,?,?,?,?,?)", ('source-task', 'chat-source', '虚构旅行说明', 'completed', now, now))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', ('source-message', 'chat-source', 'user', '虚构：这是我的旅行照片', 'source-task', now))
    text = create('虚构旅行', '虚构：用户说明的旅行', type='episodic', nature='user_statement',
                  sources=[dict(type='chat', conversation_id='chat-source', message_id='source-message', excerpt='虚构：这是我的旅行照片')])
    mid = parse(text)[0]['id']
    notes.add(text)
    row = app.state.images.read(iid)
    record = copy.deepcopy(row['record'])
    record['events'] = [dict(target=mid, event_hash=notes.read(mid)['hash'], title='虚构旅行',
                            at='2025-05-02', reason='用户说明', actor='agent', evidence=[dict(type='chat', conversation_id='chat-source', message_id='source-message', excerpt='虚构：这是我的旅行照片')])]
    app.state.images.save(row, record, 'fixture')
    corrected = memory(app, '虚构更正的旅行')
    notes.relate(corrected, mid, 'corrects', '虚构更正')
    p = remove(app, iid)
    assert {m['id'] for m in p['memories']} == {mid, corrected}
    assert not notes.scan() and not db.rows('SELECT * FROM chats')


def test_pending_cleanup_blocks_replay_import_memory_write_and_backup(app, monkeypatch):
    iid = photo(app)
    mid = sourced_note(app, iid)
    db, notes, removal = app.state.db, app.state.memory.notes, app.state.image_removal
    note_path = notes._path(notes.read(mid)['path'])
    operation = next(op for op in db.rows('SELECT * FROM memory_operations')
                     if any(i.get('id') == mid for i in json.loads(op['plan'])))
    db.execute("UPDATE memory_operations SET state='pending' WHERE id=?", (operation['id'],))
    p = removal.preview(iid, 'forget')
    monkeypatch.setattr(removal, '_checkpoint', lambda stage: (_ for _ in ()).throw(RuntimeError()) if stage == 'persisted' else None)
    with pytest.raises(RuntimeError):
        removal.execute(iid, 'forget', p['token'])
    note_path.unlink()
    notes.recover()
    app.state.agent.recover()
    assert not note_path.exists()
    assert not app.state.agent.review_idle()
    with pytest.raises(ValueError, match='清理尚未完成'):
        photo(app, 'green')
    with pytest.raises(ValueError, match='清理尚未完成'):
        app.state.memory.writing.memory_add('pending-cleanup-write', [dict(key='test', title='虚构', body='虚构',
            sources=[dict(type='manual', description='虚构样例')], relations=[])])
    backup = next(route.endpoint for route in app.routes if getattr(route, 'path', '') == '/api/backup')
    with pytest.raises(ValueError, match='清理尚未完成'):
        backup()


def test_changed_original_does_not_hide_an_identical_renamed_copy(app):
    iid = photo(app)
    images = app.state.images
    original = images.locate(images.read(iid)['record'])
    renamed = original.with_name('still-original.png')
    renamed.write_bytes(original.read_bytes())
    original.write_bytes(b'new unrelated file, a different size')
    p = remove(app, iid, 'original')
    assert p['originals'] == 1 and not renamed.exists()
    assert original.read_bytes() == b'new unrelated file, a different size'
