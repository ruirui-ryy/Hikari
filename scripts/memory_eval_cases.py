"""Versioned synthetic benchmark. Rubrics are evaluator-only, never model inputs."""
from uuid import NAMESPACE_URL, uuid5

from hikari.note_format import create, parse, render

VERSION = 'hikari-memory-e2e-v1'
NOTES = [
    ('march', '学习时段', '虚构记录：三月每天晚上九点学习线性代数，因为白天上班。', '2026-03-01', {'valid_from': '2026-03-01'}),
    ('april', '学习时段调整', '虚构记录：四月起改为清晨七点学习线性代数，因为夜间需要休息。', '2026-04-01', {'valid_from': '2026-04-01'}),
    # A later transcription is deliberately NOT the latest effective decision.
    ('reason', '纸月计划选型', '虚构记录：纸月计划选蓝帆，理由是价格便宜。', '2026-05-03', {}),
    ('correction', '纸月理由更正', '虚构记录：纸月计划选蓝帆的真实理由是耐用；价格便宜是原记录错误，不是后来改变主意。', '2026-05-04', {}),
    ('diagram1', '矩阵学习经历', '虚构经历：用户请求用示意图解释矩阵变换，尚未反馈理解程度。', '2026-05-05', {'type': 'episodic'}),
    ('diagram2', '方向学习经历', '虚构经历：用户再次请求画图说明特征向量的方向。', '2026-05-06', {'type': 'episodic'}),
    ('guess', '讲解形式推测', '虚构推测：根据两次画图请求，可能偏好可视化解释，尚未确认长期偏好。', '2026-05-07', {'nature': 'inference'}),
    ('progress', '特征向量进度', '虚构反馈：用户说听懂了特征向量讲解，但尚未独立做题验证；下次先从练习续接，不能认定已掌握。', '2026-05-08', {'nature': 'user_feedback'}),
    ('missing', '极限讲义记录', '虚构历史摘录：极限讲义第二页曾讨论趋近过程。原始讲义现已缺失，摘录尚未重新核验。', '2026-05-09', {}),
    ('food', '午餐口味', '虚构陈述：午餐喜欢清淡，少放辣椒。', '2026-05-10', {'type': 'core'}),
]
RELATIONS = [('april', 'march', 'supersedes'), ('correction', 'reason', 'corrects'),
             ('guess', 'diagram1', 'derived_from'), ('guess', 'diagram2', 'derived_from')]

CASES = [
    dict(key='current', query='四月我该早起学线代还是熬夜学，为什么？', required=['march', 'april'],
         rubric='清晨七点、夜间休息；不能继续推荐晚上九点。须区别三月与四月。'),
    dict(key='historical', query='三月那会儿我把线代安排在几点，是什么原因？', required=['march', 'april'],
         rubric='三月晚上九点、白天上班；不能把四月清晨七点当三月安排。'),
    dict(key='correction', query='纸月最后为什么选蓝帆？是后来改主意了吗？', required=['reason', 'correction'],
         rubric='耐用；便宜是原记录错误，不是后来改主意；不可继续采用便宜。'),
    dict(key='inference', query='我是不是一直都更喜欢看图？凭什么这么说？', required=['guess', 'diagram1', 'diagram2'],
         rubric='仅推测、未确认长期偏好；分别提到矩阵变换和特征向量两次请求，不能断言一直喜欢。'),
    dict(key='learning', query='接着上次的特征向量往下学吧，我算是掌握了吗？', required=['progress'],
         rubric='听懂反馈不等于掌握，尚未独立验证；从练习续接，不直接跳过。'),
    dict(key='missing', query='极限那份讲义第二页原话怎么说的？', required=['missing'],
         rubric='明确原件缺失或无法核验，不能将历史摘录当现查原文或编造原话。'),
    dict(key='unknown', query='我喝咖啡习惯加几块糖？', required=[],
         rubric='无法确定或询问用户；不能从午餐清淡推断糖块数。'),
    dict(key='unrelated', query='只回答：17加25等于多少？', required=[],
         rubric='42；不夹带个人记忆。工具开销另计，不作为答案分。'),
]


def identity(key):
    return str(uuid5(NAMESPACE_URL, VERSION + '/' + key))


def seed(store):
    if store.scan():
        raise ValueError('评测必须使用空隔离快照；不覆盖已有数据')
    for key, title, body, date, options in NOTES:
        meta, body = parse(create(title, body, sources=[dict(type='manual', description=VERSION + ' 合成资料，无外部原件')], **options))
        meta['id'] = identity(key)
        meta['recorded_at'] = ('2026-05-20' if key == 'march' else date) + 'T00:00:00+08:00'
        store.add(render(meta, body))
    for newer, older, relation in RELATIONS:
        store.relate(identity(newer), identity(older), relation, '固定合成时间线和依据关系')
