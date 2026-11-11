"""Fictional trip records and generated images shared by isolated previews/checks."""
import copy
import io

from PIL import Image, ImageDraw, ImageFont


def seed(app):
    result = app.state.memory.writing.memory_add('image-trip-fixture-001', [dict(
        key='trip', title='虚构验收：香港旅行', body='虚构经历：2025 年 5 月去香港旅行，拍了维港夜景和餐食照片。',
        type='episodic', nature='user_statement', sources=[dict(type='manual', description='生成的虚构验收样例')], relations=[])])
    mid = result['ids']['trip']
    images = app.state.images
    ids = []
    samples = [('维港夜景', '#244a67', '海港边的夜景，有高楼和船。', 'confirm'),
               ('餐食照片', '#a8794c', '桌上的一碗面和一杯饮料。', 'confirm'),
               ('香港朋友照', '#566d50', '香港街头的建筑和路牌。', 'exclude')]
    for title, color, caption, decision in samples:
        photo = Image.new('RGB', (900, 540), color)
        draw = ImageDraw.Draw(photo)
        font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 56)
        draw.text((55, 130), title, fill='white', font=font)
        draw.text((55, 250), '虚构验收图片', fill='white', font=font)
        stream = io.BytesIO()
        photo.save(stream, format='PNG')
        iid = images.import_bytes(stream.getvalue(), title + '.png')['id']
        item = images.read(iid)
        if item['record']['vision']['state'] == 'pending':
            record = copy.deepcopy(item['record'])
            record['vision'] = dict(state='complete', model='synthetic-fixture', observations=caption, ocr=title, hypotheses='')
            if decision == 'exclude':
                record['user_notes'] = '虚构样例：朋友发来的照片。'
            images.save(item, record, 'synthetic_fixture')
        item = images.read(iid)
        if not any(e['target'] == mid for e in item['record']['events'] + item['record']['exclusions']):
            app.state.knowledge.set_event(iid, mid, decision,
                '虚构样例：属于这次旅行' if decision == 'confirm' else '虚构样例：朋友发来的，不属于这次旅行',
                item['hash'], app.state.memory.notes.read(mid)['hash'])
        ids.append(iid)
    return {'event': mid, 'confirmed': ids[:2], 'excluded': ids[2]}
