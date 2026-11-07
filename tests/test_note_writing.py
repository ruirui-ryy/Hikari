"""Fictional inputs; structural reflection is not model quality acceptance."""
import copy

import pytest

from hikari.app import create_app


@pytest.fixture
def writer(tmp_path, monkeypatch):
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    return create_app(tmp_path, background=False).state.memory.writing


def entry(key='event', body='本次请求先画图。', **kw):
    return dict(key=key, title=key, body=body, type='episodic', nature='user_statement',
                sources=[dict(type='chat', conversation_id='fictional-chat', message_id='message-1', excerpt='先画图')], **kw)


def chain(writer):
    a = entry()
    b = entry('conclusion', '推测可能偏好图解，待确认。', relations=[dict(type='derived_from', target='@event', reason='此次请求')])
    b.update(type='semantic', nature='inference')
    return writer.memory_add('chain-001', [a, b])['ids']


def correction(writer, ids):
    expected = {mid: writer.store.read(mid)['hash'] for mid in ids.values()}
    return [entry('correct', '其实当时是替同学请求图解。', relations=[dict(type='corrects', target=ids['event'], reason='原记录误解了请求人')])], expected


def test_retry_duplicate_and_changed_request(writer):
    entries = [entry()]
    first = writer.memory_add('request-001', entries)
    assert writer.memory_add('request-001', entries)['duplicate']
    assert writer.memory_add('request-002', entries)['ids'] == first['ids']
    assert len(writer.store.scan()) == 1
    with pytest.raises(ValueError, match='不能改变'):
        writer.memory_add('request-001', [entry(body='改了')])


def test_corrected_evidence_has_bidirectional_review(writer):
    ids = chain(writer)
    entries, expected = correction(writer, ids)
    result = writer.memory_add('correct-001', entries, expected=expected)
    assert len(writer.store.scan()) == 4
    old = writer.store.read(ids['event'])
    assert any(e['type'] == 'corrected_by' for e in old['meta']['relations'])
    conclusion = writer.store.read(ids['conclusion'])
    assert conclusion['review_hints']
    review = next(e['target'] for e in conclusion['meta']['relations'] if e['type'] == 'related_to')
    assert '不能据此判定推测为真或为假' in writer.store.read(review)['body']
    assert all(r['available'] for r in writer.store.scan())
    assert writer.memory_add('correct-001', entries, expected=expected)['duplicate']
    assert len(writer.store.scan()) == 4


def test_invalid_batch_and_stale_manual_edit_leave_files(writer):
    ids = chain(writer)
    entries, expected = correction(writer, ids)
    row = writer.store.read(ids['conclusion'])
    path = writer.store.root / row['path']
    path.write_text(row['content'] + '\n手工修改', encoding='utf-8')
    before = {r['path']: r['hash'] for r in writer.store.scan()}
    with pytest.raises(ValueError, match='hash'):
        writer.memory_add('correct-001', entries, expected=expected)
    assert before == {r['path']: r['hash'] for r in writer.store.scan()}
    bad = copy.deepcopy(entries)
    bad.append(entry('bad', relations=[dict(type='related_to', target='invalid', reason='bad')]))
    with pytest.raises(ValueError):
        writer.memory_add('invalid-001', bad, expected=expected)
    assert len(writer.store.scan()) == 2


def test_interrupted_write_recovers_without_duplicates(writer):
    def fail(stage, *args):
        if stage == 'replaced':
            raise RuntimeError('simulated crash')
    writer.store._checkpoint = fail
    with pytest.raises(RuntimeError):
        writer.memory_add('request-001', [entry()])
    writer.store._checkpoint = lambda *args: None
    assert writer.memory_add('request-001', [entry()])['duplicate']
    assert len(writer.store.scan()) == 1


def test_inference_requires_separate_evidence(writer):
    a = entry()
    a['nature'] = 'inference'
    with pytest.raises(ValueError, match='依据'):
        writer.memory_add('request-001', [a])
    assert not writer.store.scan()


def test_supersession_preserves_historical_evidence(writer):
    ids = chain(writer)
    entries, expected = correction(writer, ids)
    entries[0]['relations'][0]['type'] = 'supersedes'
    writer.memory_add('changed-001', entries, expected=expected)
    review = next(r for r in writer.store.scan() if r['meta']['title'].startswith('待复核：'))
    assert '旧经历仍可能有效' in review['body']


def test_new_related_event_incrementally_reviews_existing_inference(writer):
    ids = chain(writer)
    entries, expected = correction(writer, ids)
    entries[0]['relations'][0]['type'] = 'related_to'
    writer.memory_add('related-001', entries, expected=expected)
    review = next(r for r in writer.store.scan() if r['meta']['title'].startswith('待复核：'))
    assert '新增了相关经历' in review['body']
    assert len(writer.store.scan()) == 4


def test_same_batch_duplicate_and_deleted_retry(writer):
    result = writer.memory_add('duplicate-batch', [entry(), entry('other')])
    assert len(set(result['ids'].values())) == 1
    assert len(writer.store.scan()) == 1
    row = writer.store.scan()[0]
    (writer.store.root / row['path']).unlink()
    with pytest.raises(ValueError, match='缺失'):
        writer.memory_add('duplicate-batch', [entry(), entry('other')])


def test_noop_request_does_not_recreate_deleted_memory(writer):
    first = writer.memory_add('request-001', [entry()])
    assert writer.memory_add('request-002', [entry()])['duplicate']
    row = writer.store.read(first['ids']['event'])
    (writer.store.root / row['path']).unlink()
    with pytest.raises(ValueError, match='缺失'):
        writer.memory_add('request-002', [entry()])


def test_event_deduplicates_after_adding_inverse_support_edge(writer):
    ids = chain(writer)
    result = writer.memory_add('repeat-event', [entry()])
    assert result['duplicate'] and result['ids']['event'] == ids['event']
    assert len(writer.store.scan()) == 2


def test_identical_events_from_different_messages_remain_independent(writer):
    first, second = entry('first'), entry('second')
    second['sources'][0]['message_id'] = 'message-2'
    result = writer.memory_add('two-occasions', [first, second])
    assert len(set(result['ids'].values())) == 2
    assert len(writer.store.scan()) == 2
    retry = writer.memory_add('repeat-source', [second])
    assert retry['duplicate'] and retry['ids']['second'] == result['ids']['second']


def test_manual_source_does_not_claim_event_identity_across_requests(writer):
    event = entry()
    event['sources'] = [dict(type='manual', description='手工录入，无外部原文')]
    first = writer.memory_add('manual-first', [event])
    second = writer.memory_add('manual-second', [event])
    assert first['ids'] != second['ids']
    assert writer.memory_add('manual-second', [event])['duplicate']


def test_same_message_event_deduplicates_despite_different_quote_span(writer):
    first = entry()
    writer.memory_add('quote-first', [first])
    second = entry()
    second['sources'][0]['excerpt'] = '本次请求先画图'
    assert writer.memory_add('quote-second', [second])['duplicate']


def test_reused_event_can_support_a_new_conclusion_with_snapshot(writer):
    original = writer.memory_add('event-first', [entry()])['ids']['event']
    row = writer.store.read(original)
    conclusion = entry('conclusion', '可能偏好图解。', relations=[
        dict(type='derived_from', target='@event', reason='相同来源的既有事件')])
    conclusion.update(type='semantic', nature='inference')
    result = writer.memory_add('new-conclusion', [entry(), conclusion], expected={original: row['hash']})
    assert result['ids']['event'] == original and len(writer.store.scan()) == 2
    assert all(r['available'] for r in writer.store.scan())


@pytest.mark.parametrize('separate_changes', [False, True])
@pytest.mark.parametrize('interrupt', [False, True])
def test_multiple_changed_bases_have_one_complete_review(writer, separate_changes, interrupt):
    first, second = entry('first'), entry('second')
    second['sources'][0]['message_id'] = 'message-2'
    conclusion = entry('conclusion', '可能偏好图解，待确认。', relations=[
        dict(type='derived_from', target='@first', reason='第一次经历'),
        dict(type='derived_from', target='@second', reason='第二次经历')])
    conclusion.update(type='semantic', nature='inference')
    ids = writer.memory_add('two-bases', [first, second, conclusion])['ids']
    expected = {mid: writer.store.read(mid)['hash'] for mid in ids.values()}
    edges = [dict(type='corrects', target=ids['first'], reason='第一条原来写错'),
             dict(type='supersedes', target=ids['second'], reason='第二条后来改变')]
    changes = [entry('change', '这两条依据发生变化。', relations=edges)]
    if separate_changes:
        changes = [entry('change1', '第一条写错。', relations=edges[:1]),
                   entry('change2', '第二条后来改变。', relations=edges[1:])]
    if interrupt:
        def fail(stage, *args):
            if stage == 'replaced':
                raise RuntimeError('simulated interruption')
        writer.store._checkpoint = fail
        with pytest.raises(RuntimeError):
            writer.memory_add('multi-change', changes, expected=expected)
        writer.store._checkpoint = lambda *args: None
    result = writer.memory_add('multi-change', changes, expected=expected)
    rows = writer.store.scan()
    reviews = [r for r in rows if r['meta']['title'].startswith('待复核：')]
    assert len(reviews) == 1
    review = reviews[0]
    assert ids['first'] in review['body'] and ids['second'] in review['body']
    assert '第一条原来写错' in review['body'] and '第二条后来改变' in review['body']
    assert '尚未重新判断结论' in review['body']
    for mid in {*result['ids'].values(), ids['first'], ids['second']}:
        assert any(e['type'] == 'derived_from' and e['target'] == mid for e in review['meta']['relations'])
    cm = writer.store.read(ids['conclusion'])['meta']
    assert sum(e['type'] == 'related_to' and e['target'] == review['meta']['id'] for e in cm['relations']) == 1
    assert all(r['available'] for r in rows)
    assert writer.memory_add('multi-change', changes, expected=expected)['duplicate']
    assert len(writer.store.scan()) == len(rows)


def test_http_write_requires_login_and_origin_header(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from hikari.core import password_hash
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    app = create_app(tmp_path, background=False)
    app.state.cfg.save(dict(username='owner', password=password_hash('test-password-123')))
    with TestClient(app) as client:
        payload = dict(request_id='request-001', entries=[entry()])
        assert client.post('/api/notes', json=payload).status_code == 403
        client.headers['X-Hikari'] = '1'
        assert client.post('/api/notes', json=payload).status_code == 401
        client.post('/api/login', json=dict(username='owner', password='test-password-123'))
        first = client.post('/api/notes', json=payload)
        assert first.status_code == 200
        assert first.headers['cache-control'] == 'no-store'
        assert client.post('/api/notes', json=payload).json()['duplicate']
        mid = first.json()['ids']['event']
        assert client.get('/api/notes/' + mid).json()['body'] == entry()['body']
