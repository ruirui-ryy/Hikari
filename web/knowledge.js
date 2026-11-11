'use strict';
function knowledgeResults(hits){
  const groups=[['confirmed','已关联照片'],['memory','记忆'],['possible','可能相关']];
  return groups.map(([group,title])=>{
    const rows=hits.filter(h=>h.group===group||(!h.group&&group==='memory'));
    if(!rows.length)return '';
    return `<section class="knowledge-group"><h3>${title}</h3><div class="image-grid">${rows.map(h=>h.kind==='image'?imageCard(h):`<article class="memory-card"><span class="badge">记忆</span><h3><button class="quiet" data-note="${esc(h.id)}">${esc(h.title)}</button></h3><p>${esc(noteStatus(h.status))}</p></article>`).join('')}</div></section>`;
  }).join('')||'<p class="empty">没有找到结果，试试其他关键词。</p>';
}
function bindKnowledgeResults(selector){
  $$(selector+' [data-image]').forEach(b=>b.onclick=()=>openImage(b.dataset.image));
  $$(selector+' [data-note]').forEach(b=>b.onclick=()=>openNote(b.dataset.note));
}
