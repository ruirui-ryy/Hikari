"""Model-facing chat actions and their execution boundary."""
import re

from .chat_memory import MEMORY_TOOLS
from .core import atomic_write, uid, within


def tool(name, description, properties, required=()):
    return {'type': 'function', 'function': {'name': name, 'description': description,
            'parameters': {'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False}}}


STR = {'type': 'string'}
INT = {'type': 'integer', 'minimum': 1}
TOOLS = MEMORY_TOOLS + [
    tool('catalog', '列出当前范围内的课程和资料以及索引状态。', {}),
    tool('search', '用关键词检索本地资料。自行生成同义词/术语；可多次换词。结果是定位线索，引用前必须 read。', {'query': STR}, ['query']),
    tool('read', '读取指定资料位置及可选相邻位置。长页面可传 search 返回的 id 作为 chunk_id 从命中片段开始读。', {'doc': STR, 'position': INT, 'chunk_id': INT, 'radius': {'type': 'integer', 'minimum': 0, 'maximum': 1}}, ['doc', 'position']),
    tool('history', '搜索较早聊天，返回原始发言角色。', {'query': STR}, ['query']),
    tool('save_note', '仅当本轮用户明确要求保存完整总结/练习时使用。保存为独立 Markdown 文件。', {'title': STR, 'content': STR}, ['title', 'content'])
]

class ChatTools:
    def __init__(self, cfg, db, library, chat_memory, state, finalize):
        self.cfg = cfg
        self.db = db
        self.library = library
        self.chat_memory = chat_memory
        self.state = state
        self.finalize = finalize

    def dispatch(self, tid, scope, name, args):
        if not isinstance(args, dict):
            raise ValueError('工具参数必须为对象')
        specs = {t['function']['name']: t['function']['parameters'] for t in TOOLS}
        if name not in specs:
            raise ValueError('工具未授权')
        spec = specs[name]
        if any(k not in args for k in spec['required']) or any(k not in spec['properties'] for k in args):
            raise ValueError('工具参数缺失或包含未知字段')
        for key, value in args.items():
            rule = spec['properties'][key]
            if rule['type'] == 'string' and (not isinstance(value, str) or len(value) > 40000):
                raise ValueError('字符串参数类型或长度无效')
            if rule['type'] == 'integer' and (type(value) is not int or value < rule.get('minimum', 0) or value > rule.get('maximum', 100000)):
                raise ValueError('位置参数无效')
            if rule['type'] == 'array' and rule.get('items', {}).get('type') == 'string' and (not isinstance(value, list) or len(value) > 30 or any(not isinstance(v, str) for v in value)):
                raise ValueError('来源列表无效')
        if name == 'catalog':
            return self.library.catalog(scope)[:300]
        if name == 'search':
            self.state(tid, 'searching')
            return self.library.search(args['query'], scope)
        if name == 'read':
            self.state(tid, 'reading')
            return self.library.read(tid, args['doc'], args['position'], scope, args.get('radius', 0), args.get('chunk_id'))
        if name == 'history':
            return self.db.rows('SELECT chat,role,content,created FROM messages WHERE content LIKE ? ORDER BY created DESC LIMIT 12',
                                ('%' + args['query'][:200] + '%',))
        if name in {'memory_read', 'memory_add'}:
            return self.chat_memory.dispatch(tid, name, args)
        if name == 'save_note':
            title = re.sub(r'[^\w\-\u4e00-\u9fff]', '_', args['title'])[:70] or '笔记'
            filename = title + '-' + uid()[:8] + '.md'
            content = self.finalize(args['content'], tid)
            atomic_write(within(self.cfg.home / 'generated', filename), content)
            return {'saved': filename, 'url': '/api/generated/' + filename}
