"""Authenticated image-library routes, sharing the application's origin policy."""
from fastapi import Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field


class ImageEdit(BaseModel):
    expected_hash: str = Field(min_length=64, max_length=64)
    title: str = Field(min_length=1, max_length=200)
    user_notes: str = Field(default='', max_length=16000)


class ImageVersion(BaseModel):
    expected_hash: str = Field(min_length=64, max_length=64)


class ImageRestore(ImageVersion):
    revision: int = Field(ge=0)


class ImageEvent(ImageVersion):
    event_id: str = Field(min_length=36, max_length=36)
    decision: str
    reason: str = Field(min_length=1, max_length=4000)
    expected_event_hash: str | None = Field(default=None, min_length=64, max_length=64)


def mount_images(app, images, agent, auth, knowledge):
    @app.get('/api/knowledge/search', dependencies=[Depends(auth)])
    def knowledge_search(q: str, scope: str = 'all', mode: str = 'keyword', limit: int = 20, event_id: str | None = None):
        return knowledge.search(q, scope, mode, limit, event_id)

    @app.get('/api/events/search', dependencies=[Depends(auth)])
    def events(q: str):
        return knowledge.events(q)

    @app.get('/api/images', dependencies=[Depends(auth)])
    def catalog():
        return images.list()

    @app.get('/api/images/search', dependencies=[Depends(auth)])
    def search(q: str, limit: int = 20):
        return images.search(q, limit)

    @app.post('/api/images/import', dependencies=[Depends(auth)])
    async def upload(file: UploadFile = File(...)):
        try:
            data = bytearray()
            while chunk := await file.read(1024 * 1024):
                data.extend(chunk)
                if len(data) > images.cfg.get('max_upload_mb') * 1024 * 1024:
                    raise HTTPException(413, '图片超过上传大小上限')
            result = images.import_bytes(bytes(data), file.filename or '')
            agent.wake.set()
            return result
        finally:
            await file.close()

    @app.get('/api/images/{mid}', dependencies=[Depends(auth)])
    def read(mid: str):
        return knowledge.image_read(mid)

    @app.post('/api/images/{mid}/event', dependencies=[Depends(auth)])
    def event(mid: str, data: ImageEvent):
        return knowledge.set_event(mid, data.event_id, data.decision, data.reason,
                                   data.expected_hash, data.expected_event_hash)

    @app.get('/api/images/{mid}/preview', dependencies=[Depends(auth)])
    def preview(mid: str):
        return FileResponse(images.preview(mid), media_type='image/jpeg')

    @app.get('/api/images/{mid}/file', dependencies=[Depends(auth)])
    def original(mid: str):
        record = images.read(mid)['record']
        return FileResponse(images.locate(record), filename=record['imports'][0]['name'])

    @app.put('/api/images/{mid}', dependencies=[Depends(auth)])
    def edit(mid: str, data: ImageEdit):
        return images.edit(mid, data.expected_hash, data.title, data.user_notes)

    @app.post('/api/images/{mid}/restore', dependencies=[Depends(auth)])
    def restore(mid: str, data: ImageRestore):
        return images.restore(mid, data.expected_hash, data.revision)

    @app.post('/api/images/{mid}/retry', dependencies=[Depends(auth)])
    def retry(mid: str, data: ImageVersion):
        images.retry(mid, data.expected_hash)
        agent.wake.set()
        return {'ok': True}
