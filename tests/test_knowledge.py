"""Fictional trip + images; tests the shared retrieval and relationship contracts."""
import copy
import json

import pytest

from hikari.core import uid
from hikari.images import ImageLibrary
from hikari.knowledge import Knowledge
from hikari.note_format import create, parse, render
from test_hikari import service, chat
from test_images import picture
from test_chat_memory import toolcall, run
from test_note_retrieval import FakeEmbedding


def memory(app, title='虚构香港旅行', body='虚构：去年五月去香港旅行。', type='episodic'):
    text = create(title, body, type=type, nature='user_statement',
                  sources=[dict(type='manual', description='虚构验收样例')])
    mid = parse(text)[0]['id']
    app.state.memory.notes.add(text)
    return mid


def image(app, name='餐食.png', color='red'):
    return app.state.images.import_bytes(picture(color), name)['id']


def link(app, iid, mid, decision='confirm', reason='虚构：这张餐食照属于这次旅行。'):
    return app.state.knowledge.set_event(iid, mid, decision, reason,
                                        app.state.images.read(iid)['hash'], app.state.memory.notes.read(mid)['hash'])


def test_one_existing_event_many_images_and_rebuild(service):
    app, client = service
    mid = memory(app)
    first, second = image(app), image(app, '酒店.png', 'blue')
    link(app, first, mid)
    link(app, second, mid)
    assert len(app.state.memory.notes.scan()) == 1
    hits = app.state.knowledge.search('香港旅行', 'image')
    assert {h['id'] for h in hits} == {first, second}
    assert all(h['group'] == 'confirmed' for h in hits)
    assert len(client.get('/api/notes/' + mid).json()['linked_images']) == 2
    fresh = Knowledge(app.state.memory.notes, ImageLibrary(app.state.cfg))
    assert {h['id'] for h in fresh.search('香港旅行', 'image')} == {first, second}
    row = app.state.images.read(first)
    assert row['record']['events'][0]['reason'].startswith('虚构：')
    assert row['record']['history'][-1]['actor'] == 'user_event_confirm'


def test_scopes_confirmed_first_and_explicit_event_filters_exclusion(service):
    app, client = service
    mid = memory(app)
    meal, friend = image(app), image(app, '香港夜景.png', 'blue')
    link(app, meal, mid)
    link(app, friend, mid, 'exclude', '朋友发来的')
    hits = client.get('/api/knowledge/search', params={'q': '香港', 'scope': 'all'}).json()
    assert hits[0]['id'] == meal and hits[0]['group'] == 'confirmed'
    assert any(h['kind'] == 'memory' and h['id'] == mid for h in hits)
    assert next(h for h in hits if h['id'] == friend)['group'] == 'possible'
    trip = client.get('/api/knowledge/search', params={'q': '香港', 'scope': 'image', 'event_id': mid}).json()
    assert [h['id'] for h in trip] == [meal]
    memories = client.get('/api/knowledge/search', params={'q': '香港', 'scope': 'memory'}).json()
    assert all(h['kind'] == 'memory' for h in memories)
    assert all(h['kind'] == 'image' for h in app.state.knowledge.search('香港', 'image'))
    assert len(app.state.knowledge.events('香港')) == 1
    memory(app, '香港偏好', '喜欢香港', type='semantic')
    assert len(app.state.knowledge.events('香港')) == 1


def test_exclusion_survives_caption_restore_and_explicit_reconfirm_has_history(service):
    app, _ = service
    mid, iid = memory(app), image(app)
    link(app, iid, mid)
    link(app, iid, mid, 'exclude', '其实是朋友拍的')
    item = app.state.images.read(iid)
    app.state.images.restore(iid, item['hash'], 0)
    restored = app.state.images.read(iid)
    assert restored['record']['events'] == []
    assert restored['record']['exclusions'][0]['reason'] == '其实是朋友拍的'
    assert not app.state.knowledge.search('香港', 'image', event_id=mid)
    link(app, iid, mid, reason='刚核对了原片，之前认错了，这张确实是我的。')
    current = app.state.images.read(iid)['record']
    assert not current['exclusions'] and len(current['events']) == 1
    assert any(h['before']['exclusions'] for h in current['history'])


def test_image_or_event_stale_write_is_rejected_and_memory_edits_mark_link_changed(service):
    app, _ = service
    mid, iid = memory(app), image(app)
    item = app.state.images.read(iid)
    event = app.state.memory.notes.read(mid)
    app.state.images.edit(iid, item['hash'], '新标题', '')
    with pytest.raises(ValueError, match='图片资料已变化'):
        app.state.knowledge.set_event(iid, mid, 'confirm', '原照片', item['hash'], event['hash'])
    event['meta']['title'] = '虚构香港行程改正'
    app.state.memory.notes.apply({event['path']: render(event['meta'], event['body'])}, {event['path']: event['hash']})
    with pytest.raises(ValueError, match='经历已修改'):
        app.state.knowledge.set_event(iid, mid, 'confirm', '原照片', app.state.images.read(iid)['hash'], event['hash'])
    link(app, iid, mid)
    event = app.state.memory.notes.read(mid)
    app.state.memory.notes.apply({event['path']: render(event['meta'], event['body'] + '\n新增更正')}, {event['path']: event['hash']})
    hits = app.state.knowledge.search('香港', 'image')
    assert hits[0]['group'] == 'possible'
    assert app.state.knowledge.image_read(iid)['event_links'][0]['state'] == 'changed'


def test_non_event_target_and_invalid_decision_are_rejected(service):
    app, _ = service
    iid, semantic = image(app), memory(app, type='semantic')
    with pytest.raises(ValueError, match='经历记忆'):
        link(app, iid, semantic)
    with pytest.raises(ValueError):
        link(app, iid, semantic, 'automatic')
    assert not app.state.images.read(iid)['record']['events']


def test_memory_and_image_vectors_are_separate_and_rebuildable(service):
    app, _ = service
    memory(app, '早上学习', '早上学习', type='semantic')
    iid = image(app, 'photo.png')
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], '早上日出', '')
    k = app.state.knowledge
    fake = FakeEmbedding()
    k.memory.embedder = k.image_index.embedder = fake
    assert k.memory.cache != k.image_index.cache
    for mode in ['keyword', 'semantic', 'hybrid']:
        assert any(h['id'] == iid for h in k.search('早上', 'image', mode))
        assert {h['kind'] for h in k.search('早上', 'all', mode)} == {'memory', 'image'}
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], '晚上', '')
    assert k.search('晚上', 'image', 'semantic')[0]['id'] == iid
    assert not k.search('早上', 'image', 'keyword')
    k.image_index.cache.unlink()
    assert k.search('晚上', 'image', 'semantic')[0]['id'] == iid


def test_unrelated_semantic_results_are_empty_for_images_memories_and_all(service, monkeypatch):
    app, client = service
    memory(app, '虚构旅行', type='semantic')
    iid = image(app)
    k = app.state.knowledge
    for retrieval in [k.memory, k.image_index]:
        monkeypatch.setattr(retrieval, '_semantic', lambda query, rows: {r['meta']['id']: 0.2 for r in rows})
    for scope in ['image', 'memory', 'all']:
        for mode in ['semantic', 'hybrid']:
            response = client.get('/api/knowledge/search', params=dict(q='宇宙飞船', scope=scope, mode=mode))
            assert response.status_code == 200 and response.json() == []
    event = memory(app, '香港旅行', '虚构：香港旅行期间拍摄。')
    link(app, iid, event)
    hits = k.search('香港旅行', 'image', 'semantic')
    assert len(hits) == 1 and hits[0]['id'] == iid and hits[0]['group'] == 'confirmed'


def test_chat_search_read_image_snapshot_and_history_link_authorization(service):
    app, client = service
    mid, iid = memory(app), image(app)
    link(app, iid, mid)
    _, tid = chat(client, '找到我以前去香港旅游的照片', uid())
    calls = []
    def model(messages, tools, timeout):
        calls.append(1)
        if messages[-1]['role'] == 'user':
            return toolcall('memory_read', dict(query='香港', mode='keyword', scope='image', event_id=mid))
        result = json.loads(messages[-1]['content'])
        if isinstance(result, list):
            assert 'record' not in result[0] and 'vision' not in result[0]
            return toolcall('memory_read', dict(id=result[0]['id'], scope='image'))
        assert 'history' not in result['record'] and 'media' not in result['record']
        return dict(role='assistant', content='找到这张餐食照：' + result['citation'])
    run(app, tid, model)
    assert len(calls) == 3
    answer = app.state.db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))['content']
    eid = answer.split('/api/sources/')[1].split(')')[0]
    saved = client.get('/api/sources/' + eid).json()
    assert saved['kind'] == 'image' and saved['image_available'] and saved['current']
    assert client.get(f'/api/sources/{eid}/image').headers['cache-control'] == 'no-store'
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], '后来改名', '修改后的说明')
    historical = client.get('/api/sources/' + eid).json()
    assert not historical['current'] and historical['image_available']
    assert '修改后的说明' not in historical['text']
    _, other = chat(client, '再看看照片', uid())
    for forged in [answer, f'[[image:{eid}]]', f'<img src="/api/sources/{eid}/image">', f'[图](/api/images/{iid}/file)']:
        with pytest.raises(ValueError):
            app.state.agent.finalize(forged, other)
    reread = app.state.agent.dispatch(other, '', 'memory_read', {'id': iid, 'scope': 'image'})
    assert '/api/sources/' in app.state.agent.finalize(reread['citation'], other)
    app.state.images.locate(item['record']).unlink()
    assert not client.get('/api/sources/' + eid).json()['image_available']
    assert client.get(f'/api/sources/{eid}/image').status_code == 409


def test_endpoints_require_login_and_relationships_are_backed_up(service):
    app, client = service
    mid, iid = memory(app), image(app)
    params = dict(event_id=mid, decision='confirm', reason='同次旅行', expected_hash=app.state.images.read(iid)['hash'],
                  expected_event_hash=app.state.memory.notes.read(mid)['hash'])
    assert client.post(f'/api/images/{iid}/event', json=params).status_code == 200
    assert client.post(f'/api/images/{iid}/event', json=params).status_code == 409
    for invalid in [dict(q='x', scope='other'), dict(q='', scope='all'), dict(q='x', mode='auto')]:
        assert client.get('/api/knowledge/search', params=invalid).status_code == 409
    assert client.post('/api/backup').status_code == 200
    client.cookies.clear()
    for path in ['/api/knowledge/search?q=香港', '/api/events/search?q=香港']:
        assert client.get(path).status_code == 401
    assert client.post(f'/api/images/{iid}/event', json=params).status_code == 401
