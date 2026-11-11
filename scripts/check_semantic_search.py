"""Real local embeddings over generated photo records, with no cloud requests."""
import copy
import io
import json
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from PIL import Image
from hikari.app import create_app
from hikari.core import ROOT
from hikari.note_format import create
from hikari.note_retrieval import MODEL, MODEL_REVISION, SEMANTIC_MIN_SCORE


def main():
    root = ROOT / 'local' / 'semantic-validation'
    root.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix='trial-', dir=root))
    app = create_app(folder, background=False)
    descriptions = [
        '维多利亚港的夜景，海面上有渡轮，远处是香港摩天大楼。',
        '一家人在香港旅行期间，在茶餐厅吃菠萝包和奶茶。',
        '公园里一只橘猫在草坪上睡觉。',
        '一碗热气腾腾的牛肉面，桌上放着筷子。',
        '书桌上摆着电脑、键盘和数学课本。',
        '雪山脚下的湖泊倒映着群山，岸边有松树。',
        '中式建筑门楼上挂着戲馬臺牌匾，游客走过台阶。',
        '夜晚的城市街道，商店招牌和车辆灯光明亮。',
    ]
    for i, text in enumerate(descriptions):
        buffer = io.BytesIO()
        Image.new('RGB', (8, 8), (i*20, 40, 80)).save(buffer, format='PNG')
        iid = app.state.images.import_bytes(buffer.getvalue(), f'sample-{i}.png')['id']
        row = app.state.images.read(iid)
        record = copy.deepcopy(row['record'])
        record['vision'] = dict(state='complete', observations=text, ocr='', hypotheses='')
        app.state.images.save(row, record, 'synthetic_fixture')
        app.state.memory.notes.add(create(f'sample-{i}', text, nature='source_statement',
            sources=[dict(type='manual', description='生成的搜索样例')]))
    k = app.state.knowledge
    results = {}
    for query in ['香港旅行', '小猫', '雪山风景', '宇宙飞船']:
        results[query] = {scope: [dict(title=h['title'], score=h['score']) for h in
                                  k.search(query, scope, 'semantic')] for scope in ['image', 'memory']}
    report = dict(model=MODEL, revision=MODEL_REVISION, threshold=SEMANTIC_MIN_SCORE, results=results, cloud_calls=0)
    (folder / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=True))
    expected = {'香港旅行': {'sample-0', 'sample-1'}, '小猫': {'sample-2'}, '雪山风景': {'sample-5'}, '宇宙飞船': set()}
    return 0 if all({h['title'] for h in hits} == expected[q] for q, scopes in results.items() for hits in scopes.values()) else 1


if __name__ == '__main__':
    raise SystemExit(main())
