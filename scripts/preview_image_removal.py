"""Isolated, disposable generated fixtures; no private data or model requests."""
import copy
import io
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from PIL import Image
import uvicorn
from hikari.app import create_app
from hikari.core import ROOT, digest, password_hash
from hikari.note_format import create


folder = ROOT / 'local' / 'image-removal-preview'
folder.mkdir(parents=True, exist_ok=True)
app = create_app(Path(tempfile.mkdtemp(prefix='trial-', dir=folder)), background=False)
app.state.demo = True
app.state.cfg.save(dict(username='preview', password=password_hash('local-preview-only')))
for month, color in [('2025-05', 'red'), ('2025-05', 'blue'), ('2025-06', 'green')]:
    data = io.BytesIO()
    Image.new('RGB', (160, 90), color).save(data, format='PNG')
    iid = app.state.images.import_bytes(data.getvalue(), '虚构示例-' + color + '.png')['id']
    row = app.state.images.read(iid)
    record = copy.deepcopy(row['record'])
    record['capture'] = {'datetime_original': month + '-02T14:30:00'}
    record['vision'] = dict(state='complete', observations='生成的纯色图片', ocr='', hypotheses='')
    record['user_notes'] = '虚构验收：这是香港旅行的照片。'
    app.state.images.save(row, record, 'fixture')
    if color == 'red':
        app.state.memory.notes.add(create('虚构示例：香港旅行', '虚构验收：香港旅行。', type='episodic', nature='user_statement',
            sources=[dict(type='image', image_id=iid, field='user_notes', version=digest(record['user_notes']), excerpt=record['user_notes'])]))
(app.state.cfg.home / 'backups' / 'fictional-backup.zip').write_bytes(b'Disposable preview archive, not a real backup.')

if __name__ == '__main__':
    uvicorn.run(app, host='127.0.0.1', port=8768, access_log=False, proxy_headers=False)
