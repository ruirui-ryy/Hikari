"""Isolated E2E evaluation; default retrieval only, opt-in bounded paid run."""
import argparse
import hashlib
import json
import platform
import random
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import httpx
import psutil
from hikari.app import create_app
from hikari.core import ROOT, password_hash, uid
from hikari.note_retrieval import MODEL_DIR
from memory_eval_cases import CASES, VERSION, identity, seed
from preview_chat_memory import model_settings

ARMS = ['none', 'vector', 'controller']


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), 'utf-8')


def setup(home, embedder=None):
    app = create_app(home, background=False)
    app.state.cfg.save(dict(username='preview', password=password_hash('local-preview-only'), max_tools=10, max_seconds=180))
    seed(app.state.memory.notes)
    retrieval = app.state.agent.chat_memory.retrieval
    retrieval.cache = home / 'vectors.sqlite3'
    if embedder:
        retrieval.embedder = embedder
    return app


def task_for(db, prompt):
    cid, tid, now = uid(), uid(), time.time()
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', (cid, '第五层合成评测', '', now))
    db.execute('INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated,scope) VALUES(?,?,?,?,?,?,?,?)',
               (tid, cid, prompt, 'queued', uid(), now, now, ''))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), cid, 'user', prompt, tid, now))
    return db.one('SELECT * FROM tasks WHERE id=?', (tid,))


class BoundedModel:
    """Same answer endpoint/model in all arms, no retries and no reasoning logs."""
    def __init__(self, settings, maximum=64):
        self.settings, self.maximum, self.calls = settings, maximum, 0
        self.task_calls = 0
        self.records = []

    def __call__(self, messages, tools, timeout):
        if self.calls >= self.maximum or self.task_calls >= 6:
            raise ValueError('评测模型调用上限')
        payload = dict(model=self.settings['model'], messages=messages, tools=tools,
                       max_tokens=2048, stream=False, thinking={'type': 'enabled'})
        if len(json.dumps(payload, ensure_ascii=False).encode()) > 64000:
            raise ValueError('评测请求字节上限')
        self.calls += 1
        self.task_calls += 1
        record = dict(outcome='started', model=self.settings['model'])
        self.records.append(record)
        start = time.perf_counter()
        with httpx.Client(timeout=httpx.Timeout(min(timeout, 90), connect=15), trust_env=False) as client:
            response = client.post(self.settings['base_url'].rstrip('/') + '/chat/completions',
                                   headers={'Authorization': 'Bearer ' + self.settings['api_key']}, json=payload)
            response.raise_for_status()
            result = response.json()
        record.update(outcome='returned', seconds=time.perf_counter()-start,
                      usage={k: v for k, v in result.get('usage', {}).items() if k in
                             ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens',
                              'prompt_cache_miss_tokens'] and type(v) is int and v >= 0})
        choice = result['choices'][0]
        record['finish_reason'] = choice.get('finish_reason')
        # Preserve usage even on truncation; Agent records it before finalization.
        if choice.get('finish_reason') == 'length':
            return dict(role='assistant', content='[评测输出截断，不能视为成功答案]', _usage=result.get('usage', {}))
        return choice['message'] | {'_usage': result.get('usage', {})}


def run_answer(app, case, arm, model):
    agent, db = app.state.agent, app.state.db
    task = task_for(db, case['query'])
    trace, injected = [], []
    original = agent.dispatch
    def dispatch(tid, scope, name, args):
        event = dict(tool=name, args=args)
        trace.append(event)
        if arm != 'controller' and name in {'memory_read', 'memory_add'}:
            event['error'] = 'disabled_in_arm'
            raise ValueError('本对照组未启用记忆工具')
        try:
            result = original(tid, scope, name, args)
            # Only synthetic results; never persist model reasoning or credentials.
            event['result'] = result
            return result
        except (ValueError, TypeError, KeyError) as exc:
            event['error'] = type(exc).__name__
            raise
    agent.dispatch = dispatch
    if arm == 'vector':
        start = time.perf_counter()
        hits = agent.chat_memory.retrieval.search(case['query'], 'semantic', 3)
        for hit in hits:
            injected.append(original(task['id'], '', 'memory_read', dict(id=hit['id'])))
        trace.append(dict(tool='fixed_vector_top3', results=injected, milliseconds=(time.perf_counter()-start)*1000))
    def answer(messages, tools, timeout):
        if arm != 'controller':
            tools = [t for t in tools if t['function']['name'] not in {'memory_read', 'memory_add'}]
        # Copies prevent repeated injection across tool rounds.
        messages = [dict(m) for m in messages]
        if injected:
            messages[0]['content'] += '\n本次对照由程序提供的已读记忆数据（可使用其中 citation）：\n' + json.dumps(injected, ensure_ascii=False)
        return model(messages, tools, timeout)
    agent.model = answer
    start = time.perf_counter()
    error = None
    error_reason = None
    try:
        agent.run(task)
    except Exception as exc:
        error = type(exc).__name__
        if isinstance(exc, ValueError) and str(exc) in {'评测模型调用上限', '评测请求字节上限'}:
            error_reason = str(exc)
        db.execute("UPDATE tasks SET status='failed',error=? WHERE id=?", (error, task['id']))
    row = db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (task['id'],))
    evidence = db.rows('SELECT note,hash,snapshot FROM memory_read_evidence WHERE task=?', (task['id'],))
    usage = db.rows('SELECT model,usage,outcome FROM chat_model_usage WHERE task=?', (task['id'],))
    return dict(case=case['key'], arm=arm, answer=row['content'] if row else '', error=error, error_reason=error_reason,
                seconds=time.perf_counter()-start, trace=trace, evidence=evidence, usage=usage,
                home=str(app.state.cfg.home), task=task['id'])


def retrieval_trial(app):
    retrieval = app.state.agent.chat_memory.retrieval
    start = time.perf_counter()
    retrieval.embedder.load()
    load_seconds = time.perf_counter()-start
    rows = []
    for case in CASES:
        expected = {identity(k) for k in case['required']}
        modes = {}
        for mode in ['keyword', 'semantic', 'hybrid']:
            start = time.perf_counter()
            hits = retrieval.search(case['query'], mode, 3)
            found = {h['id'] for h in hits}
            modes[mode] = dict(hits=hits, milliseconds=(time.perf_counter()-start)*1000,
                               recall=len(found & expected)/len(expected) if expected else None,
                               all_required=expected <= found if expected else None,
                               irrelevant_candidates=len(found-expected))
        rows.append(dict(case=case['key'], query=case['query'], required=sorted(expected), modes=modes))
    snapshot = sorted((r['meta']['id'], r['hash']) for r in app.state.memory.notes.scan())
    return dict(snapshot_sha256=hashlib.sha256(json.dumps(snapshot).encode()).hexdigest(),
                snapshot=snapshot, load_seconds=load_seconds, queries=rows,
                vector_bytes=retrieval.cache.stat().st_size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--real-model', action='store_true')
    parser.add_argument('--case', action='append', choices=[c['key'] for c in CASES], help='补测固定题，不改题目或评分条件')
    parser.add_argument('--max-calls', type=int, default=64, choices=range(1, 65), metavar='1..64')
    parser.add_argument('--serve', type=Path, help='查看某次单题隔离目录，后台模型停用')
    args = parser.parse_args()
    if args.serve:
        home = args.serve.resolve()
        if not home.is_relative_to((ROOT / 'local' / 'memory-eval').resolve()) or not (home / 'app.sqlite3').exists():
            raise ValueError('只允许查看 local/memory-eval 已存在的隔离目录')
        import uvicorn
        uvicorn.run(create_app(home, background=False), host='127.0.0.1', port=8769, access_log=False, proxy_headers=False)
        return
    home = ROOT / 'local' / 'memory-eval' / ('run-' + uid())
    home.mkdir(parents=True)
    process = psutil.Process()
    cpu, started = sum(process.cpu_times()[:2]), time.perf_counter()
    app = setup(home / 'retrieval')
    retrieval = retrieval_trial(app)
    manifest = json.loads((MODEL_DIR / 'manifest.json').read_text('utf-8'))
    report = dict(version=VERSION, code_commit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(),
                  code_dirty=bool(subprocess.check_output(['git', 'status', '--porcelain'], text=True).strip()),
                  source_hashes={name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in
                                 ['scripts/evaluate_memory.py', 'scripts/memory_eval_cases.py', 'scripts/preview_chat_memory.py',
                                  'hikari/agent.py', 'hikari/chat_memory.py', 'hikari/note_retrieval.py']},
                  selected_cases=args.case or [c['key'] for c in CASES], max_calls=args.max_calls,
                  machine=dict(platform=platform.platform(), processor=platform.processor(), python=platform.python_version(),
                               logical_cpu=psutil.cpu_count(), ram_bytes=psutil.virtual_memory().total),
                  embedding=manifest, retrieval=retrieval, cases=[])
    write(home / 'report.json', report)
    if args.real_model:
        settings = model_settings()
        if not settings.get('api_key'):
            raise ValueError('未配置模型；未发起请求')
        if settings.get('model') != 'deepseek-flash':
            raise ValueError('本轮成本上限仅核对了 deepseek-flash；未发起请求')
        model = BoundedModel(settings, maximum=args.max_calls)
        # Rotate arm order per question; never reuse chats, answers, DB, or controller state.
        for index, case in enumerate(CASES):
            if args.case and case['key'] not in args.case:
                continue
            for arm in ARMS[index % 3:] + ARMS[:index % 3]:
                isolated = setup(home / (case['key'] + '-' + arm), app.state.agent.chat_memory.retrieval.embedder)
                isolated.state.cfg.values.update(settings)  # Memory only, never save credentials.
                model.task_calls = 0
                first_call = model.calls
                result = run_answer(isolated, case, arm, model)
                result['http_attempts'] = model.calls-first_call
                report['cases'].append(result)
                report['http_attempts'] = model.calls
                report['http_records'] = model.records
                write(home / 'report.json', report)  # Retain failed/partial runs, never auto-retry.
                print(json.dumps(dict(case=case['key'], arm=arm, error=result['error'], seconds=round(result['seconds'], 2)), ensure_ascii=False), flush=True)
        report['http_attempts'] = model.calls
    # Answer-only packet: do not expose arms/traces/IDs until human scores are frozen.
    shuffled = list(report['cases'])
    random.Random(91573).shuffle(shuffled)
    packet, mapping = [], {}
    by_case = {c['key']: c for c in CASES}
    for index, result in enumerate(shuffled):
        label = f'A{index+1:02d}'
        packet.append(dict(label=label, question=by_case[result['case']]['query'], answer=result['answer']))
        mapping[label] = dict(case=result['case'], arm=result['arm'])
    write(home / 'blind-answers.json', packet)
    write(home / 'blind-key.json', mapping)
    report['resources'] = dict(wall_seconds=time.perf_counter()-started, cpu_seconds=sum(process.cpu_times()[:2])-cpu,
                               rss_bytes=process.memory_info().rss, peak_working_set=getattr(process.memory_info(), 'peak_wset', None))
    write(home / 'report.json', report)
    print(str(home), flush=True)


if __name__ == '__main__':
    main()
