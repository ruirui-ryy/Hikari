'use strict';
const relationNames={supersedes:'取代',superseded_by:'被取代',corrects:'纠正',corrected_by:'被纠正',derived_from:'依据',supports:'支持',related_to:'相关'};
const natureNames={user_statement:'用户陈述',user_feedback:'用户反馈',source_statement:'资料陈述',inference:'推测'};
const noteTypes={episodic:'情景经历',semantic:'语义结论',procedural:'操作流程',core:'核心目标或偏好'};

let noteListRequest=0;
async function loadNoteList(){
  const request=++noteListRequest;
  const list=$('#note-list'), status=$('#note-list-status');
  status.textContent='正在读取…';
  try{
    const notes=await api('/notes');
    if(request!==noteListRequest||state.view!=='memory')return;
    status.textContent=notes.length?`${notes.length} 条`:'';
    list.innerHTML=notes.map(row=>{
      const labels=[noteTypes[row.type],natureNames[row.nature],row.recorded_at.slice(0,10)];
      if(!row.available)labels.push('异常');
      else if(row.review)labels.push('待复核');
      return `<li><button type="button" class="note-list-entry" data-catalog-note="${esc(row.id)}">
        <span><strong>${esc(row.title)}</strong><small>${esc(labels.join(' · '))}</small></span>
        <span aria-hidden="true">›</span>
      </button></li>`;
    }).join('');
    $('#note-list-empty').classList.toggle('hidden',notes.length>0);
    $$('#note-list [data-catalog-note]').forEach(button=>{
      button.onclick=()=>openNote(button.dataset.catalogNote);
    });
  }catch(error){
    if(request===noteListRequest&&state.view==='memory')status.textContent=error.message;
  }
}
$('#note-list-refresh').onclick=loadNoteList;

function noteStatus(s){
  const lines=[natureNames[s.nature]||s.nature,`有效时间：${s.valid_from||'起点未注明'} → ${s.valid_until||'终点未注明'}`];
  for(const e of s.successors)lines.push(`${relationNames[e.type]} → ${e.target}（后继起点：${e.valid_from||'未注明'}）`);
  if(!s.successors.length)lines.push('未记录取代或纠正去向');
  lines.push(...s.review_hints,...s.issues);
  return lines.join('；');
}
let noteRequest=0;
$('#note-search').onsubmit=async e=>{
  e.preventDefault();const request=++noteRequest;
  $('#note-search-status').textContent='正在检索…';$('#note-results').innerHTML='';
  const mode=$('#note-mode').value;
  try{
    const scope=$('#note-scope').value||'memory';
    const hits=await api('/knowledge/search?'+new URLSearchParams({q:$('#note-query').value,scope,mode,limit:20}));
    if(request!==noteRequest)return;
    $('#note-search-status').textContent=`${hits.length} 条结果`;
    $('#note-results').innerHTML=knowledgeResults(hits);
    bindKnowledgeResults('#note-results');
  }catch(error){if(request===noteRequest)$('#note-search-status').textContent=error.message;}
};
$('#note-open').onsubmit=e=>{e.preventDefault();openNote($('#note-id').value.trim())};
async function openNote(id){
  modal('读取记忆','<p role="status">正在读取…</p>');
  const request=markdownRequest;
  try{
    const row=await api('/notes/'+encodeURIComponent(id));if(request!==markdownRequest||!$('#modal').open)return;
    modal(row.title,`<p class="notice">${esc(noteStatus(row.status))}</p><p class="document-path">${esc(row.id)}</p><div class="markdown-document">${markdown(row.body)}</div><h3>关联记忆</h3><div class="note-relations">${row.relations.map(e=>`<div><button class="secondary" data-related-note="${esc(e.target)}">${esc(relationNames[e.type]||e.type)} → ${esc(e.target)}</button><p>${esc(e.reason)}</p></div>`).join('')||'<p>未记录关联</p>'}</div><details><summary>来源线索（历史保存，本次未重新核验原文）</summary><pre>${esc(JSON.stringify(row.sources,null,2))}</pre></details><details><summary>完整 Markdown（含元信息）</summary><pre>${esc(row.markdown)}</pre></details>`);
    if(row.status.available){
      const actions=document.createElement('div');actions.className='note-relations';
      for(const [kind,label] of [['derived_from','基于此条新增推测'],['corrects','纠正此条（原记录有误）'],['supersedes','取代此条（后来改变）']]){
        const button=document.createElement('button');button.className='secondary';button.textContent=label;
        button.onclick=()=>prepareNoteWrite(row,kind);actions.append(button);
      }
      $('#modal-content').append(actions);
    }
    $('#modal').classList.add('markdown-reader');
    if(row.linked_images?.length){
      const gallery=document.createElement('section');gallery.innerHTML='<h3>这段经历的照片</h3>'+knowledgeResults(row.linked_images);
      $('#modal-content').append(gallery);bindKnowledgeResults('#modal-content');
    }
    $$('#modal-content [data-related-note]').forEach(b=>b.onclick=()=>openNote(b.dataset.relatedNote));
  }catch(error){if(request===markdownRequest&&$('#modal').open)modal('无法读取记忆',`<p role="alert">${esc(error.message)}</p>`)}
}

let noteBase=null,lastNoteWrite=null;
async function prepareNoteWrite(row,kind){
  const request=markdownRequest;
  try{
    const expected={[row.id]:row.hash};
    // Freeze the dependents actually read before the user composes a correction.
    if(kind==='corrects'||kind==='supersedes')for(const edge of row.relations.filter(e=>e.type==='supports')){
      const dependent=await api('/notes/'+encodeURIComponent(edge.target));expected[dependent.id]=dependent.hash;
    }
    if(request!==markdownRequest||!$('#modal').open)return;
    noteBase={row,kind,expected};
    $('#note-write-nature').value=kind==='derived_from'?'inference':'user_statement';
    $('#note-write-type').value=kind==='derived_from'?'semantic': 'episodic';
    for(const [id,key] of [['note-write-from','valid_from'],['note-write-until','valid_until']]){
      const value=kind==='derived_from'?'':row.status[key];
      $('#'+id).value=/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value:'';
    }
    $('#note-write-reference').textContent=`${relationNames[kind]}：${row.title}（${row.id}）`;
    $('#modal').close();markdownRequest++;
    if(state.view!=='memory')switchView('memory').catch(error=>toast(error.message));
    $('#note-write-panel').open=true;
    $('#note-write-title').focus();
  }catch(error){if(request===markdownRequest&&$('#modal').open)toast(error.message);}
}
async function sendNoteWrite(payload){
  $('#note-write-status').textContent='正在写入…';
  try{
    const result=await api('/notes',{method:'POST',body:payload});
    const id=Object.values(result.ids)[0];
    $('#note-write-status').textContent=`${result.duplicate?'已存在，未重复写入':'已写入'} · ${id}`;
    $('#note-id').value=id;
    if(state.view==='memory')void loadNoteList();
    return result;
  }catch(error){$('#note-write-status').textContent=error.message;}
}
$('#note-write').onsubmit=async e=>{
  e.preventDefault();
  const entry={key:'note',title:$('#note-write-title').value,body:$('#note-write-body').value,
    type:$('#note-write-type').value,nature:$('#note-write-nature').value,
    sources:[{type:'manual',description:$('#note-write-source').value}],relations:[]};
  const from=$('#note-write-from').value,until=$('#note-write-until').value;
  if(from&&until&&until<from){$('#note-write-status').textContent='结束日期应不早于开始日期';return;}
  if(from)entry.valid_from=from;
  if(until)entry.valid_until=until;
  if(noteBase)entry.relations=[{type:noteBase.kind,target:noteBase.row.id,reason:$('#note-write-reason').value}];
  const content={entries:[entry],expected:noteBase?.expected||{}};
  if(!lastNoteWrite||JSON.stringify(content)!==JSON.stringify({entries:lastNoteWrite.entries,expected:lastNoteWrite.expected}))
    lastNoteWrite={request_id:crypto.randomUUID(),...content};
  await sendNoteWrite(lastNoteWrite);
};
$('#note-write-retry').onclick=()=>lastNoteWrite?sendNoteWrite(lastNoteWrite):null;
$('#note-write-clear').onclick=()=>{noteBase=null;$('#note-write-reference').textContent='独立新增';};
