"""One real chat-model check; only generated assets and fictional text are used."""
import json
from pathlib import Path
import re
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from hikari.app import create_app
from hikari.core import ROOT, uid
from preview_chat_memory import model_settings
from image_knowledge_samples import seed


def main():
    output = ROOT / 'local' / 'image-knowledge-model'
    output.mkdir(parents=True, exist_ok=True)
    app = create_app(tempfile.mkdtemp(prefix='trial-', dir=output), background=False)
    cfg, db, agent = app.state.cfg, app.state.db, app.state.agent
    # Service credentials stay in process memory, never copied into the test config.
    cfg.values.update(model_settings())
    cfg.values.update(max_tools=12, max_seconds=180)
    if not cfg.get('api_key'):
        print('Model key unavailable; no paid calls made.')
        return 2
    expected = seed(app)
    cid, tid = uid(), uid()
    import time
    at = time.time()
    prompt = '找到我以前去香港旅游的照片，给我可以打开的照片链接。'
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', (cid, '虚构图片验收', '', at))
    db.execute('INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated) VALUES(?,?,?,?,?,?,?)',
               (tid, cid, prompt, 'queued', uid(), at, at))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), cid, 'user', prompt, tid, at))
    events = []
    dispatch = agent.dispatch
    def traced(task, scope, name, args):
        event = dict(tool=name)
        if name == 'memory_read':
            event.update({k: args[k] for k in ['scope', 'mode', 'event_id', 'id'] if k in args})
        events.append(event)
        return dispatch(task, scope, name, args)
    agent.dispatch = traced
    error = None
    try:
        agent.run(db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
    except Exception as exc:
        error = type(exc).__name__
    answer = db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))
    cited = set(re.findall(r'/api/sources/([a-f0-9]{24})', answer['content'] if answer else ''))
    image_sources = {r['id']: r['image'] for r in db.rows('SELECT id,image FROM image_read_evidence WHERE task=?', (tid,))}
    pictures = {image_sources[eid] for eid in cited if eid in image_sources}
    usage = db.rows('SELECT usage FROM chat_model_usage WHERE task=?', (tid,))
    totals = {}
    for row in usage:
        for key, value in json.loads(row['usage']).items():
            totals[key] = totals.get(key, 0) + value
    passed = pictures == set(expected['confirmed']) and error is None
    report = dict(passed=passed, error_type=error, linked_photos_cited=len(pictures),
                  excluded_photo_cited=expected['excluded'] in pictures, tools=events,
                  model=cfg.get('model'), calls=len(usage), usage=totals,
                  unknown_usage_calls=sum(r['usage'] == '{}' for r in usage))
    (output / ('report-' + tid + '.json')).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if passed else 1


if __name__ == '__main__':
    raise SystemExit(main())
