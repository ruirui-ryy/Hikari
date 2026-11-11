"""Generated, local-only preview of automatic date/location matching and questions."""
import copy
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.pop('DEEPSEEK_API_KEY', None)
from hikari.app import create_app
from hikari.core import ROOT, password_hash
from check_image_organization_model import photo
import uvicorn

app = create_app(ROOT / 'local' / 'image-organization-preview', background=False)
app.state.demo = True
app.state.cfg.save(dict(username='preview', password=password_hash('local-preview-only')))
mid = app.state.memory.writing.memory_add('org-preview-trip-001', [dict(
    key='trip', title='虚构验收：香港旅行', body='虚构：2025年5月1日至5月6日去香港旅行。',
    type='episodic', nature='user_statement', sources=[dict(type='manual', description='生成验收样例')],
    relations=[], valid_from='2025-05-01', valid_until='2025-05-06')])['ids']['trip']
for index, color in enumerate(['red', 'blue', 'green']):
    iid = photo(app, color, '')
    item = app.state.images.read(iid)
    record = copy.deepcopy(item['record'])
    record['title'] = ['已确认的参照照片', '自动关联的照片', '待补充的照片'][index]
    record['capture'] = dict(datetime_original='2025-05-02T14:30:00')
    if index != 2:
        record['capture'].update(latitude=22.3, longitude=114.17)
    app.state.images.save(item, record, 'synthetic_fixture')
    if index == 0 and not record['events']:
        app.state.knowledge.set_event(iid, mid, 'confirm', '用户确认的虚构参照',
                                      app.state.images.read(iid)['hash'], app.state.memory.notes.read(mid)['hash'])
app.state.agent.image_review.run(lambda *args: (_ for _ in ()).throw(RuntimeError('No cloud calls in preview')), 'none', has_key=False)

if __name__ == '__main__':
    uvicorn.run(app, host='127.0.0.1', port=8768, access_log=False, proxy_headers=False)
