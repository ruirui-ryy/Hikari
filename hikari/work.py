"""Authenticated presentation of saved workspace checkpoints."""
import json
import re

from .core import ROOT, atomic_write, within
from .research import SOURCE_MARKER, workspace_tree


TASK_FIELDS = 'id,prompt,scope,criteria,effort,status,error,created,updated'
STOP_LABELS = {'regressed': '修订后保留此前最佳', 'accepted': '评审通过',
               'time_budget': '达到时间上限', 'output_budget': '达到模型输出上限'}


def read_tree(path, task_id):
    try:
        tree = json.loads(path.read_text('utf-8'))
    except (OSError, ValueError):
        return {}
    return tree if isinstance(tree, dict) and tree.get('task_id') == task_id else {}


def load_tree(home, task_id):
    path = workspace_tree(home, task_id)
    if path.exists():
        return read_tree(path, task_id)
    return read_tree(within(ROOT / 'local' / 'research', f'{task_id}/tree.json'), task_id)


def migrate_workspaces(cfg, db):
    for row in db.rows("SELECT id FROM tasks WHERE effort<>''"):
        task_id = row['id']
        try:
            path = workspace_tree(cfg.home, task_id)
            if not path.exists() and (tree := load_tree(cfg.home, task_id)):
                atomic_write(path, json.dumps(tree, ensure_ascii=False, indent=2) + '\n')
        except (OSError, ValueError):
            # The legacy file can still be opened if the workspace is unavailable.
            continue


def public_work(task, tree):
    def clean(value):
        return SOURCE_MARKER.sub('', value or '').strip()

    def sources_for(node):
        distinct = {}
        for source in node.get('sources', []):
            key = (source['path'], source['version'], source['position'])
            distinct.setdefault(key, dict(path=key[0], version=key[1], label=source['label'], id=source['id']))
        return list(distinct.values())

    nodes = []
    reviews = {review['id']: review for review in tree.get('reviews', [])}
    for index, node in enumerate(tree.get('nodes', [])):
        sources = {source['id'] for source in node.get('sources', [])}
        answer = SOURCE_MARKER.sub(lambda match: f'[查看依据](/api/sources/{match[1]})' if match[1] in sources
                                   and re.fullmatch('[a-f0-9]{24}', match[1]) else '（依据待核对）', node['answer'])
        evaluations = [
            dict(label='修订评审' if 'comparison' in reviews.get(item['id'], {}) else '广搜评审',
                 opinion=clean(item.get('opinion')))
            for item in node.get('reviews', []) if item.get('opinion')
        ]
        label = ('初始方案', '核对证据', '验证做法')[index] if index < 3 else f'第 {index - 2} 次修订'
        nodes.append(dict(id=node['id'], parent=node['parent'], label=label, direction=clean(node['direction']),
                          summary=clean(node.get('summary')), answer=answer, draft=clean(node.get('draft')),
                          unresolved=node.get('unresolved', []), sources=sources_for(node), evaluations=evaluations))
    return task | dict(nodes=nodes, best_node=tree.get('best_node'), deepen_node=tree.get('deepen_node'),
                       reason=clean(tree.get('reason')), deepen_reason=clean(tree.get('deepen_reason')),
                       outcome=STOP_LABELS.get(tree.get('stop_reason'), ''))
