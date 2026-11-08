"""Join frozen human answer scores to traces; no judge-model calls."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hikari.core import ROOT
from memory_eval_cases import CASES, identity


def summarize(report, packet, key, scores):
    labels = {p['label'] for p in packet}
    if set(key) != labels or set(scores) != labels:
        raise ValueError('所有匿名答卷必须先逐一评分，不接受缺项或额外标签')
    for score in scores.values():
        if type(score.get('passed')) is not bool or not score.get('reason', '').strip():
            raise ValueError('每项必须有布尔分数和语义判分理由')
    cases = {c['key']: c for c in CASES}
    mapping = {(v['case'], v['arm']): label for label, v in key.items()}
    result = []
    for row in report['cases']:
        label = mapping[(row['case'], row['arm'])]
        score = scores[label]
        expected = {identity(k) for k in cases[row['case']]['required']}
        read = {r['note'] for r in row['evidence']}
        candidates = set()
        searched = False
        for event in row['trace']:
            if event['tool'] == 'memory_read' and 'query' in event.get('args', {}):
                searched = True
                response = event.get('result', [])
                if isinstance(response, list):
                    candidates.update(h['id'] for h in response)
        # Diagnostic lead only. Semantic mistakes require reading the actual answers.
        if row['error']:
            attribution = 'execution_error'
        elif score['passed']:
            attribution = 'answer_pass'
        elif row['arm'] == 'none':
            attribution = 'no_memory_access'
        elif expected and expected <= read:
            attribution = 'read_all_required_but_answer_failed'
        elif row['arm'] == 'vector':
            attribution = 'fixed_top3_missing_required'
        elif not searched and not read:
            attribution = 'controller_did_not_lookup'
        elif expected <= (candidates | read):
            attribution = 'candidate_selection_or_relation_followup'
        else:
            attribution = 'self_query_missing_evidence_or_relation_followup'
        result.append(dict(label=label, case=row['case'], arm=row['arm'], **score,
                           attribution=attribution, required_read=len(read & expected), required_total=len(expected),
                           irrelevant_read=len(read-expected), seconds=row['seconds'],
                           calls=row.get('http_attempts', sum(r['outcome'] == 'returned' for r in row['usage'])), memory_searches=sum(e['tool'] == 'memory_read' and 'query' in e.get('args', {}) for e in row['trace']),
                           actual_read_ids=sorted(read), home=row['home']))
    totals = {}
    for record in report.get('http_records', []):
        for name, value in record.get('usage', {}).items():
            totals[name] = totals.get(name, 0) + value
    required_cost_fields = {'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens', 'completion_tokens'}
    known_cost = sum((r['usage']['prompt_cache_hit_tokens']*.003 + r['usage']['prompt_cache_miss_tokens']*.15 +
                      r['usage']['completion_tokens']*.6)/1e6 for r in report.get('http_records', [])
                     if required_cost_fields <= r.get('usage', {}).keys())
    return dict(cases=result, arms={arm: dict(passed=sum(r['passed'] for r in result if r['arm'] == arm),
                total=sum(r['arm'] == arm for r in result), calls=sum(r['calls'] for r in result if r['arm'] == arm),
                seconds=sum(r['seconds'] for r in result if r['arm'] == arm)) for arm in ['none', 'vector', 'controller']},
                usage=totals, http_attempts=report.get('http_attempts', 0),
                unknown_usage_calls=sum(not r.get('usage') for r in report.get('http_records', [])),
                missing_cost_fields_calls=sum(not required_cost_fields <= r.get('usage', {}).keys() for r in report.get('http_records', [])),
                truncations=sum(r.get('finish_reason') == 'length' for r in report.get('http_records', [])),
                known_usage_estimated_usd=known_cost)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    parser.add_argument('--supplement', type=Path, help='整题采用预先声明的补测，保留首轮分数和全部费用')
    args = parser.parse_args()
    home = args.run.resolve()
    if not home.is_relative_to((ROOT / 'local' / 'memory-eval').resolve()):
        raise ValueError('只接受隔离评测目录')
    def read(name):
        return json.loads((home / name).read_text('utf-8'))
    summary = summarize(read('report.json'), read('blind-answers.json'), read('blind-key.json'), read('scores.json'))
    summary['scores_sha256'] = hashlib.sha256((home / 'scores.json').read_bytes()).hexdigest()
    summary['answers_sha256'] = hashlib.sha256((home / 'blind-answers.json').read_bytes()).hexdigest()
    (home / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), 'utf-8')
    if args.supplement:
        extra = args.supplement.resolve()
        if not extra.is_relative_to((ROOT / 'local' / 'memory-eval').resolve()):
            raise ValueError('补测须位于隔离目录')
        other = json.loads((extra / 'report.json').read_text('utf-8'))
        original = read('report.json')
        if other['version'] != original['version'] or other['retrieval']['snapshot_sha256'] != original['retrieval']['snapshot_sha256']:
            raise ValueError('题集版本或快照不同，不能合并')
        extra_summary = summarize(other, json.loads((extra / 'blind-answers.json').read_text('utf-8')),
                                  json.loads((extra / 'blind-key.json').read_text('utf-8')),
                                  json.loads((extra / 'scores.json').read_text('utf-8')))
        replaced = set(other['selected_cases'])
        if {(r['case'], r['arm']) for r in extra_summary['cases']} != {(c, a) for c in replaced for a in ['none', 'vector', 'controller']}:
            raise ValueError('补测必须包含所选整题的全部组')
        selected = [r | dict(run=str(home)) for r in summary['cases'] if r['case'] not in replaced]
        selected += [r | dict(run=str(extra)) for r in extra_summary['cases']]
        combined = dict(primary_run=str(home), supplement_run=str(extra), replaced_cases=sorted(replaced), cases=selected,
                        primary_summary=summary, supplement_summary=extra_summary,
                        arms={a: dict(passed=sum(r['passed'] for r in selected if r['arm'] == a),
                                      total=sum(r['arm'] == a for r in selected)) for a in ['none', 'vector', 'controller']},
                        total_http_attempts=summary['http_attempts']+extra_summary['http_attempts'],
                        known_usage_estimated_usd=summary['known_usage_estimated_usd']+extra_summary['known_usage_estimated_usd'])
        (home / 'comparison.json').write_text(json.dumps(combined, ensure_ascii=False, indent=2), 'utf-8')
    print(json.dumps({k: v for k, v in summary.items() if k != 'cases'}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
