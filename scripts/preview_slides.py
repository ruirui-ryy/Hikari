"""Isolated slide-reader acceptance sample. No model, mail or personal data."""
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ.pop('DEEPSEEK_API_KEY', None)

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
import uvicorn

from hikari.app import create_app
from hikari.core import ROOT, password_hash
from hikari.library import fingerprint


def sample(path):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(12), Inches(6.75)
    for i in range(1, 4):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor(248, 244, 232)
        frame = slide.shapes.add_textbox(Inches(.6), Inches(.4), Inches(11), Inches(1)).text_frame
        frame.text = f'图文阅读样例 / Slide {i}'
        frame.paragraphs[0].font.size = Pt(32)
        frame = slide.shapes.add_textbox(Inches(.6), Inches(2), Inches(5), Inches(3)).text_frame
        frame.text = f'第 {i} 张幻灯片\n文字与图片并排\n保持宽屏版面\n' + ('隐藏页也应保留位置' if i == 2 else '手机可以缩放查看')
        for paragraph in frame.paragraphs:
            paragraph.font.size = Pt(24)
        slide.shapes.add_picture(str(ROOT / 'docs/art/hikari-character-reference.png'),
                                 Inches(6.5), Inches(1.6), width=Inches(4.8))
        slide.shapes.add_textbox(Inches(10), Inches(6), Inches(1), Inches(.4)).text = f'{i} / 3'
        if i == 2:
            slide._element.set('show', '0')
    deck.save(path)


app = create_app(ROOT / 'local' / 'slides-acceptance' / 'data', background=False)
app.state.cfg.save(dict(username='preview', password=password_hash('local-preview-only')))
path = app.state.library.root / '图文阅读样例.pptx'
if not path.exists():
    sample(path)
app.state.library.scan()
doc = app.state.library.catalog()[0]
evidence = app.state.library.read('slide-preview-task', doc['id'], 2)[0]
answer = app.state.agent.finalize('这是合成验收记录，未调用模型。打开隐藏的第 2 张幻灯片：' + evidence['citation'],
                                  'slide-preview-task')
if not app.state.db.one('SELECT id FROM chats WHERE id=?', ('slide-preview',)):
    app.state.db.execute('INSERT INTO chats(id,title,created) VALUES(?,?,?)',
                         ('slide-preview', '幻灯片引用验收（合成）', time.time()))
    app.state.db.execute('INSERT INTO messages(id,chat,role,content,created) VALUES(?,?,?,?,?)',
                         ('slide-preview-message', 'slide-preview', 'assistant',
                          answer, time.time()))
else:
    app.state.db.execute('UPDATE messages SET content=? WHERE id=?', (answer, 'slide-preview-message'))

if __name__ == '__main__':
    print('Isolated preview: http://127.0.0.1:8773 ; preview / local-preview-only', flush=True)
    print('Original sample SHA256: ' + fingerprint(path), flush=True)
    uvicorn.run(app, host='127.0.0.1', port=8773, access_log=False, proxy_headers=False)
