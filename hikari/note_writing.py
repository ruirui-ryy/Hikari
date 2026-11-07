"""Layer three: one recoverable write path, with bounded structural reflection."""
from __future__ import annotations

import copy
import json
import re
from uuid import NAMESPACE_URL, uuid5

from .core import digest
from .note_format import INVERSE, create, filename, parse, render


class NoteWriting:
    def __init__(self, store):
        self.store = store
        store.db.execute('CREATE TABLE IF NOT EXISTS memory_write_requests '
                         '(request TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, ids TEXT NOT NULL)')
        if not any(r['name'] == 'state' for r in store.db.rows('PRAGMA table_info(memory_write_requests)')):
            store.db.execute("ALTER TABLE memory_write_requests ADD COLUMN state TEXT NOT NULL DEFAULT 'pending'")

    @staticmethod
    def _signature(meta, body):
        # Exact normalized statements only; semantic equivalence is a model decision.
        return json.dumps({k: meta.get(k) for k in ['type', 'nature', 'valid_from', 'valid_until', 'relations']},
                          sort_keys=True, ensure_ascii=False) + re.sub(r'\s+', ' ', body).strip()

    def memory_add(self, request_id, entries, *, expected=None, actor='user'):
        """Entries have local keys; relation targets may be UUIDs or @local-key.

        expected is the caller's read snapshot for every existing relation target.
        A retry keeps its request ID and exact payload. Never overwrite an edited note.
        """
        if not isinstance(request_id, str) or not 8 <= len(request_id) <= 200:
            raise ValueError('request_id 长度须为 8–200')
        if not isinstance(entries, list) or not 1 <= len(entries) <= 12:
            raise ValueError('entries 须含 1–12 条记忆')
        expected = expected or {}
        payload = json.dumps(dict(entries=entries, expected=expected), sort_keys=True, ensure_ascii=False)
        fingerprint = digest(payload)
        store = self.store
        with store.lock:
            request = store.db.one('SELECT * FROM memory_write_requests WHERE request=?', (request_id,))
            if request and request['fingerprint'] != fingerprint:
                raise ValueError('同一 request_id 的内容不能改变')
            store.recover()
            rows = {r['meta']['id']: r for r in store.scan() if r['meta'] and r['available']}
            if request:
                ids = json.loads(request['ids'])
                if all(mid in rows for mid in ids.values()):
                    return dict(ids=ids, duplicate=True, operation=None)
                # Never recreate deleted, renamed-to-conflict or externally invalid records.
                if any(r['meta'] and r['meta']['id'] in ids.values() for r in store.scan()):
                    raise ValueError('原写入记录异常或部分缺失，请人工检查')
                if request['state'] == 'applied' or store.db.one("SELECT id FROM memory_operations WHERE actor=? LIMIT 1", ('write:' + request_id,)):
                    raise ValueError('原写入记录已缺失，请人工检查')
            keys, prepared = {}, []
            allowed = {'key', 'title', 'body', 'type', 'nature', 'sources', 'relations', 'valid_from', 'valid_until'}
            for entry in entries:
                if not isinstance(entry, dict) or set(entry) - allowed:
                    raise ValueError('记忆条目含未知字段')
                key = entry.get('key')
                if not isinstance(key, str) or not key or key in keys:
                    raise ValueError('批次 key 必须非空且唯一')
                body = entry.get('body')
                if not isinstance(body, str) or not body.strip():
                    raise ValueError('body 必须为非空正文')
                if entry.get('nature') == 'inference':
                    body = '推测（待核实）：\n\n' + body
                text = create(entry.get('title'), body, type=entry.get('type', 'semantic'),
                              nature=entry.get('nature', 'user_statement'), sources=entry.get('sources'),
                              **{k: entry[k] for k in ['valid_from', 'valid_until'] if k in entry})
                meta, body = parse(text)
                meta['id'] = str(uuid5(NAMESPACE_URL, 'hikari:memory:' + request_id + ':' + key))
                keys[key] = meta['id']
                prepared.append((entry, meta, body))
            # Resolve local references before constructing the complete bidirectional plan.
            for entry, meta, body in prepared:
                meta['relations'] = copy.deepcopy(entry.get('relations', []))
                if not isinstance(meta['relations'], list):
                    raise ValueError('relations 必须为列表')
                for edge in meta['relations']:
                    if not isinstance(edge, dict) or not isinstance(edge.get('target'), str):
                        raise ValueError('关系必须含文本 target')
                    target = edge.get('target', '')
                    if target.startswith('@'):
                        if target[1:] not in keys:
                            raise ValueError('批次关联 key 不存在')
                        edge['target'] = keys[target[1:]]
                parse(render(meta, body))
                if meta['nature'] == 'inference' and not any(e['type'] == 'derived_from' for e in meta['relations']):
                    raise ValueError('推测必须用 derived_from 指明独立保存的依据')
            # Deduplicate only unrelated standalone entries; related proposals remain explicit.
            standalone = {}
            for entry, meta, body in prepared:
                if not meta['relations'] and not any(e.get('target') == '@' + entry['key']
                                                     for item in entries for e in item.get('relations', [])):
                    signature = self._signature(meta, body)
                    same = next((r for r in rows.values() if
                                 self._signature(r['meta'] | {'relations': []}, r['body']) == signature), None)
                    if same:
                        keys[entry['key']] = same['meta']['id']
                    elif signature in standalone:
                        keys[entry['key']] = standalone[signature]
                    else:
                        standalone[signature] = meta['id']
            changes, hashes, new = {}, {}, {}
            for entry, meta, body in prepared:
                if keys[entry['key']] != meta['id']:
                    continue
                new[meta['id']] = dict(meta=meta, body=body, path=filename(meta), hash=None)
            touched = {}
            for row in list(new.values()):
                mid = row['meta']['id']
                for edge in list(row['meta']['relations']):
                    target = edge['target']
                    other = new.get(target) or touched.get(target)
                    if other is None:
                        if target not in rows or expected.get(target) != rows[target]['hash']:
                            raise ValueError('关联目标不存在、异常或已被修改，请重新读取 hash')
                        other = touched[target] = copy.deepcopy(rows[target])
                    inverse = dict(type=INVERSE[edge['type']], target=mid, reason=edge['reason'])
                    if not any(e['type'] == inverse['type'] and e['target'] == mid for e in other['meta']['relations']):
                        other['meta']['relations'].append(inverse)
            # Reflect only on direct dependents of newly corrected/superseded events.
            for row in list(new.values()):
                for edge in list(row['meta']['relations']):
                    if edge['type'] not in {'corrects', 'supersedes', 'related_to'}:
                        continue
                    if edge['type'] == 'related_to' and (row['meta']['type'] != 'episodic' or
                            rows.get(edge['target'], {}).get('meta', {}).get('type') != 'episodic'):
                        continue
                    base = edge['target']
                    for conclusion in rows.values():
                        cm = conclusion['meta']
                        if cm['nature'] != 'inference' or not any(e['type'] == 'derived_from' and e['target'] == base for e in cm['relations']):
                            continue
                        cid = cm['id']
                        if expected.get(cid) != conclusion['hash']:
                            raise ValueError('需提供关联推测的当前 hash 才能增量复核')
                        changed = {'corrects': '被纠正', 'supersedes': '后来被取代（旧经历仍可能有效）',
                                   'related_to': '新增了相关经历'}[edge['type']]
                        text = create('复核：' + cm['title'],
                                      f'保守复核结果：推测「{cm["title"]}」的一条依据{changed}。'
                                      '本次仅核查依赖变化，不能据此判定推测为真或为假；使用前需重新确认相关依据。',
                                      nature='inference', sources=[dict(type='manual', description='程序基于本次关系变化进行结构复核，无额外模型调用')])
                        rm, rb = parse(text)
                        rid = str(uuid5(NAMESPACE_URL, 'hikari:review:' + row['meta']['id'] + ':' + cid))
                        rm['id'] = rid
                        rm['relations'] = [dict(type='derived_from', target=row['meta']['id'], reason='本次依据变化'),
                                           dict(type='related_to', target=cid, reason='原推测的增量复核结果')]
                        new[rid] = dict(meta=rm, body=rb, path=filename(rm), hash=None)
                        row['meta']['relations'].append(dict(type='supports', target=rid, reason='本次依据变化'))
                        other = touched.setdefault(cid, copy.deepcopy(conclusion))
                        other['meta']['relations'].append(dict(type='related_to', target=rid, reason='原推测的增量复核结果'))
            for row in [*new.values(), *touched.values()]:
                changes[row['path']], hashes[row['path']] = render(row['meta'], row['body']), row['hash']
            # Persist identity intent before NoteStore's recoverable operation.
            if not request:
                store.db.execute('INSERT INTO memory_write_requests(request,fingerprint,ids) VALUES(?,?,?)',
                                 (request_id, fingerprint, json.dumps(keys)))
            operation = store.apply(changes, hashes, actor='write:' + request_id) if changes else None
            store.db.execute("UPDATE memory_write_requests SET state='applied' WHERE request=?", (request_id,))
            return dict(ids=keys, duplicate=not bool(changes), operation=operation)
