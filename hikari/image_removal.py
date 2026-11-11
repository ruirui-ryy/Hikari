"""Explicit, previewed removal of managed copies and their tracked dependants."""
from __future__ import annotations

import copy
import json
from contextlib import ExitStack, contextmanager

from .core import atomic_write, digest, uid, within
from .library import fingerprint
from .images import markdown_body
from .note_format import render


def signature(value):
    return digest(json.dumps(value, ensure_ascii=False, sort_keys=True))


class ImageRemoval:
    def __init__(self, images, knowledge, agent, db):
        self.images, self.knowledge, self.agent, self.db = images, knowledge, agent, db
        self.notes = knowledge.notes
        self.home = images.cfg.home
        db.execute('CREATE TABLE IF NOT EXISTS image_removal_jobs (id TEXT PRIMARY KEY, plan TEXT, state TEXT)')
        images.removal = self
        self.notes.removal = self

    @contextmanager
    def locked(self):
        # Same order as retrieval and background writes; no model runs during removal.
        with ExitStack() as stack:
            for lock in [self.agent.execution_lock, self.knowledge.memory.lock,
                         self.knowledge.image_index.lock, self.notes.lock, self.images.lock, self.db.lock]:
                stack.enter_context(lock)
            yield

    def blocked(self, kind):
        return {mid for job in self.db.rows("SELECT plan FROM image_removal_jobs WHERE state IN ('pending','conflict')")
                for mid in json.loads(job['plan']).get(kind, [])}

    def pending(self):
        return bool(self.db.one("SELECT id FROM image_removal_jobs WHERE state IN ('pending','conflict') LIMIT 1"))

    def blocked_operations(self):
        return {oid for job in self.db.rows("SELECT plan FROM image_removal_jobs WHERE state IN ('pending','conflict')")
                for oid in json.loads(job['plan']).get('deletions', {}).get('memory_operations', [])}

    def path(self, root, relative):
        base = self.home if root == 'home' else self.images.cache
        # Check every component before resolving, so directory junctions cannot redirect deletion.
        target = base / relative
        for part in [base, *target.parents, target]:
            if part.is_symlink() or part.is_junction():
                raise ValueError('清理路径包含链接，请在主机检查')
        return within(base, relative)

    def file(self, path, after=None, root='home'):
        base = self.home if root == 'home' else self.images.cache
        relative = path.relative_to(base).as_posix()
        safe = self.path(root, relative)
        version = 'stat' if root == 'home' and relative.startswith('backups/') else 'sha256'
        return dict(root=root, path=relative, version=version, before=self.file_version(safe, version), after=after)

    @staticmethod
    def file_version(path, version):
        if version == 'stat':
            stat = path.stat()
            return signature([stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns])
        return fingerprint(path)

    def tables(self):
        names = {r['name'] for r in self.db.rows("SELECT name FROM sqlite_master WHERE type='table'")}
        wanted = ['chats', 'tasks', 'messages', 'image_read_evidence', 'memory_read_evidence',
                  'memory_operations', 'memory_write_requests', 'chat_memory_requests',
                  'image_organization_jobs', 'memory_model_usage', 'chat_model_usage', 'revisions', 'memories', 'evidence']
        return {name: self.db.rows('SELECT * FROM ' + name + ' ORDER BY rowid') for name in wanted if name in names}

    @staticmethod
    def mentions(value, ids):
        text = json.dumps(value, ensure_ascii=False)
        return any(mid in text for mid in ids)

    def build(self, mid, mode):
        if self.pending():
            raise ValueError('已有图片清理尚未完成，请先在主机处理后重启')
        if mode not in {'original', 'forget'}:
            raise ValueError('请选择删除原图或彻底忘记')
        item = self.images.read(mid)
        record = item['record']
        rows, errors = self.images.scan()
        if any(r['record']['id'] != mid and r['record']['sha256'] == record['sha256'] for r in rows):
            raise ValueError('存在同内容的多份图片记录，请先在主机合并资料')
        notes = self.notes.scan()
        if errors or any(not n['meta'] for n in notes):
            raise ValueError('有资料无法读取，请先在主机修复，再预览清理范围')
        tables = self.tables()
        files, note_ids, chats, evidence_ids, legacy_ids = [], set(), set(), set(), set()
        updated_ids, history_ids = set(), set()
        # Remove all identical managed copies, including renamed ones. Never follow source paths.
        expected = self.path('home', 'media/' + record['media'])
        expected_size = expected.stat().st_size if expected.is_file() and fingerprint(expected) == record['sha256'] else None
        for path in self.images.media.rglob('*'):
            if path.is_file():
                safe = self.path('home', path.relative_to(self.home).as_posix())
                if expected_size is not None and safe.stat().st_size != expected_size:
                    continue
                if fingerprint(safe) == record['sha256']:
                    files.append(self.file(path))
        for path in self.images.cache.glob(record['sha256'] + '-*.jpg'):
            files.append(self.file(path, root='cache'))
        affected_images = []
        if mode == 'original':
            updated = copy.deepcopy(record)
            updated['media_deleted'] = True
            # Keep the text, but do not schedule another attempt to read removed pixels.
            if updated['vision']['state'] == 'pending':
                updated['vision'].update(state='failed', error='图库原图已删除')
            self.images.propose(item, updated, 'user_delete_original')
            files.append(self.file(item['path'], self.images.render(updated)))
        else:
            by_id = {n['meta']['id']: n for n in notes}
            chats.update(t['chat'] for t in tables['tasks'] if any(
                e['task'] == t['id'] and e['image'] == mid for e in tables['image_read_evidence']))
            # An event grounded in a user quote carries the quote's conversation, not an image source.
            for edge in record['events']:
                chats.update(s['conversation_id'] for s in edge.get('evidence', []) if s.get('type') == 'chat')
            evidence_ids = {e['id'] for e in tables['image_read_evidence'] if e['image'] == mid}
            while True:
                previous = (set(note_ids), set(chats))
                for n in notes:
                    meta = n['meta']
                    direct = any((s['type'] == 'image' and s.get('image_id') == mid) or
                                 (s['type'] == 'chat' and s.get('conversation_id') in chats)
                                 for s in meta['sources'])
                    dependent = any(e['target'] in note_ids and e['type'] in {
                        'derived_from', 'corrects', 'corrected_by', 'supersedes', 'superseded_by'} for e in meta['relations'])
                    if direct or dependent:
                        note_ids.add(meta['id'])
                for nid in note_ids:
                    chats.update(s['conversation_id'] for s in by_id[nid]['meta']['sources'] if s['type'] == 'chat')
                evidence_ids.update(e['id'] for e in tables['memory_read_evidence'] if e['note'] in note_ids)
                read_tasks = {e['task'] for e in tables['memory_read_evidence'] if e['note'] in note_ids}
                chats.update(t['chat'] for t in tables['tasks'] if t['id'] in read_tasks)
                # Include conversations that copied a source link or explicit image/note identity.
                chats.update(m['chat'] for m in tables['messages'] if self.mentions(m['content'], {mid} | note_ids | evidence_ids))
                if previous == (note_ids, chats):
                    break
            targets = {t['id'] for t in tables['tasks'] if t['chat'] in chats}
            references = {mid} | note_ids | evidence_ids | chats | targets
            for n in notes:
                if n['meta']['id'] in note_ids:
                    files.append(self.file(self.notes._path(n['path'])))
                elif any(e['target'] in note_ids for e in n['meta']['relations']):
                    updated_ids.add(n['meta']['id'])
                    meta = copy.deepcopy(n['meta'])
                    meta['relations'] = [e for e in meta['relations'] if e['target'] not in note_ids]
                    files.append(self.file(self.notes._path(n['path']), render(meta, n['body'])))
            files.append(self.file(item['path']))
            for photo in rows:
                if photo['record']['id'] == mid or not self.mentions(photo['record'], references):
                    continue
                r = copy.deepcopy(photo['record'])
                if markdown_body(photo['markdown']) != markdown_body(self.images.render(r)):
                    raise ValueError('相关照片有自定义 Markdown，请先在主机整理章节后重新预览')
                for field in ['events', 'exclusions']:
                    r[field] = [e for e in r[field] if e['target'] not in note_ids and not self.mentions(e.get('evidence', []), {mid} | chats | targets)]
                r['history'] = []
                r['organization'] = {'state': 'pending'}
                # Full erasure does not retain an undo snapshot containing erased data.
                files.append(self.file(photo['path'], self.images.render(r)))
                affected_images.append(dict(id=r['id'], title=r['title']))
            for path in (self.home / 'generated').rglob('*.md'):
                safe = self.path('home', path.relative_to(self.home).as_posix())
                if self.mentions(safe.read_text('utf-8'), references):
                    files.append(self.file(path))
            for old in tables['memories']:
                path = self.path('home', 'memory/' + old['path'])
                if path.exists() and self.mentions(path.read_text('utf-8'), references):
                    legacy_ids.add(old['id'])
                    files.append(self.file(path))
            # Existing archives are immutable snapshots: remove the archive as a whole.
            for path in sorted((self.home / 'backups').iterdir()):
                if path.is_file() and path.suffix in {'.zip', '.sqlite3'}:
                    files.append(self.file(path))
            for path in sorted((self.home / 'staging').glob('*.sqlite3')):
                files.append(self.file(path))
        targets = {t['id'] for t in tables['tasks'] if t['chat'] in chats}
        references = {mid} | note_ids | evidence_ids | legacy_ids | chats | targets
        deletions = {}
        if mode == 'forget':
            for table, data in tables.items():
                selected = []
                for row in data:
                    remove = (row.get('chat') in chats or row.get('task') in targets or
                              (table == 'memory_model_usage' and row.get('batch') in targets) or
                              (table == 'chats' and row['id'] in chats) or
                              self.mentions(row, references))
                    if table == 'memory_operations':
                        for part in json.loads(row['plan']):
                            remove |= part.get('id') in note_ids
                            for key in ['before', 'after']:
                                raw = self.notes._unpack(part.get(key))
                                if raw:
                                    remove |= self.mentions(raw.decode('utf-8'), references)
                    if remove:
                        selected.append(row.get('id') or row.get('request'))
                if selected:
                    deletions[table] = selected
            for op in tables['memory_operations']:
                if op['id'] in deletions.get('memory_operations', []):
                    history_ids.update(i.get('id') for i in json.loads(op['plan']))
        plan = dict(mode=mode, images=[mid], notes=sorted(note_ids), files=files, deletions=deletions)
        # Freeze all current facts and journal versions, not just files selected for deletion.
        version = signature(dict(plan=plan, images=[(r['record']['id'], r['hash']) for r in rows],
                                 notes=[(n['path'], n['hash']) for n in notes], tables=tables))
        preview = dict(mode=mode, image=dict(id=mid, title=record['title']), token=version,
                       originals=sum(f['root'] == 'home' and f['path'].startswith('media/') for f in files),
                       memories=[dict(id=n['meta']['id'], title=n['meta']['title']) for n in notes if n['meta']['id'] in note_ids],
                       chats=[dict(id=c['id'], title=c['title']) for c in tables['chats'] if c['id'] in chats],
                       other_images=affected_images,
                       backups=[f['path'].removeprefix('backups/') for f in files if f['path'].startswith('backups/')],
                       generated=[f['path'] for f in files if f['path'].startswith('generated/')])
        preview['legacy_memories'] = [m['path'] for m in tables['memories'] if m['id'] in legacy_ids]
        preview['temporary_backups'] = [f['path'] for f in files if f['path'].startswith('staging/')]
        preview['updated_memories'] = [dict(id=n['meta']['id'], title=n['meta']['title']) for n in notes
                                       if n['meta']['id'] in (updated_ids | history_ids) - note_ids]
        erased_revisions = {r['memory'] for r in tables['revisions'] if r['id'] in deletions.get('revisions', [])}
        preview['history_legacy_memories'] = [m['path'] for m in tables['memories'] if m['id'] in erased_revisions - legacy_ids]
        return plan, preview

    def preview(self, mid, mode):
        with self.locked():
            return self.build(mid, mode)[1]

    def execute(self, mid, mode, token):
        with self.locked():
            plan, preview = self.build(mid, mode)
            if preview['token'] != token:
                raise ValueError('资料或影响范围已变化，请重新预览')
            jid = uid()
            self.db.execute('INSERT INTO image_removal_jobs VALUES(?,?,?)', (jid, json.dumps(plan, ensure_ascii=False), 'pending'))
            self._checkpoint('persisted')
            self.finish(jid)
            return dict(ok=True, mode=mode)

    def _checkpoint(self, stage):
        pass

    def finish(self, jid):
        job = self.db.one('SELECT * FROM image_removal_jobs WHERE id=?', (jid,))
        plan = json.loads(job['plan'])
        if job['state'] != 'pending':
            return
        def check():
            for file in plan['files']:
                path = self.path(file['root'], file['path'])
                actual = self.file_version(path, file.get('version', 'sha256')) if path.exists() else None
                after = digest(file['after']) if file['after'] is not None else None
                if actual not in (file['before'], after):
                    self.db.execute("UPDATE image_removal_jobs SET state='conflict' WHERE id=?", (jid,))
                    raise ValueError('清理期间资料已修改，已保留现场；请在主机检查')
        check()
        for file in plan['files']:
            check()
            path = self.path(file['root'], file['path'])
            if file['after'] is None:
                path.unlink(missing_ok=True)
            elif not path.exists() or fingerprint(path) != digest(file['after']):
                atomic_write(path, file['after'])
            self._checkpoint('file_written')
        if plan['mode'] == 'forget':
            with self.db.tx() as c:
                c.execute('PRAGMA secure_delete=ON')
                for table, ids in plan['deletions'].items():
                    key = 'request' if table == 'memory_write_requests' else 'id'
                    for value in ids:
                        c.execute(f'DELETE FROM {table} WHERE {key}=?', (value,))
                c.execute('DELETE FROM memory_note_index')
            for index in [self.knowledge.memory, self.knowledge.image_index]:
                for suffix in ['', '-wal', '-shm']:
                    index.cache.with_name(index.cache.name + suffix).unlink(missing_ok=True)
        self._checkpoint('database_cleaned')
        # Drop published file contents from the journal once the operation is complete.
        self.db.execute("UPDATE image_removal_jobs SET plan='{}',state='applied' WHERE id=?", (jid,))
        if plan['mode'] == 'forget':
            with self.db.tx() as c:
                c.execute('PRAGMA wal_checkpoint(TRUNCATE)')

    def recover(self):
        with self.locked():
            for job in self.db.rows("SELECT id FROM image_removal_jobs WHERE state IN ('pending','conflict')"):
                self.db.execute("UPDATE image_removal_jobs SET state='pending' WHERE id=?", (job['id'],))
                try:
                    self.finish(job['id'])
                except (ValueError, OSError):
                    self.db.execute("UPDATE image_removal_jobs SET state='conflict' WHERE id=?", (job['id'],))
