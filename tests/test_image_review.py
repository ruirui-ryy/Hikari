"""Organization contracts using generated photos and controlled model responses."""
import copy
import json
import time

import pytest

from hikari.app import create_app
from hikari.core import digest, uid
from hikari.image_review import ImageReview
from test_images import picture
from test_knowledge import memory, link


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    return create_app(tmp_path, background=False)


def photo(app, color='red', notes='', capture=None):
    images = app.state.images
    iid = images.import_bytes(picture(color), color + '.png')['id']
    item = images.read(iid)
    record = copy.deepcopy(item['record'])
    record.update(user_notes=notes, capture=capture or {})
    record['vision'] = dict(state='complete', observations='海港和建筑', ocr='', hypotheses='')
    images.save(item, record, 'synthetic_fixture')
    return iid


def model_new(counter, hook=None):
    def model(messages, tools, timeout):
        counter.append(1)
        payload = json.loads(messages[-1]['content'])
        if hook:
            hook(payload)
        source = lambda c: dict(type='image', image_id=c['image']['id'], field='user_notes', excerpt=c['image']['user_notes'])
        entry = dict(key='trip', title='虚构香港旅行', body='虚构：2025年5月去香港旅行。', type='episodic', nature='user_statement',
                     sources=[source(payload['images'][0])], relations=[], valid_from='2025-05-01', valid_until='2025-05-06')
        decisions = [dict(image_id=c['image']['id'], decision='confirm', event_id='@trip', reason='用户说明属于同次香港旅行',
                          sources=[source(c)]) for c in payload['images']]
        return {'content': json.dumps(dict(entries=[entry], decisions=decisions)), '_usage': {'total_tokens': 200}}
    return model


def run_review(app, model, **kw):
    return app.state.agent.image_review.run(model, 'synthetic-model', **kw)


def test_many_photos_create_one_existing_module_event_and_no_repeat(app):
    notes = '虚构：这些是我2025年5月去香港旅行拍的照片。'
    capture = dict(datetime_original='2025-05-02T20:30:00', latitude=22.3, longitude=114.17)
    ids = [photo(app, 'red', notes, capture), photo(app, 'blue', notes, capture)]
    calls = []
    assert run_review(app, model_new(calls))
    rows = app.state.memory.notes.scan()
    assert len(rows) == 1 and rows[0]['meta']['type'] == 'episodic'
    mid = rows[0]['meta']['id']
    assert len(app.state.knowledge.event_images(mid)) == 2
    for iid in ids:
        r = app.state.images.read(iid)['record']
        assert r['events'][0]['actor'] == 'agent'
        assert r['organization']['state'] == 'done'
    assert rows[0]['sources'][0]['type'] == 'image'
    assert rows[0]['sources'][0]['current_image_version'] is True
    assert not run_review(app, model_new(calls)) and calls == [1]
    assert len(app.state.db.rows('SELECT * FROM image_organization_usage')) == 1


def test_caption_only_does_not_create_event_or_call_cloud(app):
    iid = photo(app)
    def forbidden(*args):
        raise AssertionError('No cloud call expected')
    assert run_review(app, forbidden)
    assert not app.state.memory.notes.scan()
    assert app.state.images.read(iid)['record']['organization']['state'] == 'done'
    assert not run_review(app, forbidden)


def dated_event(app, title='虚构香港旅行'):
    mid = memory(app, title)
    row = app.state.memory.notes.read(mid)
    from hikari.note_format import render
    row['meta'].update(valid_from='2025-05-01', valid_until='2025-05-06')
    app.state.memory.notes.apply({row['path']: render(row['meta'], row['body'])}, {row['path']: row['hash']})
    return mid


def test_unique_time_and_place_link_locally_and_anchor_edits_trigger_review(app):
    mid = dated_event(app)
    capture = dict(datetime_original='2025-05-02T20:30:00', latitude=22.3, longitude=114.17)
    anchor = photo(app, 'red', capture=capture)
    iid = photo(app, 'blue', capture=capture)
    link(app, anchor, mid)
    def forbidden(*args):
        raise AssertionError('No cloud call expected')
    assert run_review(app, forbidden)
    edge = app.state.images.read(iid)['record']['events'][0]
    assert edge['target'] == mid and edge['evidence'][0]['type'] == 'capture'
    assert not app.state.db.rows('SELECT * FROM image_organization_usage')
    assert not run_review(app, forbidden)  # Organization stamps do not invalidate anchors.
    link(app, anchor, mid, 'exclude', '参照照片是朋友发来的')
    assert app.state.knowledge.image_read(iid)['event_links'][0]['state'] == 'changed'
    assert run_review(app, forbidden)
    assert app.state.images.read(iid)['record']['organization']['state'] == 'questions'


def test_time_alone_or_multiple_events_asks_and_preserves_user_link(app):
    first, second = dated_event(app), dated_event(app, '虚构另一次香港行程')
    capture = dict(datetime_original='2025-05-02T20:30:00', latitude=22.3, longitude=114.17)
    a, b, iid = photo(app, 'red', capture=capture), photo(app, 'blue', capture=capture), photo(app, 'green', capture=capture)
    link(app, a, first)
    link(app, b, second)
    assert run_review(app, lambda *args: pytest.fail('should be local'))
    r = app.state.images.read(iid)['record']
    assert not r['events'] and r['organization']['state'] == 'questions'
    assert len(app.state.images.read(a)['record']['events']) == 1
    assert len(app.state.images.read(b)['record']['events']) == 1
    assert not run_review(app, lambda *args: pytest.fail('should not repeat'))


def test_exclusion_and_opt_out_are_durable(app):
    mid = dated_event(app)
    capture = dict(datetime_original='2025-05-02T20:30:00', latitude=22.3, longitude=114.17)
    anchor, iid = photo(app, 'red', capture=capture), photo(app, 'blue', capture=capture)
    link(app, anchor, mid)
    link(app, iid, mid, 'exclude', '不是我的旅行照片')
    no_memory = photo(app, 'green', '不要记住这张照片的经历')
    assert run_review(app, lambda *args: pytest.fail('no cloud call'))
    assert not app.state.images.read(iid)['record']['events']
    assert not app.state.images.read(no_memory)['record']['events']
    assert len(app.state.memory.notes.scan()) == 1


def test_invalid_source_rejected_and_retry_is_explicit(app):
    iid = photo(app, notes='这是我的香港旅行照片')
    calls = []
    def bad(messages, tools, timeout):
        response = model_new(calls)(messages, tools, timeout)
        proposal = json.loads(response['content'])
        proposal['entries'][0]['sources'][0]['excerpt'] = '助手编出来的经历'
        response['content'] = json.dumps(proposal)
        return response
    assert run_review(app, bad)
    assert not app.state.memory.notes.scan()
    assert app.state.images.read(iid)['record']['organization']['state'] == 'failed'
    assert not run_review(app, bad) and len(calls) == 1
    app.state.images.retry_organization(iid, app.state.images.read(iid)['hash'])
    assert run_review(app, model_new(calls)) and len(calls) == 2
    assert not run_review(app, model_new(calls))


def test_queued_chat_or_concurrent_edit_discards_model_result(app):
    iid = photo(app, notes='这是我的香港旅行照片')
    flag, calls = [False], []
    assert not run_review(app, model_new(calls, lambda payload: flag.__setitem__(0, True)), cancelled=lambda: flag[0])
    assert not app.state.memory.notes.scan()
    assert not app.state.images.read(iid)['record'].get('organization')
    def edit(payload):
        item = app.state.images.read(iid)
        app.state.images.edit(iid, item['hash'], '我的修改', '其实是朋友发来的')
    assert run_review(app, model_new(calls, edit))
    assert not app.state.memory.notes.scan()
    assert app.state.images.read(iid)['record']['user_notes'] == '其实是朋友发来的'


class Crash(BaseException):
    pass


@pytest.mark.parametrize('stage', ['notes_written', 'image_written'])
def test_interrupted_publication_recovers_without_model_or_duplicate_event(app, stage):
    ids = [photo(app, 'red', '这是我的香港旅行照片'), photo(app, 'blue', '这是我的香港旅行照片')]
    reviewer, calls = app.state.agent.image_review, []
    def checkpoint(name):
        if name == stage:
            raise Crash()
    reviewer._checkpoint = checkpoint
    with pytest.raises(Crash):
        run_review(app, model_new(calls))
    recovered = ImageReview(app.state.knowledge, app.state.memory, app.state.db)
    recovered.recover()
    assert len(calls) == 1 and len(app.state.memory.notes.scan()) == 1
    assert all(app.state.images.read(iid)['record']['events'] for iid in ids)
    assert app.state.db.one('SELECT state FROM image_organization_jobs')['state'] == 'applied'
    recovered.recover()
    assert all(len(app.state.images.read(iid)['record']['events']) == 1 for iid in ids)


def test_image_source_change_marks_event_and_direct_inference_for_review(app):
    iid = photo(app, notes='这是我的香港旅行照片')
    assert run_review(app, model_new([]))
    event = app.state.memory.notes.scan()[0]
    mid = event['meta']['id']
    app.state.memory.writing.memory_add('image-inference-001', [dict(key='guess', title='虚构归纳', body='可能喜欢海边',
        type='semantic', nature='inference', sources=[dict(type='manual', description='虚构样例')],
        relations=[dict(type='derived_from', target=mid, reason='虚构旅行经历')])], expected={mid: event['hash']})
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], item['record']['title'], '其实是朋友发来的')
    rows = app.state.memory.notes.scan()
    event = next(r for r in rows if r['meta']['id'] == mid)
    inference = next(r for r in rows if r['meta']['type'] == 'semantic')
    assert event['sources'][0]['current_image_version'] is False
    assert any('图片依据已更新' in h for h in event['review_hints'])
    assert any('图片依据已更新' in h for h in inference['review_hints'])
    assert '可能喜欢海边' in inference['body']


def test_followup_dialogue_uses_only_photos_actually_shown(app):
    ids = [photo(app, 'red'), photo(app, 'blue')]
    db, agent = app.state.db, app.state.agent
    cid, tid, at = uid(), uid(), time.time() - 600
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', (cid, '虚构', '', at))
    db.execute('INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated) VALUES(?,?,?,?,?,?,?)',
               (tid, cid, '找照片', 'completed', uid(), at, at))
    sources = [agent.dispatch(tid, '', 'memory_read', {'id': iid, 'scope': 'image'}) for iid in ids]
    answer = agent.finalize(sources[0]['citation'], tid)  # Second photo was read, but never shown.
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), cid, 'assistant', answer, tid, at + 1))
    message_id = uid()
    text = '这张是我去香港旅行拍的。'
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (message_id, cid, 'user', text, 'followup', at + 2))
    reviewer = agent.image_review
    assert reviewer.dialogue(ids[0])[0]['message_id'] == message_id
    assert not reviewer.dialogue(ids[1])
    payload = reviewer.prepare()
    normalized = reviewer.source(dict(type='chat', conversation_id=cid, message_id=message_id, excerpt=text), payload, ids[0])
    assert normalized['excerpt'] == text
    with pytest.raises(ValueError):
        reviewer.source(dict(type='chat', conversation_id=cid, message_id=message_id, excerpt=text), payload, ids[1])
    def from_dialogue(messages, tools, timeout):
        proposal = dict(entries=[dict(key='trip', title='香港旅行', body=text, type='episodic', nature='user_statement',
                                     sources=[normalized], relations=[])], decisions=[
            dict(image_id=iid, decision='confirm' if iid == ids[0] else 'none', event_id='@trip' if iid == ids[0] else '',
                 reason='用户确认了展示的照片' if iid == ids[0] else '保留独立图片', sources=[normalized] if iid == ids[0] else [])
            for iid in ids])
        return {'content': json.dumps(proposal)}
    assert run_review(app, from_dialogue)
    event = app.state.memory.notes.scan()[0]
    assert event['meta']['sources'][0]['message_id'] == message_id
    assert app.state.images.read(ids[0])['record']['events']
    assert not app.state.images.read(ids[1])['record']['events']


def test_later_batch_reuses_event_and_preserves_single_event(app):
    photo(app, notes='这是我2025年5月香港旅行的照片')
    assert run_review(app, model_new([]))
    iid = photo(app, 'blue', '这是同一次香港旅行的餐食照片')
    def reuse(messages, tools, timeout):
        payload = json.loads(messages[-1]['content'])
        mid = next(n['id'] for n in payload['existing'] if n['type'] == 'episodic')
        decisions = [dict(image_id=c['image']['id'], decision='confirm', event_id=mid, reason='同一次旅行',
                          sources=[dict(type='image', image_id=c['image']['id'], field='user_notes', excerpt=c['image']['user_notes'])])
                     for c in payload['images']]
        return {'content': json.dumps(dict(entries=[], decisions=decisions))}
    assert run_review(app, reuse)
    assert len(app.state.memory.notes.scan()) == 1
    assert len(app.state.images.read(iid)['record']['events']) == 1
    assert not run_review(app, reuse)


def test_crash_recovery_never_overwrites_external_edit(app):
    ids = [photo(app, 'red', '这是我的香港旅行照片'), photo(app, 'blue', '这是我的香港旅行照片')]
    reviewer = app.state.agent.image_review
    reviewer._checkpoint = lambda stage: (_ for _ in ()).throw(Crash()) if stage == 'image_written' else None
    with pytest.raises(Crash):
        run_review(app, model_new([]))
    plan = json.loads(app.state.db.one('SELECT plan FROM image_organization_jobs')['plan'])
    second = app.state.images.read(plan[-1]['id'])
    app.state.images.edit(second['record']['id'], second['hash'], '保留我的修改', '用户补充')
    before = app.state.images.read(second['record']['id'])['hash']
    ImageReview(app.state.knowledge, app.state.memory, app.state.db).recover()
    assert app.state.images.read(second['record']['id'])['hash'] == before
    assert app.state.db.one('SELECT state FROM image_organization_jobs')['state'] == 'conflict'


def test_opt_out_survives_text_edits_and_can_be_explicitly_enabled(app):
    iid = photo(app, notes='不要记住这张照片的经历')
    assert run_review(app, lambda *args: pytest.fail('no cloud call'))
    assert app.state.images.read(iid)['record']['memory_opt_out']
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], '修改标题', '一张海港照片')
    assert run_review(app, lambda *args: pytest.fail('opt-out persists'))
    assert not app.state.memory.notes.scan()
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], '香港旅行', '这是我的香港旅行照片', auto_memory=True)
    assert run_review(app, model_new([]))
    assert len(app.state.memory.notes.scan()) == 1


def test_organization_retry_endpoint_checks_current_version(tmp_path):
    from fastapi.testclient import TestClient
    from hikari.core import password_hash
    app = create_app(tmp_path, background=False)
    app.state.cfg.save({'username': 'owner', 'password': password_hash('testing-password')})
    iid = photo(app)
    expected = app.state.images.read(iid)['hash']
    with TestClient(app) as client:
        client.headers['X-Hikari'] = '1'
        assert client.post(f'/api/images/{iid}/organize', json={'expected_hash': expected}).status_code == 401
        client.post('/api/login', json={'username': 'owner', 'password': 'testing-password'})
        assert client.post(f'/api/images/{iid}/organize', json={'expected_hash': expected}).status_code == 200
        assert client.post(f'/api/images/{iid}/organize', json={'expected_hash': expected}).status_code == 409


def test_organization_runs_on_existing_serial_agent_after_idle_and_yields_to_chat(app):
    photo(app, notes='这是我去香港旅行拍的照片')
    agent, db, calls = app.state.agent, app.state.db, []
    app.state.cfg.values.update(api_key='synthetic-key', memory_idle_seconds=0)
    agent.model = model_new(calls)
    db.execute("INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated) VALUES('q','c','question','queued','request',0,0)")
    assert agent.review_image_memory() is False and not calls
    db.execute("UPDATE tasks SET status='completed'")
    assert agent.review_image_memory() and calls == [1]
    assert agent.image_organizing is False


def test_new_event_cannot_bypass_an_existing_exclusion(app):
    mid = memory(app)
    iid = photo(app, notes='这是我的香港旅行照片')
    link(app, iid, mid, 'exclude', '朋友发来的')
    calls = []
    assert run_review(app, model_new(calls))
    assert len(app.state.memory.notes.scan()) == 1
    assert not app.state.images.read(iid)['record']['events']
    assert not run_review(app, model_new(calls)) and calls == [1]


def test_changed_explicit_photo_statement_refreshes_auto_evidence(app):
    iid = photo(app, notes='这是我的香港旅行照片')
    assert run_review(app, model_new([]))
    mid = app.state.memory.notes.scan()[0]['meta']['id']
    item = app.state.images.read(iid)
    app.state.images.edit(iid, item['hash'], item['record']['title'], '重新核对过，这是我的同一次香港旅行照片。')
    assert app.state.knowledge.image_read(iid)['event_links'][0]['state'] == 'changed'
    def confirm(messages, tools, timeout):
        c = json.loads(messages[-1]['content'])['images'][0]
        return {'content': json.dumps(dict(entries=[], decisions=[dict(image_id=iid, decision='confirm', event_id=mid,
            reason='用户再次明确了归属', sources=[dict(type='image', image_id=iid, field='user_notes', excerpt=c['image']['user_notes'])])]))}
    assert run_review(app, confirm)
    assert app.state.knowledge.image_read(iid)['event_links'][0]['state'] == 'confirmed'
    assert not run_review(app, confirm)


def test_exclusion_follows_corrected_event_and_manual_confirmation_can_revise_it(app):
    old = dated_event(app)
    iid = photo(app)
    link(app, iid, old, 'exclude', '这张是朋友发来的')
    new = dated_event(app, '虚构香港旅行时间纠正')
    app.state.memory.notes.relate(new, old, 'corrects', '原时间记录错误')
    assert new in app.state.agent.image_review.prepare()['images'][0]['blocked_events']
    assert app.state.knowledge.search('香港', 'image', event_id=new) == []
    assert run_review(app, lambda *args: pytest.fail('local exclusion'))
    assert not app.state.images.read(iid)['record']['events']
    assert not run_review(app, lambda *args: pytest.fail('must not repeat'))
    link(app, iid, new, reason='重新核对，这张确实属于纠正后的经历')
    record = app.state.images.read(iid)['record']
    assert not record['exclusions']
    assert app.state.knowledge.search('香港', 'image', event_id=new)[0]['group'] == 'confirmed'
