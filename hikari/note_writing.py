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
        fields = {k: meta.get(k) for k in ['type', 'nature', 'valid_from', 'valid_until', 'relations']}
        if meta['type'] == 'episodic':
            # A manual description does not identify an occurrence. Only a request
            # retry can safely deduplicate it without an explicit source identity.
            if any(s['type'] == 'manual' for s in meta['sources']):
                return None
            # The excerpt is a saved quote, not the identity of the occurrence.
            identities = {json.dumps({k: v for k, v in s.items() if k != 'excerpt'}, sort_keys=True)
                          for s in meta['sources']}
            fields['sources'] = sorted(identities)
        return json.dumps(fields, sort_keys=True, ensure_ascii=False) + re.sub(r'\s+', ' ', body).strip()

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
            if hasattr(store, 'removal') and store.removal.pending():
                raise ValueError('图片清理尚未完成，请先完成清理后再写入记忆')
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
            # Deduplicate entries without outgoing changes; remap batch references
            # to the retained identity so existing evidence can support new conclusions.
            standalone = {}
            for entry, meta, body in prepared:
                if not meta['relations']:
                    signature = self._signature(meta, body)
                    if signature is None:
                        continue
                    same = next((r for r in rows.values() if
                                 self._signature(r['meta'] | {'relations': []}, r['body']) == signature), None)
                    if same:
                        keys[entry['key']] = same['meta']['id']
                    elif signature in standalone:
                        keys[entry['key']] = standalone[signature]
                    else:
                        standalone[signature] = meta['id']
            canonical = {meta['id']: keys[entry['key']] for entry, meta, _ in prepared}
            for _, meta, _ in prepared:
                for edge in meta['relations']:
                    edge['target'] = canonical.get(edge['target'], edge['target'])
                # Two local keys can refer to the same source event. Keep one edge.
                meta['relations'] = list({(e['type'], e['target']): e for e in meta['relations']}.values())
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
            # Aggregate all changed evidence by conclusion before writing one notice.
            affected = {}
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
                        affected.setdefault(cid, {})[(row['meta']['id'], base, edge['type'])] = edge['reason']
            labels = {'corrects': '被纠正', 'supersedes': '后来被取代（旧经历仍可能有效）',
                      'related_to': '新增了相关经历'}
            for cid, evidence in sorted(affected.items()):
                cm = rows[cid]['meta']
                lines = [f'依据 `{base}` {labels[kind]}；变化记录 `{mid}`；关系 `{kind}`；理由：{reason}'
                         for (mid, base, kind), reason in sorted(evidence.items())]
                text = create('待复核：' + cm['title'],
                              f'发现依据变化并标记待复核：推测「{cm["title"]}」。\n\n' +
                              '\n'.join('- ' + line for line in lines) +
                              '\n\n尚未重新判断结论。本次仅核查依赖变化，不能据此判定推测为真或为假；使用前需重新确认相关依据。',
                              nature='inference', sources=[dict(type='manual', description='程序汇总本次依据变化，标记待复核，无额外模型调用')])
                rm, rb = parse(text)
                rid = str(uuid5(NAMESPACE_URL, 'hikari:review:' + json.dumps([request_id, cid])))
                rm['id'] = rid
                dependencies = {}
                for mid, base, kind in evidence:
                    dependencies.setdefault(mid, set()).add('本次变化记录')
                    dependencies.setdefault(base, set()).add('发生变化的原依据')
                rm['relations'] = [dict(type='derived_from', target=mid, reason='；'.join(sorted(reasons)))
                                   for mid, reasons in sorted(dependencies.items())]
                rm['relations'].append(dict(type='related_to', target=cid, reason='原推测的依据变化待复核记录'))
                new[rid] = dict(meta=rm, body=rb, path=filename(rm), hash=None)
                for mid, reasons in dependencies.items():
                    other = new.get(mid) or touched.setdefault(mid, copy.deepcopy(rows[mid]))
                    other['meta']['relations'].append(dict(type='supports', target=rid, reason='；'.join(sorted(reasons))))
                other = touched.setdefault(cid, copy.deepcopy(rows[cid]))
                other['meta']['relations'].append(dict(type='related_to', target=rid, reason='原推测的依据变化待复核记录'))
            for row in [*new.values(), *touched.values()]:
                changes[row['path']], hashes[row['path']] = render(row['meta'], row['body']), row['hash']
            # Persist identity intent before NoteStore's recoverable operation.
            if not request:
                store.db.execute('INSERT INTO memory_write_requests(request,fingerprint,ids) VALUES(?,?,?)',
                                 (request_id, fingerprint, json.dumps(keys)))
            operation = store.apply(changes, hashes, actor='write:' + request_id) if changes else None
            store.db.execute("UPDATE memory_write_requests SET state='applied' WHERE request=?", (request_id,))
            return dict(ids=keys, duplicate=not bool(changes), operation=operation)
