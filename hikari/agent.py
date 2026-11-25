from __future__ import annotations

import json
import html
import posixpath
import re
import threading
import time
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

import httpx

from .core import digest, uid
from . import note_review
from .agent_context import SYSTEM, build_messages
from .agent_tools import TOOLS, ChatTools
from .chat_memory import ChatMemory
from .chat_model import call_model
from .idea import Idea
from .research import Research


MEMORY_REVIEW = note_review.PROMPT


class Agent:
    def __init__(self, cfg, db, library, memory, model=None):
        self.cfg, self.db, self.library, self.memory = cfg, db, library, memory
        self.model = model or self.call_model
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.active = None
        self.execution_lock = threading.RLock()
        self.mail = None
        self.images = None
        self.image_active = False
        self.image_review = None
        self.image_organizing = False
        self.next_image_organization = 0
        self.chat_memory = ChatMemory(memory, db)
        self.tools = ChatTools(cfg, db, library, self.chat_memory, self.state, self.finalize)

    def recover(self):
        self.db.execute("UPDATE tasks SET status='interrupted',error='服务重启，任务已中断；可手动重试',updated=? WHERE status NOT IN ('queued','completed','failed','interrupted','cancelled')", (time.time(),))
        if self.removal_pending():
            return
        if self.image_review:
            self.image_review.recover()
        self.db.execute("UPDATE tasks SET memory_status='interrupted',memory_error='服务重启，记忆整理未完成；未自动重放' WHERE memory_status='reviewing'")

    def state(self, tid, status):
        self.db.execute('UPDATE tasks SET status=?,updated=? WHERE id=?', (status, time.time(), tid))

    def removal_pending(self):
        return bool(self.images and hasattr(self.images, 'removal') and self.images.removal.pending())

    def loop(self):
        while not self.stop.is_set():
            if self.removal_pending():
                self.wake.wait(1)
                self.wake.clear()
                continue
            with self.execution_lock, self.db.tx() as c:
                record = c.execute("SELECT * FROM tasks WHERE status='queued' ORDER BY created,id LIMIT 1").fetchone()
                row = dict(record) if record else None
                if row:
                    c.execute("UPDATE tasks SET status='thinking',updated=? WHERE id=?", (time.time(), row['id']))
                    self.active = row['id']
            if not row:
                try:
                    with self.execution_lock:
                        if self.removal_pending():
                            continue
                        if self.mail and self.mail.safe_process_one(self, manual_only=True):
                            continue
                        if self.review_idle():
                            continue
                        if self.mail and self.mail.safe_process_one(self):
                            continue
                        if self.image_review and self.review_image_memory():
                            continue
                        if self.images and self.review_images():
                            continue
                finally:
                    self.active = None
                self.wake.wait(1)
                self.wake.clear()
                continue
            try:
                with self.execution_lock:
                    if self.removal_pending() or not self.db.one('SELECT id FROM tasks WHERE id=?', (row['id'],)):
                        continue
                    self.run(row)
            except InterruptedError:
                self.db.execute("UPDATE tasks SET status='interrupted',error='服务停止，任务已中断',updated=? WHERE id=?", (time.time(), row['id']))
            except Exception as e:
                if isinstance(e, ValueError):
                    message = str(e)[:500]
                elif isinstance(e, TimeoutError):
                    message = '已达到任务时间上限，请缩小问题范围后重试'
                elif isinstance(e, httpx.HTTPStatusError):
                    message = f'模型接口返回 HTTP {e.response.status_code}，请检查密钥、额度和模型配置'
                elif isinstance(e, httpx.HTTPError):
                    message = '模型连接失败或超时，请检查网络与模型地址'
                else:
                    message = f'处理失败（{type(e).__name__}），请重试'
                self.db.execute("UPDATE tasks SET status='failed',error=?,updated=? WHERE id=?", (message, time.time(), row['id']))
            finally:
                self.active = None

    def call_model(self, messages, tools, timeout):
        return call_model(self.cfg, messages, tools, timeout)

    def call_research_model(self, messages, tools, timeout):
        if self.model == self.call_model:
            force = 'submit_result' if len(tools) == 1 else None
            return call_model(self.cfg, messages, tools, timeout, thinking=False, tool_choice=force)
        return self.model(messages, tools, timeout)

    def review_images(self):
        def cancelled():
            return self.stop.is_set() or bool(self.db.one("SELECT id FROM tasks WHERE status='queued' LIMIT 1"))
        latest = self.db.one('SELECT MAX(updated) AS updated FROM tasks')
        if cancelled() or (latest and latest['updated'] and
                           time.time() - latest['updated'] < self.cfg.get('memory_idle_seconds')):
            return False
        self.image_active = True
        try:
            result = self.images.recognize_one(cancelled)
            if result:
                self.next_image_organization = 0
            return result
        except (ValueError, OSError):
            # A hand-edited/conflicted Markdown must not kill the serial worker.
            return False
        finally:
            self.image_active = False

    def review_image_memory(self):
        def cancelled():
            return self.stop.is_set() or bool(self.db.one("SELECT id FROM tasks WHERE status='queued' LIMIT 1"))
        latest = self.db.one('SELECT MAX(updated) AS updated FROM tasks')
        if cancelled() or (latest and latest['updated'] and
                           time.time() - latest['updated'] < self.cfg.get('memory_idle_seconds')):
            return False
        if time.monotonic() < self.next_image_organization:
            return False
        self.next_image_organization = time.monotonic() + 15
        self.image_organizing = True
        try:
            result = self.image_review.run(self.model, self.cfg.get('model'), cancelled, bool(self.cfg.get('api_key')))
            if result:
                self.next_image_organization = 0
            return result
        except (ValueError, OSError):
            return False
        finally:
            self.image_organizing = False

    def run(self, task):
        tid, scope = task['id'], task['scope']
        if task.get('idea_stage'):
            self.publish(task, Idea(self, task).run(), remember=False)
            return
        if task.get('effort'):
            answer = Research(self, task).run()
            self.publish(task, answer, remember=False)
            return
        start = time.monotonic()
        self.state(tid, 'thinking')
        messages = build_messages(self.db, self.cfg, task)
        calls = 0
        tools = TOOLS
        while True:
            if self.stop.is_set():
                raise InterruptedError()
            remaining = self.cfg.get('max_seconds') - (time.monotonic() - start)
            if remaining <= 0:
                raise TimeoutError()
            self.state(tid, 'thinking')
            usage_id = self.chat_memory.start_usage(tid, self.cfg.get('model'))
            response = self.model(messages, tools, remaining)
            self.chat_memory.finish_usage(usage_id, response.get('_usage'))
            if self.stop.is_set():
                raise InterruptedError()
            if time.monotonic() - start > self.cfg.get('max_seconds'):
                raise TimeoutError()
            # Preserve reasoning_content during tool rounds, but never expose or persist it.
            messages.append({k: v for k, v in response.items() if k in ['role', 'content', 'tool_calls', 'reasoning_content']})
            if response.get('tool_calls'):
                for call in response['tool_calls']:
                    calls += 1
                    if calls > self.cfg.get('max_tools'):
                        raise ValueError('达到工具调用上限，已停止。请缩小范围后重试；已完成的记忆修改仍保留。')
                    if time.monotonic() - start > self.cfg.get('max_seconds'):
                        raise TimeoutError()
                    try:
                        args = json.loads(call['function']['arguments'])
                        result = self.dispatch(tid, scope, call['function']['name'], args)
                    except (ValueError, TypeError, KeyError) as e:
                        result = {'error': str(e)[:400]}
                    messages.append({'role': 'tool', 'tool_call_id': call['id'], 'content': json.dumps(result, ensure_ascii=False)})
                continue
            answer = response.get('content') or ''
            if not answer.strip():
                raise ValueError('模型没有返回最终回答，请重试')
            answer = self.finalize(answer, tid)
            self.publish(task, answer, remember=True)
            return

    def publish(self, task, answer, remember):
        with self.db.tx() as c:
            if not task['chat']:
                c.execute("UPDATE tasks SET status='completed',result=?,updated=? WHERE id=?",
                          (answer, time.time(), task['id']))
                return
            c.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)', (uid(), task['chat'], 'assistant', answer, task['id'], time.time()))
            c.execute("UPDATE tasks SET status='completed',memory_status=CASE WHEN memory_status='updated' THEN 'updated' ELSE ? END,updated=? WHERE id=?",
                      ('pending' if remember else '', time.time(), task['id']))

    def review_idle(self):
        """Drain one idle chat batch on the existing serial worker, never a new Agent.

        The user explicitly chose sending related chats and memories to the configured
        DeepSeek endpoint for idle batch extraction (instead of one call per turn).
        """
        if self.stop.is_set() or self.removal_pending():
            return False
        with self.db.tx() as c:
            if c.execute("SELECT id FROM tasks WHERE status='queued' LIMIT 1").fetchone():
                return False
            candidate = c.execute("SELECT chat,MAX(created) AS cutoff FROM tasks GROUP BY chat HAVING MAX(updated)<=? "
                                  "AND SUM(memory_status='pending' AND status='completed')>0 "
                                  "AND SUM(status NOT IN ('completed','failed','interrupted','cancelled'))=0 "
                                  "ORDER BY MIN(created) LIMIT 1",
                                  (time.time() - self.cfg.get('memory_idle_seconds'),)).fetchone()
            if not candidate:
                return False
            tasks = [dict(r) for r in c.execute("SELECT * FROM tasks WHERE chat=? AND status='completed' "
                                               "AND memory_status='pending' ORDER BY created,id LIMIT 20", (candidate['chat'],))]
            for task in tasks:
                c.execute("UPDATE tasks SET memory_status='reviewing',memory_error='' WHERE id=?", (task['id'],))
        self.active = tasks[-1]['id']
        status, error = 'unchanged', ''
        try:
            review_payload, expected = note_review.context(self.memory, tasks, self.db)
            payload = json.dumps(review_payload, ensure_ascii=False)
            # Never silently deduplicate against a truncated memory collection.
            if len(payload) > 100000:
                status, error = 'skipped', '记忆整理上下文过大，未自动更新'
            else:
                started = time.monotonic()
                timeout = min(45, self.cfg.get('max_seconds'))
                self.db.execute('CREATE TABLE IF NOT EXISTS memory_model_usage '
                                '(id TEXT PRIMARY KEY, batch TEXT, model TEXT, calls INTEGER, usage TEXT, outcome TEXT)')
                usage_id = uid()
                self.db.execute('INSERT INTO memory_model_usage VALUES(?,?,?,?,?,?)',
                                (usage_id, tasks[-1]['id'], self.cfg.get('model'), 1, '{}', 'started'))
                response = self.model([{'role': 'system', 'content': MEMORY_REVIEW},
                                       {'role': 'user', 'content': payload}], [], timeout)
                usage = response.get('_usage', {})
                safe_usage = {k: v for k, v in usage.items() if k in
                              ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_hit_tokens',
                               'prompt_cache_miss_tokens'] and type(v) is int and v >= 0} if isinstance(usage, dict) else {}
                self.db.execute('UPDATE memory_model_usage SET usage=?,outcome=? WHERE id=?',
                                (json.dumps(safe_usage), 'returned', usage_id))
                if self.stop.is_set():
                    raise InterruptedError()
                if time.monotonic() - started > timeout:
                    raise TimeoutError()
                if (self.db.one("SELECT id FROM tasks WHERE status='queued' LIMIT 1") or
                        self.db.one('SELECT id FROM tasks WHERE chat=? AND created>? LIMIT 1',
                                    (tasks[0]['chat'], candidate['cutoff']))):
                    # A new turn can correct this batch. Discard the proposal and
                    # let the idle timer and queued answer take priority again.
                    with self.db.tx() as c:
                        for task in tasks:
                            c.execute("UPDATE tasks SET memory_status='pending' WHERE id=?", (task['id'],))
                    return True
                if response.get('tool_calls') or len(response.get('content') or '') > 20000:
                    raise ValueError('记忆整理输出无效')
                proposal = json.loads(response.get('content') or '')
                if note_review.apply(self.memory, proposal, review_payload, expected,
                                     'idle:' + digest(':'.join(t['id'] for t in tasks))):
                    status = 'updated'
        except Exception as exc:
            status = 'interrupted' if isinstance(exc, InterruptedError) else 'failed'
            error = '自动记忆未完成（' + type(exc).__name__ + '），原回答保留；已应用记录可查看，新格式无主动撤销'
        with self.db.tx() as c:
            for task in tasks:
                c.execute('UPDATE tasks SET memory_status=?,memory_error=? WHERE id=?', (status, error, task['id']))
        return True

    def dispatch(self, tid, scope, name, args):
        return self.tools.dispatch(tid, scope, name, args)

    def finalize(self, text, tid):
        text = self.chat_memory.finalize(text, tid)
        evidence = {r['id']: r for r in self.db.rows('SELECT * FROM evidence WHERE task=?', (tid,))}
        ids = re.findall(r'\[\[source:([^\]]+)\]\]', text)
        for eid in ids:
            row = evidence.get(eid)
            if not row or not self.library.current(row['doc'], row['version']):
                # Fail closed: no unsupported final answer published with a broken source.
                raise ValueError('回答引用未通过原件版本核验，资料可能已更新，请重新提问')
        numbers = {}
        def replace(match):
            eid = match.group(1)
            if eid not in numbers:
                numbers[eid] = len(numbers) + 1
            return f'[{numbers[eid]}](/api/sources/{eid})'
        text = re.sub(r'\[\[source:([^\]]+)\]\]', replace, text)
        if numbers:
            text += '\n\n---\n' + '\n'.join(f'- [{n} · {evidence[eid]["path"]} · {evidence[eid]["label"]}](/api/sources/{eid})' for eid, n in numbers.items())
        self.validate_source_links(text, tid, evidence)
        secret = self.cfg.get('api_key')
        if secret:
            text = text.replace(secret, '[密钥已隐藏]')
        return text

    def validate_source_links(self, text, tid, evidence):
        """Check rendered URLs too, including links copied by history.

        Scan conservatively rather than guessing which Markdown constructs will be
        clickable. This also covers reference links, HTML hrefs and encoded paths;
        spelling a URL in a code block does not grant citation permission either.
        The read endpoint stays historical: only new publications require ownership.
        """
        class Links(HTMLParser):
            def __init__(self):
                super().__init__()
                self.urls = []

            def handle_starttag(self, tag, attrs):
                self.urls.extend(value for key, value in attrs if key in {'href', 'src'} and value)

        links = Links()
        links.feed(text)
        normalized = html.unescape(unquote(html.unescape(text)))
        normalized = re.sub(r'\\([\\`*{}\[\]()#+.!_>~/-])', r'\1', normalized).replace('\\', '/')
        candidates = re.findall(r'''(?:https?://|//|/|api/)[^\s<>"'()\[\]`]+''', normalized)
        # Browsers strip tabs/newlines inside hrefs; urlsplit does the same. Feed
        # complete decoded attributes too so these cannot split the scanned path.
        candidates.extend(unquote(value).replace('\\', '/') for value in links.urls)
        for candidate in candidates:
            try:
                path = posixpath.normpath('/' + urlsplit(candidate).path.lstrip('/'))
            except ValueError:
                raise ValueError('回答依据链接格式无效，请使用本轮读取返回的引用') from None
            if path.startswith('/api/images/'):
                raise ValueError('图片链接请使用本轮读取返回的引用')
            if not path.startswith('/api/sources/'):
                continue
            eid = path[len('/api/sources/'):]
            if eid.endswith('/image'):
                eid = eid[:-6]
                if not self.db.one('SELECT id FROM image_read_evidence WHERE id=? AND task=?', (eid, tid)):
                    raise ValueError('图片链接需要本轮读取')
                continue
            row = evidence.get(eid)
            if row:
                if not self.library.current(row['doc'], row['version']):
                    raise ValueError('回答引用未通过原件版本核验，资料可能已更新，请重新提问')
            elif (not self.db.one('SELECT id FROM memory_read_evidence WHERE id=? AND task=?', (eid, tid))
                  and not self.db.one('SELECT id FROM image_read_evidence WHERE id=? AND task=?', (eid, tid))):
                raise ValueError('回答依据链接未通过本轮读取核验；历史回答链接不能作为本轮依据，请重新读取')
