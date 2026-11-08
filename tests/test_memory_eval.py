"""Evaluation validity checks, not model-quality tests."""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from evaluate_memory import BoundedModel, run_answer, setup
from memory_eval_cases import CASES, identity


class Encoder:
    version = 'test-only'
    def load(self):
        pass
    def encode(self, texts, **kwargs):
        return [[1., 0.] for _ in texts]


def test_snapshot_identical_and_time_is_not_record_order(tmp_path):
    a, b = setup(tmp_path / 'a'), setup(tmp_path / 'b')
    rows = lambda app: sorted((r['meta']['id'], r['hash']) for r in app.state.memory.notes.scan())
    assert rows(a) == rows(b)
    notes = a.state.memory.notes
    assert notes.read(identity('march'))['meta']['recorded_at'] > notes.read(identity('april'))['meta']['recorded_at']
    with pytest.raises(ValueError, match='空隔离'):
        from memory_eval_cases import seed
        seed(notes)


@pytest.mark.parametrize('arm', ['none', 'vector', 'controller'])
def test_isolation_no_rubric_leak_and_real_evidence_for_vector(tmp_path, arm):
    app = setup(tmp_path / arm, Encoder())
    seen = []
    def model(messages, tools, timeout):
        seen.append(messages)
        assert app.state.db.one('SELECT COUNT(*) AS n FROM chats')['n'] == 1
        assert app.state.db.one("SELECT COUNT(*) AS n FROM messages WHERE role='assistant'")['n'] == 0
        assert CASES[0]['rubric'] not in messages[0]['content']
        names = [t['function']['name'] for t in tools]
        assert ('memory_read' in names) == (arm == 'controller')
        if arm == 'vector':
            assert '[[memory:' in messages[0]['content']
        elif arm == 'none':
            assert '夜间需要休息' not in messages[0]['content']
        return dict(role='assistant', content='测试答案', _usage=dict(total_tokens=3))
    result = run_answer(app, CASES[0], arm, model)
    assert not result['error'] and len(seen) == 1
    assert len(result['evidence']) == (3 if arm == 'vector' else 0)
    assert all(json.loads(r['snapshot'])['hash'] == r['hash'] for r in result['evidence'])


def test_model_limits_stop_before_network():
    model = BoundedModel(dict(model='test'), maximum=0)
    with pytest.raises(ValueError, match='调用上限'):
        model([], [], 5)
    model.maximum = 1
    with pytest.raises(ValueError, match='字节上限'):
        model([dict(role='user', content='中'*64000)], [], 5)
    assert model.calls == 0


def test_preview_settings_environment_key_stays_in_memory(tmp_path, monkeypatch):
    from preview_chat_memory import model_settings
    monkeypatch.setenv('HIKARI_DATA', str(tmp_path))
    monkeypatch.setenv('DEEPSEEK_API_KEY', 'synthetic-environment-key')
    assert model_settings()['api_key'] == 'synthetic-environment-key'
    assert not list(tmp_path.iterdir())


def test_scoring_requires_frozen_complete_scores_and_separates_read_failure():
    from score_memory_eval import summarize
    row = dict(case='correction', arm='controller', error=None, evidence=[dict(note=identity(k)) for k in ['reason', 'correction']],
               trace=[], seconds=1, usage=[], home='synthetic')
    packet = [dict(label='A01')]
    key = dict(A01=dict(case='correction', arm='controller'))
    with pytest.raises(ValueError, match='逐一评分'):
        summarize(dict(cases=[row]), packet, key, {})
    result = summarize(dict(cases=[row]), packet, key, dict(A01=dict(passed=False, reason='仍采用错误理由')))
    assert result['cases'][0]['attribution'] == 'read_all_required_but_answer_failed'
    assert result['cases'][0]['required_read'] == 2
    assert result['arms']['controller']['passed'] == 0
