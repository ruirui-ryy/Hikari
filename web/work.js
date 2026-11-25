'use strict';

const work={
  id:null, selected:null, task:null, signature:'', tasks:null, pending:null,
  request:0, loading:false, session:0,
};
const workResultTabs=[$('#work-answer-tab'),$('#work-tree-tab')];

function resetWork(){
  Object.assign(work,{id:null,selected:null,task:null,signature:'',tasks:null,pending:null,
    request:work.request+1,loading:false,session:work.session+1});
  $('#work-form').reset();
  $('#work-history').replaceChildren();
  $('#work-scopes').replaceChildren();
  $('#work-title').textContent='';
  $('#work-status').textContent='';
  $('#work-actions').replaceChildren();
  $('#work-answer-panel').replaceChildren();
  $('#work-map-content').replaceChildren();
  $('#work-inspector').replaceChildren();
  selectWorkResultTab(workResultTabs[0]);
  showWorkForm();
  if(typeof resetIdea==='function')resetIdea();
}

function showWorkForm(){
  $('#work-result').classList.add('hidden');
  $('#work-form').classList.remove('hidden');
}

function selectWorkResultTab(activeTab){
  for(const tab of workResultTabs){
    const selected=tab===activeTab;
    tab.setAttribute('aria-selected',String(selected));
    tab.tabIndex=selected?0:-1;
    $('#'+tab.getAttribute('aria-controls')).classList.toggle('hidden',!selected);
  }
}

for(const [index,tab] of workResultTabs.entries()){
  tab.onclick=()=>selectWorkResultTab(tab);
  tab.onkeydown=e=>{
    const destination={ArrowLeft:1-index,ArrowRight:1-index,Home:0,End:1}[e.key];
    if(destination===undefined)return;
    e.preventDefault();
    const next=workResultTabs[destination];
    selectWorkResultTab(next);
    next.focus();
  };
}

async function openWork(){
  const session=work.session;
  api('/documents').then(docs=>{
    if(session!==work.session)return;
    const scopes=new Set();
    for(const {path,status} of docs){
      if(status==='deleted')continue;
      const parts=path.split('/');
      for(let i=1;i<=parts.length;i++)scopes.add(parts.slice(0,i).join('/'));
    }
    $('#work-scopes').innerHTML=[...scopes].map(scope=>`<option value="${esc(scope)}"></option>`).join('');
  }).catch(()=>{});
  await loadWork(true);
}

async function loadWork(force=false){
  if(typeof ideaMode==='function'&&ideaMode())return loadIdea();
  if(work.loading&&!force)return;
  const request=++work.request;
  work.loading=true;
  try{
    const tasks=await api('/work');
    if(request!==work.request||state.view!=='work')return;
    if(work.tasks===null&&!work.id)work.id=tasks[0]?.id||null;
    const labels=JSON.stringify(tasks);
    if(labels!==work.tasks){
      work.tasks=labels;
      $('#work-history').innerHTML='<option value="">新任务</option>'+
        tasks.map(task=>`<option value="${esc(task.id)}">${esc(task.title)} · ${esc(task.effort)}</option>`).join('');
    }
    $('#work-history').value=work.id||'';
    if(!work.id){showWorkForm();return}
    if(!force&&work.task?.id===work.id&&['completed','failed','interrupted','cancelled'].includes(work.task.status))return;
    const task=await api('/work/'+encodeURIComponent(work.id));
    if(request!==work.request||state.view!=='work')return;
    const signature=JSON.stringify(task);
    if(signature!==work.signature){
      work.task=task;
      work.signature=signature;
      renderWork(task);
    }
    $('#work-form').classList.add('hidden');
    $('#work-result').classList.remove('hidden');
  }finally{
    if(request===work.request)work.loading=false;
  }
}

function workBranch(node, children, task, selected){
  const branches=children.get(node.id)||[];
  const badge=node.id===task.best_node?(task.status==='completed'?'最终交付':'当前最佳'):
    node.id===task.deepen_node?'深挖方向':'';
  return `<li class="work-branch"><button type="button" class="work-node" data-work-node="${esc(node.id)}"
    aria-pressed="${node.id===selected}"${badge?` data-outcome="${esc(badge)}"`:''}>
    <strong>${esc(node.label)}</strong>${badge?`<small>${esc(badge)}</small>`:''}
    ${node.summary?`<span>${esc(node.summary)}</span>`:''}
    </button>${branches.length?`<ul>${branches.map(child=>workBranch(child,children,task,selected)).join('')}</ul>`:''}</li>`;
}

function renderWork(task){
  const title=task.prompt.trim();
  $('#work-title').textContent=title.length>120?title.slice(0,120)+'…':title;
  $('#work-status').textContent=[task.effort,statuses[task.status]||task.status,task.outcome,task.error].filter(Boolean).join(' · ');
  renderWorkAnswer(task);
  const action=task.status==='queued'?'cancel':['failed','interrupted'].includes(task.status)?'retry':'';
  $('#work-actions').innerHTML=action?`<button type="button" class="secondary" id="work-task-action">${action==='cancel'?'取消排队':'重试'}</button>`:'';
  if(action){
    $('#work-task-action').onclick=async e=>{
      e.target.disabled=true;
      try{
        const result=await api('/tasks/'+encodeURIComponent(task.id)+'/'+action,{method:'POST'});
        if(work.id===task.id&&state.view==='work')await selectWork(result.id||task.id);
      }catch(error){toast(error.message);e.target.disabled=false}
    };
  }
  const children=new Map();
  for(const node of task.nodes){
    if(!children.has(node.parent))children.set(node.parent,[]);
    children.get(node.parent).push(node);
  }
  const selected=selectedWorkNode(task);
  const roots=children.get(null)||[];
  const question=title.length>120||task.scope||task.criteria
    ?`<details class="work-meta"><summary>任务要求</summary>${title.length>120?`<p>${esc(title)}</p>`:''}
      ${task.scope?`<p>资料范围 · ${esc(task.scope)}</p>`:''}
      ${task.criteria?`<p>${esc(task.criteria)}</p>`:''}</details>`:'';
  $('#work-map-content').innerHTML=question+(roots.length
    ?`<ul class="work-tree">${roots.map(node=>workBranch(node,children,task,selected?.id)).join('')}</ul>`
    :`<p class="work-map-empty">${task.result?'此任务保留了最终交付。':
      ['queued','thinking','searching','reading'].includes(task.status)?'完成首个节点后会显示在这里。':'此任务没有已保存的节点。'}</p>`);
  renderWorkInspector(task,selected);
}

function renderWorkAnswer(task){
  const panel=$('#work-answer-panel');
  if(task.status==='completed'&&task.result){
    panel.innerHTML=`<div class="markdown">${markdown(task.result)}</div>`;
    math(panel);
  }else{
    const running=['queued','thinking','searching','reading'].includes(task.status);
    const message=running?'任务完成后，答复会显示在这里。':'此任务暂无最终答复。';
    panel.innerHTML=`<p class="muted work-answer-empty">${message}</p>`;
  }
}

function selectedWorkNode(task){
  return task.nodes.find(node=>node.id===(work.selected||task.best_node))||task.nodes[0];
}

function renderWorkInspector(task,node){
  const panel=$('#work-inspector');
  const same=panel.dataset.node===(node?.id||task.id);
  const opened=same?new Set([...panel.querySelectorAll('details[open]')].map(detail=>detail.dataset.section)):new Set();
  panel.dataset.node=node?.id||task.id;
  panel.classList.toggle('hidden',!node);
  if(!node){
    panel.replaceChildren();
    return;
  }
  const best=node.id===task.best_node;
  const decisions=[];
  if(best&&task.reason&&task.nodes.length>1)decisions.push(task.reason);
  if(node.id===task.deepen_node&&task.deepen_reason)decisions.push(task.deepen_reason);
  function disclosure(section,label,body){
    return body?`<details data-section="${section}"${opened.has(section)?' open':''}><summary>${label}</summary>${body}</details>`:'';
  }
  panel.innerHTML=`<h2>${esc(node.label)}</h2>
    <p class="work-direction">${esc(node.direction)}</p>
    ${node.summary?`<p class="work-summary">${esc(node.summary)}</p>`:''}
    <h3>节点结论</h3><div class="markdown work-answer">${markdown(node.answer)}</div>
    ${disclosure('review','评审与选择理由',decisions.map(reason=>`<p>${esc(reason)}</p>`).join('')+
      node.evaluations.map(item=>`<h3>${esc(item.label)}</h3><p>${esc(item.opinion)}</p>`).join(''))}
    ${disclosure('sources',`已读资料（${node.sources.length}）`,node.sources.length?`<ul class="work-sources">${node.sources.map(source=>
      `<li><a href="/api/sources/${encodeURIComponent(source.id)}">${esc(source.path)}</a><small>${esc(source.label)} · ${esc(source.version.slice(0,12))}</small></li>`).join('')}</ul>`:'')}
    ${disclosure('unresolved','待解决问题',node.unresolved.length?`<ul>${node.unresolved.map(item=>`<li>${esc(item)}</li>`).join('')}</ul>`:'')}
    ${disclosure('draft','试做草稿',node.draft?`<div class="markdown">${markdown(node.draft)}</div>`:'')}`;
  math(panel);
}

async function selectWork(id){
  if(work.id!==id)$('#work-result').classList.add('hidden');
  work.id=id||null;
  work.selected=null;
  work.task=null;
  work.signature='';
  selectWorkResultTab(workResultTabs[0]);
  $('#work-inspector').removeAttribute('data-node');
  if(!id)showWorkForm();
  await loadWork(true);
}

$('#work-history').onchange=e=>selectWork(e.target.value).catch(error=>toast(error.message));
$('#work-new').onclick=()=>{
  selectWork(null).catch(error=>toast(error.message));
  $('#work-question').focus();
};
$('#work-map-content').onclick=e=>{
  const button=e.target.closest('[data-work-node]');
  if(!button||!work.task)return;
  work.selected=button.dataset.workNode;
  for(const node of $$('#work-map-content [data-work-node]'))
    node.setAttribute('aria-pressed',String(node===button));
  renderWorkInspector(work.task,selectedWorkNode(work.task));
  if(matchMedia('(max-width: 1160px)').matches)$('#work-inspector').focus();
};
$('#work-form').onsubmit=async e=>{
  e.preventDefault();
  const form=e.target, input=Object.fromEntries(new FormData(form));
  input.content=input.content.trim();
  if(!input.content)return;
  const key=JSON.stringify(input), session=work.session;
  const id=work.pending?.key===key?work.pending.id:crypto.randomUUID();
  work.pending={key,id};
  $('#work-start').disabled=true;
  try{
    const task=await api('/work',{method:'POST',body:{...input,request_id:id}});
    if(session!==work.session)return;
    work.pending=null;
    if(JSON.stringify(Object.fromEntries(new FormData(form)))===key)form.reset();
    if(state.view==='work'&&!form.classList.contains('hidden'))await selectWork(task.id);
  }catch(error){toast(error.message)}
  finally{$('#work-start').disabled=false}
};
