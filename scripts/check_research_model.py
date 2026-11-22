"""Run the two fixed Lab 2 cases through the real model, then prepare blinded answers."""
import json
import random
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hikari.app import create_app
from hikari.core import ROOT, Config, atomic_write, uid


SOURCE_REVISION = 'e2e5e3c7356065869def5610b21ac1bd4b72d2d4'
DOCUMENTS = ('MEMORY_CHAT.md', 'MEMORY_RETRIEVAL.md')
CASES = {
    'memory': {
        'question': (
            '我要验收 Hikari 普通聊天的长期记忆引用。请交叉阅读 MEMORY_CHAT.md 和 MEMORY_RETRIEVAL.md，'
            '回答为什么搜到候选或看到旧回答的引用，还不能当作当前回答的依据。'
            '给我一份能在隔离库操作的验收清单，同时说明语义阈值、新旧文档状态与原件版本变化的影响。'
        ),
        'criteria': (
            '1. 两份文档的支持性原文都须实际读到，对关键结论就近引用并核对版本。'
            '2. 明确 0.42 的适用范围和过滤顺序，区分混合检索与当前引用资格。'
            '3. 区分候选、按 UUID 读取、同任务快照、旧链接和资料原件变化，并正确解释文档的历史状态。'
            '4. 给出三种可执行的正反验收，每步含操作、预期以及如何核查。'
        ),
    },
    'novel': {
        'question': '如何用 AI（包括各种工具）写一篇优秀的中篇小说',
        'criteria': (
            '1. 给出人类作者控制的完整流程，从构思、结构与场景，到写作、修订和交稿。'
            '2. 每个阶段明确输入、用什么工具做什么、通过或失败的判定，以及失败后怎么改。'
            '3. 用同一个虚构故事贯穿试做，至少包含可检查的场景表和一小段修改前后样例，解释修改依据。'
            '4. 给出可立即复制试用的输入模板、人工质量关卡、工具切换或迭代的条件。'
        ),
    },
}


def save(path, data):
    atomic_write(path, json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def blind_answer(app, tid):
    db, library = app.state.db, app.state.library
    message = db.one("SELECT content FROM messages WHERE task=? AND role='assistant'", (tid,))['content']
    cited = []

    def resolve(match):
        row = db.one('SELECT doc,path,position,label,version FROM evidence WHERE id=? AND task=?', (match[1], tid))
        if row not in cited:
            cited.append(row)
        return f'〔依据 {cited.index(row) + 1}〕'

    body = re.sub(r'\]\(/api/sources/([a-f0-9]+)\)', lambda m: '] ' + resolve(m), message)
    for row in cited:
        row['current'] = library.current(row['doc'], row['version'])
    return {'answer': body, 'cited': cited}


def run_case(app, key, label, effort, case):
    cid, tid, now = uid(), uid(), time.time()
    scope = '资料' if key == 'memory' else '无预置资料'
    db = app.state.db
    db.execute('INSERT INTO chats VALUES(?,?,?,?)', (cid, '实验二验收', scope, now))
    db.execute('INSERT INTO tasks(id,chat,prompt,status,request_id,created,updated,scope,effort,criteria) '
               'VALUES(?,?,?,?,?,?,?,?,?,?)',
               (tid, cid, case['question'], 'thinking', uid(), now, now, scope, effort, case['criteria']))
    db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), cid, 'user', case['question'], tid, now))
    try:
        app.state.agent.run(db.one('SELECT * FROM tasks WHERE id=?', (tid,)))
    except Exception as exc:
        db.execute("UPDATE tasks SET status='failed',updated=? WHERE id=?", (time.time(), tid))
        print(f'{key} {label} failed: {type(exc).__name__}', flush=True)
        return tid, False
    print(f'{key} {label} completed', flush=True)
    return tid, True


def main():
    host = Config()
    if host.get('base_url').rstrip('/') != 'https://api.deepseek.com' or host.get('model') != 'deepseek-flash':
        print('验收需使用固定的官方 DeepSeek deepseek-flash 配置。')
        return 2
    if not host.get('api_key'):
        print('没有配置真实模型凭据。')
        return 2
    trial = ROOT / 'local' / 'research-acceptance' / uid()
    app = create_app(trial, background=False)
    app.state.cfg.values.update(model='deepseek-flash', api_key=host.get('api_key'), max_tools=48, max_seconds=480)
    folder = app.state.library.root / '资料'
    folder.mkdir()
    for name in DOCUMENTS:
        contents = subprocess.check_output(['git', 'show', f'{SOURCE_REVISION}:docs/{name}'], cwd=ROOT)
        (folder / name).write_bytes(contents)
    app.state.library.scan()
    save(trial / 'protocol.json', dict(model='deepseek-flash', revision=SOURCE_REVISION,
                                      sources=app.state.library.catalog(), cases=CASES))
    print(f'Acceptance directory: {trial}', flush=True)
    blind, mapping = {}, {}
    for key in ('novel', 'memory'):
        case = CASES[key]
        efforts = ['direct', 'low', 'high']
        random.SystemRandom().shuffle(efforts)
        blind[key], mapping[key] = {}, {}
        for label, effort in zip('ABC', efforts):
            tid, ok = run_case(app, key, label, effort, case)
            failed = []
            if not ok:
                failed.append(tid)
                tid, ok = run_case(app, key, label, effort, case)
            mapping[key][label] = dict(task_id=tid, effort=effort, completed=ok, prior_failed_task_ids=failed)
            blind[key][label] = blind_answer(app, tid) if ok else {'unavailable': True}
            save(trial / 'blind.json', blind)
            save(trial / 'unblind.json', mapping)
    return 0 if all(run['completed'] for case in mapping.values() for run in case.values()) else 1


if __name__ == '__main__':
    raise SystemExit(main())
