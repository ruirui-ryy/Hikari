import threading
import time

import pytest
from pptx import Presentation
from pypdf import PdfWriter

from test_hikari import service
from hikari.library import fingerprint


def deck(service):
    app, client = service
    path = app.state.library.root / 'slides.PPTX'
    presentation = Presentation()
    for i in range(3):
        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        slide.shapes.add_textbox(0, 0, 1000000, 1000000).text = f'Slide {i + 1}'
    presentation.save(path)
    app.state.library.scan()
    return path, app.state.library.catalog()[0]


def wait(client, url):
    for _ in range(100):
        response = client.post(url)
        if response.status_code != 200 or response.json()['status'] == 'ready':
            return response
        time.sleep(.02)
    pytest.fail('preview did not finish')


def test_preview_cache_versions_privacy_and_original(service, monkeypatch, tmp_path):
    app, client = service
    source, doc = deck(service)
    previews = app.state.slides
    previews.root = tmp_path / 'preview-cache'
    calls = []

    def convert(staged, output):
        assert staged != source and fingerprint(staged) == doc['version']
        calls.append(staged)
        writer = PdfWriter()
        for _ in range(3):
            writer.add_blank_page(width=960, height=540)
        writer.write(output)

    monkeypatch.setattr(previews, 'convert', convert)
    url = f'/api/documents/{doc["id"]}/preview?version={doc["version"]}'
    assert wait(client, url).json()['status'] == 'ready'
    response = client.get(url)
    assert response.status_code == 200
    assert response.headers['content-type'] == 'application/pdf'
    assert response.headers['cache-control'] == 'no-store'
    assert wait(client, url).json()['status'] == 'ready'
    assert len(calls) == 1
    assert fingerprint(source) == doc['version']
    evidence = app.state.library.read('sample-task', doc['id'], 2)[0]
    assert client.get('/api/sources/' + evidence['id']).json()['position'] == 2
    source.write_bytes(source.read_bytes() + b'changed')
    assert client.get(url).status_code == 409
    assert client.post(url).status_code == 409
    assert not client.get('/api/sources/' + evidence['id']).json()['current']
    client.cookies.clear()
    assert client.get(url).status_code == 401
    assert client.post(url).status_code == 401


@pytest.mark.parametrize('failure', ['dependency', 'pages', 'changed'])
def test_failed_previews_do_not_publish_or_modify_original(service, monkeypatch, tmp_path, failure):
    app, client = service
    source, doc = deck(service)
    previews = app.state.slides
    previews.root = tmp_path / 'preview-cache'

    def convert(staged, output):
        if failure == 'dependency':
            raise RuntimeError('幻灯片预览需要 PowerPoint')
        writer = PdfWriter()
        for _ in range(2 if failure == 'pages' else 3):
            writer.add_blank_page(width=960, height=540)
        writer.write(output)
        if failure == 'changed':
            source.write_bytes(source.read_bytes() + b'changed')

    monkeypatch.setattr(previews, 'convert', convert)
    url = f'/api/documents/{doc["id"]}/preview?version={doc["version"]}'
    assert wait(client, url).status_code in (409, 503)
    assert not previews.target(doc['id'], doc['version']).exists()
    assert not list(previews.root.glob('build-*'))
    if failure != 'changed':
        assert fingerprint(source) == doc['version']


def test_preview_serializes_work_and_checks_origin(service, monkeypatch, tmp_path):
    app, client = service
    _, doc = deck(service)
    previews = app.state.slides
    previews.root = tmp_path / 'preview-cache'
    gate = threading.Event()

    def convert(staged, output):
        gate.wait(3)
        raise RuntimeError('幻灯片测试停止')

    monkeypatch.setattr(previews, 'convert', convert)
    url = f'/api/documents/{doc["id"]}/preview?version={doc["version"]}'
    try:
        assert client.post(url).json()['status'] == 'processing'
        assert client.post(url).json()['status'] == 'processing'
        assert client.post(url, headers={'Origin': 'https://other.invalid'}).status_code == 403
        # A second valid document waits rather than starting another Office job.
        source = app.state.library.root / 'other.pptx'
        source.write_bytes((app.state.library.root / 'slides.PPTX').read_bytes())
        app.state.library.scan()
        other = next(d for d in app.state.library.catalog() if d['path'] == 'other.pptx')
        assert client.post(f'/api/documents/{other["id"]}/preview?version={other["version"]}').json()['status'] == 'busy'
    finally:
        gate.set()
        for _ in range(100):
            if previews.active is None:
                break
            time.sleep(.02)
