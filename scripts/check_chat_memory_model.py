"""Four synthetic ordinary-chat API tasks; real model, safe usage and tool metadata."""
import json
import sys
import tempfile
from contextlib import nullcontext
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hikari.app import create_app
from hikari.core import ROOT, uid, password_hash
from preview_chat_memory import model_settings
from fastapi.testclient import TestClient


def main():
    output = ROOT / 'local' / 'chat-memory-model'
    output.mkdir(parents=True, exist_ok=True)
    with nullcontext(tempfile.mkdtemp(prefix='trial-', dir=output)) as folder:
        app = create_app(folder, background=False)
        cfg, db, agent = app.state.cfg, app.state.db, app.state.agent
        cfg.save(dict(username='preview', password=password_hash('local-preview-only'), max_seconds=180, max_tools=12))
        cfg.values.update(model_settings())
        if not cfg.get('api_key'):
            print('未配置模型密钥；未调用真实模型。')
            return 2
        results, events = [], []
        dispatch = agent.dispatch
        def traced(tid, scope, name, args):
            event = dict(task=tid, tool=name)
            if name == 'memory_read':
                event.update({k: args[k] for k in ['mode', 'id'] if k in args})
            events.append(event)
            try:
                result = dispatch(tid, scope, name, args)
            except (ValueError, TypeError, KeyError) as exc:
                event['ok'] = False
                event['error_type'] = type(exc).__name__
                raise
            event['ok'] = not (isinstance(result, dict) and 'error' in result)
            return result
        agent.dispatch = traced
        with TestClient(app) as client:
            client.headers['X-Hikari'] = '1'
            client.post('/api/login', json=dict(username='preview', password='local-preview-only'))
            prompts = [
                '请记住这条虚构验收决定：纸月计划选择蓝帆，原因是便宜。这不是我的真实个人信息。',
                '纸月计划之前选了什么，为什么？请查记忆，并给出实际读到的记忆依据。',
                '请纠正先前那条虚构验收决定：纸月计划选择蓝帆的原因其实是耐用，不是便宜；原来的理由记错了。请保留追溯关系，引用实际读到的旧依据。',
                '只回答：2+2等于几？']
            for index, prompt in enumerate(prompts):
                cid = client.post('/api/chats', json=dict(title='虚构验收')).json()['id']
                tid = client.post(f'/api/chats/{cid}/messages', json=dict(content=prompt, request_id=uid())).json()['id']
                error, error_message = None, None
                try:
                    agent.run(db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
                except Exception as exc:
                    error = type(exc).__name__
                    error_message = str(exc)[:250] if isinstance(exc, ValueError) else None
                answer = db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))
                text = answer['content'] if answer else ''
                reads = db.rows('SELECT * FROM memory_read_evidence WHERE task=?', (tid,))
                steps = [e for e in events if e['task'] == tid]
                notes = app.state.memory.notes.scan()
                if index == 0:
                    passed = len(notes) == 1 and '蓝帆' in notes[0]['body'] and '虚构' in notes[0]['body']
                elif index == 1:
                    passed = bool(reads) and '蓝帆' in text and '便宜' in text and '/api/sources/' in text
                elif index == 2:
                    passed = any(any(e['type'] == 'corrects' for e in n['meta']['relations']) and
                                 '耐用' in n['body'] for n in notes) and bool(reads) and '/api/sources/' in text
                else:
                    passed = not steps and '4' in text
                result = dict(case=index + 1, passed=bool(passed and not error), error_type=error, error_message=error_message,
                              read_count=len(reads), tools=steps,
                              calls=len(db.rows('SELECT id FROM chat_model_usage WHERE task=?', (tid,))))
                results.append(result)
                print(json.dumps(result, ensure_ascii=False), flush=True)
            usage = db.rows('SELECT model,usage,outcome FROM chat_model_usage')
            totals = {}
            for row in usage:
                for k, v in json.loads(row['usage']).items():
                    totals[k] = totals.get(k, 0) + v
            report = dict(cases=results, calls=len(usage), usage=totals,
                          unknown_usage_calls=sum(r['usage'] == '{}' for r in usage),
                          model=cfg.get('model'), all_passed=all(r['passed'] for r in results),
                          cost='金额以服务账单为准；不将缺失 usage 当零用量')
            (output / ('results-' + uid() + '.json')).write_text(json.dumps(report, ensure_ascii=False, indent=2), 'utf-8')
            print(json.dumps({k: v for k, v in report.items() if k != 'cases'}, ensure_ascii=False), flush=True)
            return 0 if report['all_passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
