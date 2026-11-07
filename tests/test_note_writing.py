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
                sources=[dict(type='manual', description='虚构验收，无外部原文')], **kw)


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
    review = next(r for r in writer.store.scan() if r['meta']['title'].startswith('复核：'))
    assert '旧经历仍可能有效' in review['body']


def test_new_related_event_incrementally_reviews_existing_inference(writer):
    ids = chain(writer)
    entries, expected = correction(writer, ids)
    entries[0]['relations'][0]['type'] = 'related_to'
    writer.memory_add('related-001', entries, expected=expected)
    review = next(r for r in writer.store.scan() if r['meta']['title'].startswith('复核：'))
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
