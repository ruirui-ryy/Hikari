"""Image contracts with isolated generated assets; real vision evaluated separately."""
import copy
import io
import json
import zipfile

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from hikari.app import create_app
from hikari.core import Config, digest, password_hash
from hikari.images import ImageLibrary, MODEL, inspect_image


def picture(color='red', format='PNG', exif=None):
    buffer = io.BytesIO()
    image = Image.new('RGB', (80, 40), color)
    image.save(buffer, format=format, **({'exif': exif} if exif else {}))
    return buffer.getvalue()


@pytest.fixture
def images(tmp_path):
    return ImageLibrary(Config(tmp_path))


def vision_transport(callback=None, content=None):
    def respond(request):
        if request.url.path == '/api/tags':
            return httpx.Response(200, json={'models': [{'name': MODEL, 'digest': 'test-model-digest'}]})
        assert request.url.host == '127.0.0.1'
        assert request.url.path == '/api/chat'
        payload = json.loads(request.content)
        assert payload['model'] == MODEL and payload['stream'] is False
        assert 'Authorization' not in request.headers
        assert payload['messages'][0]['images']
        if callback:
            callback()
        return httpx.Response(200, json={'message': {'content': content or json.dumps({
            'observations': '红色矩形', 'ocr': '', 'hypotheses': '可能是测试图'})},
            'prompt_eval_count': 100, 'eval_count': 25})
    return httpx.MockTransport(respond)


def test_copy_dedup_and_markdown_rebuild(images):
    data = picture()
    first = images.import_bytes(data, '香港/夜景.png')
    row = images.read(first['id'])
    assert row['record']['imports'][0]['name'] == '夜景.png'
    assert images.locate(row['record']).read_bytes() == data
    assert images.import_bytes(data, '夜景.png') == {'id': first['id'], 'duplicate': True}
    assert images.import_bytes(data, '朋友发来.png')['duplicate']
    assert len(images.list()['images']) == 1
    row = images.read(first['id'])
    assert len(row['record']['imports']) == 2
    assert len(row['record']['history'][-1]['before']['imports']) == 1
    assert images.search('香港') == []  # Directory name must not invent a location.
    assert images.search('夜景')[0]['id'] == first['id']
    assert ImageLibrary(images.cfg).read(first['id'])['record'] == row['record']
    assert not list((images.cfg.home / 'memory').rglob('*.md'))


def test_capture_preserves_known_precision_and_never_infers_owner():
    exif = Image.Exif()
    exif[36867] = '2024:05:02 21:30:00'
    exif[36881] = '+08:00'
    _, size, capture = inspect_image(picture(format='JPEG', exif=exif))
    assert size == [80, 40]
    assert capture == {'datetime_original': '2024-05-02T21:30:00', 'offset_original': '+08:00'}
    assert inspect_image(picture())[2] == {}


@pytest.mark.parametrize('data', [b'<svg><script>bad</script></svg>', b'not an image', b''])
def test_rejects_disguised_or_corrupt_images(images, data):
    with pytest.raises(ValueError):
        images.import_bytes(data, 'photo.jpg')
    assert not list(images.media.iterdir())


def test_edit_conflict_and_non_destructive_restore(images):
    mid = images.import_bytes(picture(), '测试.png')['id']
    first = images.read(mid)
    images.edit(mid, first['hash'], '香港餐食', '用户说明：香港旅行时拍摄')
    edited = images.read(mid)
    with pytest.raises(ValueError, match='变化'):
        images.edit(mid, first['hash'], '错误覆盖', '')
    images.restore(mid, edited['hash'], 0)
    restored = images.read(mid)
    assert restored['record']['title'] == '测试'
    assert restored['record']['history'][-1]['before']['title'] == '香港餐食'
    assert not images.search('香港')  # Old history must not pollute current search.
    with pytest.raises(ValueError):
        images.restore(mid, edited['hash'], 0)


def test_handwritten_body_is_not_discarded_and_next_image_can_progress(images):
    mid = images.import_bytes(picture(), 'one.png')['id']
    first = images.read(mid)
    first['path'].write_text(first['markdown'].replace('## 画面描述\n\n',
                                                     '## 画面描述\n\n手工修订：红色测试图'), encoding='utf-8')
    handmade = first['path'].read_bytes()
    next_id = images.import_bytes(picture('blue'), 'two.png')['id']
    assert images.recognize_one(transport=vision_transport())
    assert first['path'].read_bytes() == handmade
    assert images.read(next_id)['record']['vision']['state'] == 'complete'
    assert images.search('手工修订')[0]['id'] == mid
    images.edit(mid, images.read(mid)['hash'], 'one', '手写说明仍可编辑')
    assert '手工修订' in images.read(mid)['record']['vision']['observations']


def test_local_vision_provenance_and_no_user_note_overwrite(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    row = images.read(mid)
    images.edit(mid, row['hash'], '用户标题', '朋友发来的，不是我的旅行')
    assert images.recognize_one(transport=vision_transport())
    row = images.read(mid)['record']
    assert row['user_notes'] == '朋友发来的，不是我的旅行'
    assert row['vision']['input_sha256'] == row['sha256']
    assert row['vision']['model_digest'] == 'test-model-digest'
    assert row['vision']['input_tokens'] == 100
    assert images.search('红色')[0]['group'] == 'possible'


def test_cancelled_or_concurrent_edit_discards_model_output(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    before = images.read(mid)
    flag = [False]
    assert not images.recognize_one(lambda: flag[0], vision_transport(lambda: flag.__setitem__(0, True)))
    assert images.read(mid)['hash'] == before['hash']
    def edit():
        images.edit(mid, before['hash'], '我的标题', '手工内容')
    assert not images.recognize_one(transport=vision_transport(edit))
    assert images.read(mid)['record']['vision']['state'] == 'pending'
    assert images.read(mid)['record']['user_notes'] == '手工内容'


def test_missing_or_changed_original_does_not_serve_cached_preview(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    item = images.read(mid)
    preview = images.preview(mid)
    assert preview.is_file()
    path = images.locate(item['record'])
    path.rename(path.with_name('改名.png'))
    assert images.summary(item)['original_available']
    item['path'].rename(item['path'].with_name('手工改名.md'))
    assert images.read(mid)['record']['id'] == mid
    new_path = images.locate(item['record'])
    new_path.unlink()
    assert not images.summary(item)['original_available']
    with pytest.raises(ValueError, match='缺失'):
        images.preview(mid)
    assert images.recognize_one(transport=vision_transport())
    assert images.read(mid)['record']['vision']['state'] == 'failed'
    assert images.search('photo')[0]['original_available'] is False


def test_changed_during_inference_and_bad_model_response(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    def mutate():
        images.locate(images.read(mid)['record']).write_bytes(picture('green'))
    assert images.recognize_one(transport=vision_transport(mutate))
    assert images.read(mid)['record']['vision']['state'] == 'failed'
    with pytest.raises(ValueError, match='变化'):
        images.preview(mid)
    other = images.import_bytes(picture('blue'), 'blue.png')['id']
    assert images.recognize_one(transport=vision_transport(content='private non-json model error'))
    row = images.read(other)
    assert row['record']['vision']['state'] == 'failed'
    assert 'private non-json' not in row['markdown']


def test_duplicate_or_invalid_markdown_isolated(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    item = images.read(mid)
    (images.root / 'broken.md').write_text('bad', encoding='utf-8')
    assert len(images.list()['images']) == 1
    assert images.list()['issues']
    (images.root / 'copy.md').write_text(item['markdown'], encoding='utf-8')
    assert images.list()['images'] == []
    with pytest.raises(ValueError):
        images.read(mid)


def test_image_routes_auth_upload_search_and_backup(tmp_path, monkeypatch):
    monkeypatch.delenv('DEEPSEEK_API_KEY', raising=False)
    app = create_app(tmp_path, background=False)
    app.state.cfg.save({'username': 'owner', 'password': password_hash('testing-password')})
    with TestClient(app) as client:
        client.headers['X-Hikari'] = '1'
        assert client.get('/api/images').status_code == 401
        assert client.post('/api/images/import', files={'file': ('secret.png', picture())}).status_code == 401
        assert client.post('/api/login', json={'username': 'owner', 'password': 'testing-password'}).status_code == 200
        uploaded = client.post('/api/images/import', files={'file': ('香港夜景.png', picture(), 'image/png')})
        assert uploaded.status_code == 200
        mid = uploaded.json()['id']
        row = client.get('/api/images/' + mid).json()
        assert client.get('/api/images/search', params={'q': '香港'}).json()[0]['id'] == mid
        assert client.get(f'/api/images/{mid}/preview').headers['cache-control'] == 'no-store'
        assert client.get(f'/api/images/{mid}/file').content == picture()
        assert client.get('/static/images.js').headers['content-type'].startswith('application/javascript')
        result = client.put('/api/images/' + mid, json={'expected_hash': row['hash'], 'title': '餐食', 'user_notes': '香港旅行照片'})
        assert result.status_code == 200
        backup = client.post('/api/backup').json()
        with zipfile.ZipFile(tmp_path / 'backups' / backup['filename']) as z:
            assert f'images/{mid}.md' in z.namelist()
            assert any(n.startswith('media/') for n in z.namelist())
            assert 'config.json' not in z.namelist()
        client.headers.pop('X-Hikari')
        assert client.post(f'/api/images/{mid}/retry', json={'expected_hash': row['hash']}).status_code == 403
        client.cookies.clear()
        for route in [f'/api/images/{mid}', f'/api/images/{mid}/file', f'/api/images/{mid}/preview']:
            assert client.get(route).status_code == 401


def test_serial_worker_prioritizes_chat(tmp_path):
    app = create_app(tmp_path, background=False)
    agent = app.state.agent
    called = []
    agent.images.recognize_one = lambda cancelled: called.append(True) or True
    app.state.db.execute("INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated) VALUES('t','c','p','queued','request',0,0)")
    assert agent.review_images() is False and not called
    app.state.db.execute("UPDATE tasks SET status='completed'")
    assert agent.review_images() and called == [True]


def test_asset_path_cannot_escape_media(images, tmp_path):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    item = images.read(mid)
    row = copy.deepcopy(item['record'])
    row['media'] = '../outside.png'
    item['path'].write_text(images.render(row), encoding='utf-8')
    with pytest.raises(ValueError, match='目录'):
        images.preview(mid)


def test_unavailable_model_preserves_pending_queue(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    before = images.read(mid)['hash']
    def offline(request):
        raise httpx.ConnectError('local service offline')
    assert not images.recognize_one(transport=httpx.MockTransport(offline))
    assert images.read(mid)['hash'] == before


def test_unknown_structural_hand_edits_are_preserved(images):
    mid = images.import_bytes(picture(), 'photo.png')['id']
    row = images.read(mid)
    row['path'].write_text(row['markdown'].replace('# photo\n', '# photo\n\n手工新增章节前言\n'), encoding='utf-8')
    snapshot = row['path'].read_bytes()
    assert not images.recognize_one(transport=vision_transport())
    with pytest.raises(ValueError, match='手工修改'):
        images.edit(mid, images.read(mid)['hash'], 'photo', '')
    assert row['path'].read_bytes() == snapshot


def test_existing_heading_format_remains_readable_and_processable(images):
    mid = images.import_bytes(picture(), 'existing.png')['id']
    row = images.read(mid)
    legacy = row['markdown']
    for current, old in [
        ('## 拍摄信息', '## 拍摄信息（文件记载，非真实性保证）'),
        ('## 画面描述', '## 模型画面描述（未人工核验）'),
        ('## 图片文字', '## 图片文字（模型识别，可能有误）'),
        ('## 推测', '## 模型推测（待核实）'),
    ]:
        legacy = legacy.replace(current, old)
    row['path'].write_text(legacy, encoding='utf-8')
    before = row['path'].read_bytes()
    assert images.read(mid)['record']['title'] == 'existing'
    assert not images.summary(images.read(mid))['issue']
    assert row['path'].read_bytes() == before
    assert images.recognize_one(transport=vision_transport())
    updated = images.read(mid)
    assert updated['record']['vision']['state'] == 'complete'
    assert '## 画面描述\n' in updated['markdown']
