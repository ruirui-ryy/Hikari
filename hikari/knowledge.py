"""One retrieval surface for existing memory notes and independent image records."""
from __future__ import annotations

import copy
import json
from uuid import UUID

from .core import ROOT, digest
from .images import now
from .note_retrieval import NoteRetrieval, status


def image_text(record):
    return '\n'.join([record['user_notes'], json.dumps(record['capture'], ensure_ascii=False),
                      *[s['name'] for s in record['imports']],
                      *[record['vision'].get(k, '') for k in ['observations', 'ocr', 'hypotheses']]])


class ImageIndex:
    """Reuse the memory retrieval algorithms with an independent derived cache."""
    def __init__(self, images):
        self.images, self.cfg = images, images.cfg

    def scan(self):
        rows, _ = self.images.scan()
        return [dict(meta={'id': r['record']['id'], 'title': r['record']['title'],
                           'nature': 'source_statement'}, body=image_text(r['record']),
                     hash=r['hash'], available=True, summary=[], review_hints=[], issues=[])
                for r in rows]


class Knowledge:
    def __init__(self, notes, images, memory=None):
        self.notes, self.images = notes, images
        self.memory = memory or NoteRetrieval(notes)
        self.image_index = NoteRetrieval(ImageIndex(images), embedder=self.memory.embedder)
        self.image_index.cache = ROOT / 'local' / 'image-retrieval' / digest(str(notes.cfg.home)) / 'vectors.sqlite3'

    def event(self, mid):
        row = self.notes.read(mid)
        if not row['available'] or row['meta']['type'] != 'episodic':
            raise ValueError('请选择一条可用的经历记忆')
        return row

    def events(self, query, limit=10):
        if not isinstance(query, str) or not query.strip() or len(query) > 1000 or not 1 <= limit <= 20:
            raise ValueError('请输入经历关键词，最多返回 20 条')
        rows = [r for r in self.notes.scan() if r['available'] and r['meta']['type'] == 'episodic'
                and not r['summary']]
        scores = NoteRetrieval._keyword(query, rows)
        return [dict(id=r['meta']['id'], title=r['meta']['title'], hash=r['hash'],
                     body=r['body'], status=status(r))
                for r in sorted(rows, key=lambda r: (-scores.get(r['meta']['id'], 0), r['meta']['id']))
                if r['meta']['id'] in scores][:limit]

    def set_event(self, image_id, event_id, decision, reason, expected_hash, expected_event_hash=None):
        if decision not in {'confirm', 'exclude'} or not isinstance(reason, str) or not reason.strip() or len(reason) > 4000:
            raise ValueError('请选择关联或排除，并填写原因')
        if not isinstance(event_id, str) or str(UUID(event_id)) != event_id:
            raise ValueError('经历 ID 无效')
        # Lock order matches backup: memory before image records.
        with self.notes.lock, self.images.lock:
            item = self.images.read(image_id)
            if item['hash'] != expected_hash:
                raise ValueError('图片资料已变化，请重新打开')
            record = copy.deepcopy(item['record'])
            event = None
            if decision == 'confirm':
                event = self.event(event_id)
                if event['hash'] != expected_event_hash or event['summary']:
                    raise ValueError('经历已修改，请重新选择')
            elif event_id not in {e['target'] for e in record['events'] + record['exclusions']}:
                event = self.event(event_id)
                if event['hash'] != expected_event_hash:
                    raise ValueError('经历已修改，请重新选择')
            record['events'] = [e for e in record['events'] if e['target'] != event_id]
            record['exclusions'] = [e for e in record['exclusions'] if e['target'] != event_id]
            edge = dict(target=event_id, reason=reason.strip(), at=now(), actor='user')
            if decision == 'confirm':
                edge.update(event_hash=event['hash'], title=event['meta']['title'])
            else:
                edge['title'] = (event['meta']['title'] if event else next(
                    e.get('title', event_id) for e in item['record']['events'] + item['record']['exclusions']
                    if e['target'] == event_id))
            record['events' if decision == 'confirm' else 'exclusions'].append(edge)
            self.images.save(item, record, 'user_event_' + decision)
            return {'id': image_id, 'event_id': event_id, 'decision': decision}

    @staticmethod
    def resolved_edges(record, events):
        edges = []
        for decision, field in [('confirmed', 'events'), ('excluded', 'exclusions')]:
            for edge in record[field]:
                event = events.get(edge['target'])
                state = decision
                if decision == 'confirmed' and (not event or not event['available']
                        or event['meta']['type'] != 'episodic' or event['hash'] != edge['event_hash'] or event['summary']):
                    state = 'changed'
                edges.append(dict(id=edge['target'], title=event['meta']['title'] if event else edge.get('title', edge['target']),
                                  reason=edge['reason'], state=state, at=edge['at']))
        return edges

    def image_read(self, mid):
        with self.notes.lock, self.images.lock:
            item = self.images.read(mid)
            events = {r['meta']['id']: r for r in self.notes.scan() if r['meta']}
            return self.images.summary(item) | dict(record=item['record'], markdown=item['markdown'],
                body=image_text(item['record']), event_links=self.resolved_edges(item['record'], events))

    def event_images(self, mid):
        with self.notes.lock, self.images.lock:
            event = self.event(mid)
            rows, _ = self.images.scan()
            hits = []
            for item in rows:
                edges = [e for e in self.resolved_edges(item['record'], {mid: event}) if e['id'] == mid]
                if edges and edges[0]['state'] != 'excluded':
                    hits.append(self.images.summary(item) | {
                        'group': 'confirmed' if edges[0]['state'] == 'confirmed' else 'possible',
                        'reason': edges[0]['reason'], 'event_links': edges})
            return sorted(hits, key=lambda h: (h['group'] != 'confirmed', h['id']))

    def memory_read(self, mid):
        row = self.memory.read(mid)
        stored = self.notes.read(mid)
        row['linked_images'] = self.event_images(mid) if stored['meta']['type'] == 'episodic' and stored['available'] else []
        return row

    def search(self, query, scope='all', mode='keyword', limit=20, event_id=None):
        if scope not in {'memory', 'image', 'all'} or mode not in {'keyword', 'semantic', 'hybrid'}:
            raise ValueError('请选择记忆、图片或全部，以及检索模式')
        if not isinstance(query, str) or not query.strip() or len(query) > 1000 or not 1 <= limit <= 20:
            raise ValueError('请输入 1–1000 字查询，最多返回 20 条')
        if event_id and scope == 'memory':
            raise ValueError('按经历查照片时请选择图片或全部')
        with self.notes.lock, self.images.lock:
            event = self.event(event_id) if event_id else None
            # Event expansion is based on actual lexical matches, not every semantic neighbour.
            event_candidates = [event] if event else []
            if not event:
                available = [r for r in self.notes.scan() if r['available'] and r['meta']['type'] == 'episodic']
                lexical = NoteRetrieval._keyword(query, available)
                event_candidates = [r for r in available if r['meta']['id'] in lexical]
            selected = {r['meta']['id']: r for r in event_candidates}
            memories = self.memory.search(query, mode, limit) if scope in {'memory', 'all'} else []
            results = [h | {'kind': 'memory', 'group': 'memory'} for h in memories]
            if scope in {'image', 'all'}:
                image_hits = self.image_index.search(query, mode, 20)
                ranks = {h['id']: i for i, h in enumerate(image_hits)}
                rows, _ = self.images.scan()
                for item in rows:
                    r = item['record']
                    edges = [e for e in self.resolved_edges(r, selected) if e['id'] in selected]
                    confirmed = [e for e in edges if e['state'] == 'confirmed']
                    if not confirmed and event_id and any(e['state'] == 'excluded' for e in edges):
                        continue
                    if r['id'] not in ranks and not confirmed and not any(e['state'] == 'changed' for e in edges):
                        continue
                    results.append(self.images.summary(item) | dict(
                        group='confirmed' if confirmed else 'possible', event_links=edges,
                        reason=('属于：' + '、'.join(e['title'] for e in confirmed)) if confirmed else
                               ('经历已修改，请重新确认关联' if any(e['state'] == 'changed' for e in edges) else
                                ('已排除：' + '、'.join(e['title'] for e in edges if e['state'] == 'excluded')
                                 if any(e['state'] == 'excluded' for e in edges) else '图片内容匹配')),
                        score=1 / (61 + ranks.get(r['id'], 20))))
            group_order = {'confirmed': 0, 'memory': 1, 'possible': 2}
            return sorted(results, key=lambda h: (group_order[h['group']], -h['score'], h['id']))[:limit]
