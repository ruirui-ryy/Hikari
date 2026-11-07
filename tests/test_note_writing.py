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
