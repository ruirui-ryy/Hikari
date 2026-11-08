"""On-demand chat memory tools. Read snapshots also authorize optimistic writes."""
import copy
import json
import re

from .core import uid
from .note_retrieval import NoteRetrieval


def spec(name, description, properties, required):
    return dict(type='function', function=dict(name=name, description=description, parameters=dict(
        type='object', properties=properties, required=required, additionalProperties=False)))


STR = dict(type='string')
ENTRY = dict(type='object', properties={k: STR for k in
             ['key', 'title', 'body', 'quote', 'type', 'nature', 'valid_from', 'valid_until']} | {
                 'type': dict(type='string', enum=['episodic', 'semantic', 'procedural', 'core']),
                 'nature': dict(type='string', enum=['user_statement', 'user_feedback', 'inference']),
                 'relations': dict(type='array', items=dict(type='object', properties={
                     k: STR for k in ['type', 'target', 'reason']} | {
                         'type': dict(type='string', enum=['derived_from', 'supports', 'corrects', 'supersedes', 'related_to'])},
                         required=['type', 'target', 'reason'], additionalProperties=False))},
             required=['key', 'title', 'body', 'quote', 'type', 'nature', 'relations'], additionalProperties=False)
MEMORY_TOOLS = [
    spec('memory_read', '按需查记忆。搜索必须 query+mode，只返回候选；读正文只传 id，可沿关联补读。',
         dict(query=STR, mode=dict(type='string', enum=['keyword', 'semantic', 'hybrid']), id=STR,
              limit=dict(type='integer', minimum=1, maximum=20)), []),
    spec('memory_add', '仅在用户明确要求记住或纠正时当场写入。quote 为本轮用户连续原话，来源由程序生成。关联旧 UUID 前须 memory_read 正文及其 supports 推测。重试沿用 request_key 和原条目。',
         dict(request_key=STR, entries=dict(type='array', items=ENTRY, minItems=1, maxItems=12)), ['request_key', 'entries'])]

MEMORY_PROMPT = '''长期记忆只通过 memory_read / memory_add 按需使用，没有自动注入。由你决定是否需要读取，以及每次搜索的关键词、语义或混合模式；无关问题可直接回答。
搜索候选不是证据，选 UUID 读正文，按需沿后继、依据、待复核关联补读。语义可能返回无关候选，不能据此认定相关。status 是状态线索，不保证当前正确；不要按记录时间挑胜者。
用户明确要求记住或纠正时立即 memory_add，普通对话由闲置整理处理，不主动重复写。条目 quote 必须是本轮用户连续原话；不能记录凭证。区分事实、用户反馈和推测，不因讲解过就认定掌握。明确用于验收的虚构决定可保存，但正文须标明虚构。
type 只能为 episodic（经历）、semantic（陈述/决定）、procedural（流程）、core（长期目标/偏好）；nature 只能为 user_statement、user_feedback、inference。虚构验收决定使用 semantic/user_statement 并在正文注明虚构，不自造枚举值。
纠正用 corrects（原本错误），后来改变用 supersedes；新建独立记录，不覆盖旧正文。先读取旧记录，若其 supports 指向推测，也逐条读这些推测再写。derived_from 表示推测依据，推测必须单独保存并注明待核实。复核记录只标记依据变化，尚未重新判断结论；新格式无主动撤销。
引用记忆只用正文读取返回的 [[memory:证据ID]]。记忆来源摘录是历史保存，不等于本轮读过原件；引用原件必须另走资料 read 并核验版本。
memory_add 的 ids 只是写入身份，不是证据ID。确认已写入可以不加引用；如需引用新记录，必须再 memory_read 其 UUID 并原样使用返回的 citation，禁止把 UUID、operation 或聊天 message_id 填进引用标记。
history 返回的旧回答及其依据链接只是历史记录，不算本轮已读记忆。转述时明确说明来自历史回答，不复制旧依据链接；需要作为本轮记忆依据时，重新 memory_read 正文并使用这次返回的 citation。
'''


class ChatMemory:
    def __init__(self, memory, db):
        self.memory, self.db = memory, db
        self.retrieval = NoteRetrieval(memory.notes)
        db.execute('CREATE TABLE IF NOT EXISTS memory_read_evidence '
                   '(id TEXT PRIMARY KEY, task TEXT, note TEXT, hash TEXT, snapshot TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS chat_model_usage '
                   '(id TEXT PRIMARY KEY, task TEXT, model TEXT, usage TEXT, outcome TEXT)')

    def start_usage(self, tid, model):
        eid = uid()
        self.db.execute('INSERT INTO chat_model_usage VALUES(?,?,?,?,?)', (eid, tid, model, '{}', 'started'))
        return eid

    def finish_usage(self, eid, usage):
        safe = {k: v for k, v in (usage or {}).items() if k in
                ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens',
                 'prompt_cache_miss_tokens'] and type(v) is int and v >= 0} if isinstance(usage, dict) else {}
        self.db.execute('UPDATE chat_model_usage SET usage=?,outcome=? WHERE id=?', (json.dumps(safe), 'returned', eid))

    def dispatch(self, tid, name, args):
        if name == 'memory_read':
            if 'id' in args:
                if set(args) != {'id'}:
                    raise ValueError('按 UUID 读取只传 id')
                row = self.retrieval.read(args['id'])
                if not row['status']['available']:
                    raise ValueError('记忆异常，暂不可提供给 AI')
                eid = uid()
                self.db.execute('INSERT INTO memory_read_evidence VALUES(?,?,?,?,?)',
                                (eid, tid, row['id'], row['hash'], json.dumps(row, ensure_ascii=False)))
                return row | dict(citation=f'[[memory:{eid}]]')
            if not {'query', 'mode'} <= set(args):
                raise ValueError('搜索须明确 query 和 mode')
            return self.retrieval.search(args['query'], args['mode'], args.get('limit', 5))
        task = self.db.one('SELECT * FROM tasks WHERE id=?', (tid,))
        message = self.db.one("SELECT * FROM messages WHERE task=? AND role='user' ORDER BY created,id LIMIT 1", (tid,))
        if not task or not message:
            raise ValueError('本轮用户消息不存在')
        entries = copy.deepcopy(args['entries'])
        if not isinstance(entries, list) or not 1 <= len(entries) <= 12:
            raise ValueError('entries 须含 1–12 条')
        secret = self.memory.cfg.get('api_key')
        if secret and secret in json.dumps(entries, ensure_ascii=False):
            raise ValueError('记忆内容包含服务密钥，已拒绝写入')
        for entry in entries:
            if not isinstance(entry, dict) or 'sources' in entry:
                raise ValueError('来源由本轮原话生成')
            if entry.get('nature') not in {'user_statement', 'user_feedback', 'inference'}:
                raise ValueError('nature 只能为 user_statement、user_feedback、inference')
            quote = entry.pop('quote', None)
            if not isinstance(quote, str) or not quote.strip() or quote not in message['content']:
                raise ValueError('quote 必须为本轮用户连续原话')
            entry['sources'] = [dict(type='chat', conversation_id=task['chat'], message_id=message['id'], excerpt=quote)]
        expected = {r['note']: r['hash'] for r in self.db.rows(
            'SELECT note,hash FROM memory_read_evidence WHERE task=? ORDER BY rowid', (tid,))}
        # Bind each logical write to its first payload, including read versions.
        request = 'chat:' + tid + ':' + args['request_key']
        if len(request) > 200 or not args['request_key'].strip():
            raise ValueError('request_key 无效')
        self.db.execute('CREATE TABLE IF NOT EXISTS chat_memory_requests (id TEXT PRIMARY KEY, entries TEXT, expected TEXT)')
        payload = json.dumps(entries, sort_keys=True, ensure_ascii=False)
        previous = self.db.one('SELECT * FROM chat_memory_requests WHERE id=?', (request,))
        if previous:
            if payload != previous['entries']:
                raise ValueError('同一 request_key 内容不能改变')
            expected = json.loads(previous['expected'])
        else:
            self.db.execute('INSERT INTO chat_memory_requests VALUES(?,?,?)', (request, payload, json.dumps(expected)))
        result = self.memory.writing.memory_add(request, entries, expected=expected, actor='agent')
        self.db.execute("UPDATE tasks SET memory_status='updated' WHERE id=?", (tid,))
        return result | dict(notice='写入完成。ids 仅为记忆 UUID，不是引用证据ID；可直接确认已写入。若需引用，先 memory_read UUID 并原样使用其 citation。')

    def finalize(self, text, tid):
        def replace(match):
            eid = match.group(1)
            row = self.db.one('SELECT * FROM memory_read_evidence WHERE id=? AND task=?', (eid, tid))
            if not row:
                raise ValueError('记忆引用未通过本轮读取核验')
            # Historical snapshot remains valid evidence of what was actually read.
            return f'[记忆依据](/api/sources/{eid})'
        return re.sub(r'\[\[memory:([^\]]+)\]\]', replace, text)
