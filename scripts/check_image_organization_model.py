"""Two real organization calls with fictional assertions and generated assets."""
import copy
import argparse
import io
import json
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from PIL import Image
from hikari.app import create_app
from hikari.core import ROOT, uid
from preview_chat_memory import model_settings


def photo(app, color, notes):
    buffer = io.BytesIO()
    Image.new('RGB', (100, 60), color).save(buffer, format='PNG')
    iid = app.state.images.import_bytes(buffer.getvalue(), color + '.png')['id']
    item = app.state.images.read(iid)
    record = copy.deepcopy(item['record'])
    record['user_notes'] = notes
    record['vision'] = dict(state='complete', observations='生成的验收图片', ocr='', hypotheses='')
    app.state.images.save(item, record, 'synthetic_fixture')
    return iid


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--retry-latest', action='store_true')
    args = parser.parse_args()
    output = ROOT / 'local' / 'image-organization-model'
    output.mkdir(parents=True, exist_ok=True)
    folder = (max(output.glob('trial-*'), key=lambda p: p.stat().st_mtime) if args.retry_latest
              else Path(tempfile.mkdtemp(prefix='trial-', dir=output)))
    app = create_app(folder, background=False)
    cfg, agent, db = app.state.cfg, app.state.agent, app.state.db
    cfg.values.update(model_settings())
    if not cfg.get('api_key'):
        print('Model key unavailable; no calls made.')
        return 2
    reviewer = agent.image_review
    validation = reviewer.validate
    errors = []
    def validate(proposal, payload):
        try:
            return validation(proposal, payload)
        except ValueError as exc:
            errors.append(str(exc))
            raise
    reviewer.validate = validate
    def model(messages, tools, timeout):
        result = agent.model(messages, tools, timeout)
        (folder / ('model-final-' + uid() + '.json')).write_text(result.get('content') or '', encoding='utf-8')
        return result
    if args.retry_latest:
        for item in app.state.images.scan()[0]:
            if item['record'].get('organization', {}).get('state') == 'failed':
                app.state.images.retry_organization(item['record']['id'], item['hash'])
        first_ok = len(app.state.memory.notes.scan()) == 1
        reviewer.run(model, cfg.get('model'))
        rows = app.state.memory.notes.scan()
        second_ok = len(rows) == 1 and all(r['record']['events'] for r in app.state.images.scan()[0])
    else:
        ids = [photo(app, 'red', '虚构验收：这是我2025年5月1日至5月6日去香港旅行拍的夜景。'),
           photo(app, 'blue', '虚构验收：这是我同一次2025年5月1日至5月6日香港旅行的餐食照。')]
        reviewer.run(model, cfg.get('model'))
        initial = app.state.memory.notes.scan()
        first_ok = len(initial) == 1 and all(app.state.images.read(iid)['record']['events'] for iid in ids)
        new = photo(app, 'green', '虚构验收：这也是我2025年5月1日至5月6日香港旅行拍的酒店照片。')
        reviewer.run(model, cfg.get('model'))
        rows = app.state.memory.notes.scan()
        second_ok = (len(rows) == 1 and first_ok and bool(app.state.images.read(new)['record']['events'])
                 and rows[0]['meta']['id'] == initial[0]['meta']['id'])
    usage = db.rows('SELECT * FROM image_organization_usage')
    totals = {}
    for row in usage:
        for key, value in json.loads(row['usage']).items():
            totals[key] = totals.get(key, 0) + value
    report = dict(created_one_event=bool(first_ok), reused_event=bool(second_ok), model=cfg.get('model'),
                  calls=len(usage), usage=totals, unknown_usage_calls=sum(r['usage'] == '{}' for r in usage),
                  states=[r['outcome'] for r in usage], event_count=len(rows), validation_errors=errors)
    (output / ('report-' + uid() + '.json')).write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2))
    return 0 if first_ok and second_ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
