'use strict';

const idea={
  id:'', view:null, listing:'', signature:'', inspect:null, search:new Set(), questions:new Set(), methods:new Set(), manual:new Set(),
  request:0, session:0, loading:false, sending:false, pending:null,
};
const ideaBusy=['queued','thinking','searching','reading'];
const ideaKinds={core:'核心问题',subproblem:'子问题',analogy:'跨领域类比',model:'简化模型'};
const ideaBoard=$('#idea-board');

function ideaMode(){return !ideaBoard.classList.contains('hidden')}

function chooseWorkMode(mode){
  const showIdea=mode==='idea';
  ideaBoard.classList.toggle('hidden',!showIdea);
  $('#work-research').classList.toggle('hidden',showIdea);
  $('#work-mode-idea').setAttribute('aria-pressed',String(showIdea));
  $('#work-mode-research').setAttribute('aria-pressed',String(!showIdea));
}

function resetIdea(){
  Object.assign(idea,{listing:'',session:idea.session+1,sending:false,pending:null});
  $('#idea-history').replaceChildren();
  $('#idea-form').reset();
  selectIdea('');
  chooseWorkMode('research');
}

function selectIdea(id){
  Object.assign(idea,{id,view:null,signature:'',inspect:null,request:idea.request+1,loading:false});
  idea.search.clear();
  idea.questions.clear();
  idea.methods.clear();
  idea.manual.clear();
  $('#idea-manual-form').reset();
  $('#idea-manual').open=false;
  $('#idea-history').value=id;
  renderIdea();
}

async function loadIdea(refreshHistory=false){
  if(idea.loading)return;
  const request=++idea.request;
  idea.loading=true;
  try{
    if(refreshHistory||!idea.listing){
      const rows=await api('/idea');
      if(request!==idea.request)return;
      if(!idea.listing&&!idea.id)idea.id=rows[0]?.id||'';
      const listing=JSON.stringify(rows);
      if(listing!==idea.listing){
        idea.listing=listing;
        $('#idea-history').innerHTML='<option value="">新问题</option>'+rows.map(row=>
          `<option value="${esc(row.id)}">${esc(row.title)}</option>`).join('');
      }
      $('#idea-history').value=idea.id;
    }
    if(!idea.id)return;
    const view=await api('/idea/'+encodeURIComponent(idea.id));
    if(request!==idea.request)return;
    const signature=JSON.stringify(view);
    if(signature===idea.signature)return;
    if(view.search?.id!==idea.view?.search?.id){
      idea.methods.clear();
      if(idea.inspect?.kind==='method')idea.inspect=null;
    }
    Object.assign(idea,{view,signature});
    renderIdea();
  }finally{
    if(request===idea.request)idea.loading=false;
  }
}

function ideaForms(){return idea.view?.frame.result?.forms||[]}
function ideaMethods(){return idea.view?.search?.result?.methods||[]}
function ideaManualMethods(){return idea.view?.manual_methods||[]}
function ideaRunning(){
  return idea.sending||[idea.view?.frame,idea.view?.search,idea.view?.paths[0]].some(run=>ideaBusy.includes(run?.status));
}

function ideaStatus(run){
  if(!run||run.status==='completed')return '';
  return `<p class="idea-status" role="status">${esc(run.error||statuses[run.status]||run.status)}</p>`;
}

function ideaBubbles(cards,kind){
  return cards.map((card,index)=>{
    const open=idea.inspect?.kind===kind&&idea.inspect.index===index;
    return `<button type="button" draggable="true" class="idea-bubble" data-idea-kind="${kind}" data-idea-index="${index}"
      aria-expanded="${open}" aria-controls="idea-${kind}-detail"><span>${esc(card.title)}</span></button>`;
  }).join('');
}

function ideaSourceLink(source){
  if(!source.url)return `<a href="/api/sources/${encodeURIComponent(source.id)}">${esc(source.path)} · ${esc(source.label)}</a>`;
  try{
    const url=new URL(source.url);
    if(url.protocol==='https:'&&!url.username&&!url.password)
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(source.title)} · ${esc(source.label)}</a>`;
  }catch{}
  return '';
}

function renderIdeaDetail(kind,cards){
  const panel=$(`#idea-${kind}-detail`);
  if(!panel)return;
  const index=idea.inspect?.kind===kind?idea.inspect.index:-1;
  const card=cards[index];
  panel.classList.toggle('hidden',!card);
  if(!card){panel.replaceChildren();return}
  const add=(target,label)=>`<button type="button" class="secondary" data-idea-add="${target}" data-idea-kind="${kind}" data-idea-index="${index}">${label}</button>`;
  const sourceLinks=(card.sources||[]).map(ideaSourceLink).join('');
  const content=kind==='question'
    ?`<p>${esc(card.insight)}</p>`
    :kind==='manual'?`<p>${esc(card.mechanism)}</p><p class="idea-note">自填方法 · 待验证</p>`
    :`<p>${esc(card.mechanism)}</p><p><strong>怎么试</strong> ${esc(card.heuristic)}</p>
      <p><strong>适用边界</strong> ${esc(card.boundary)}</p>
      ${sourceLinks?`<div class="idea-sources">${sourceLinks}</div>`:'<p class="idea-note">待验证假设</p>'}`;
  panel.innerHTML=`<h3>${esc(ideaKinds[card.kind]||card.title)}</h3>${content}
    <div class="idea-detail-actions">${kind==='question'?add('search','用于搜索'):''}${add('combine','加入组合')}</div>`;
}

function ideaPath(run){
  const path=run?.result;
  if(!path)return ideaStatus(run);
  return `<div class="idea-path"><span class="idea-fit">${esc(path.fit)}</span><h3>${esc(path.conclusion)}</h3>
    <p class="idea-note">${esc(run.questions.join('、'))} × ${esc(run.methods.join('、'))}</p>
    <p>${esc(path.why)}</p><ol>${path.steps.map(step=>`<li>${esc(step)}</li>`).join('')}</ol>
    <p><strong>验证</strong> ${esc(path.test)}</p></div>`;
}

function renderIdea(){
  const view=idea.view, forms=ideaForms(), methods=ideaMethods(), search=view?.search;
  const manual=ideaManualMethods();
  $('#idea-form').classList.toggle('hidden',!!idea.id);
  $('#idea-frame-content').innerHTML=view?`<h3 class="idea-core">${esc(view.question)}</h3>${ideaStatus(view.frame)}
    ${forms.length?`<div class="idea-bubbles">${ideaBubbles(forms,'question')}</div><div id="idea-question-detail" class="idea-detail hidden"></div>`:''}
    ${['failed','interrupted','cancelled'].includes(view.frame.status)?'<button type="button" class="secondary" data-idea-restart>重新拆解</button>':''}`
    :idea.id?'<p class="idea-note">正在打开工作区…</p>':'';
  const web=search?.result?.search_source==='web';
  const readSummary=search?.result?.read_count?`已回读 ${search.result.read_count} ${web?'篇网页原文':'处本地原文'}`:
    web?'未读到可用的网页正文':'本地资料无命中';
  $('#idea-search-content').innerHTML=ideaStatus(search)+(search?.result?`<p class="idea-note">${readSummary}${methods.length?'':' · 无有效候选'}</p>
    ${methods.length?`<div class="idea-bubbles">${ideaBubbles(methods,'method')}</div><div id="idea-method-detail" class="idea-detail hidden"></div>`:''}`:'');
  $('#idea-manual').classList.toggle('hidden',!forms.length);
  $('#idea-manual-content').innerHTML=manual.length?`<div class="idea-bubbles">${ideaBubbles(manual,'manual')}</div>
    <div id="idea-manual-detail" class="idea-detail hidden"></div>`:'';
  const [latest,...older]=view?.paths||[];
  const history=older.filter(run=>run.result);
  $('#idea-path-content').innerHTML=ideaPath(latest)+(history.length?`<details class="idea-path-history"><summary>之前的组合</summary>${history.map(ideaPath).join('')}</details>`:'');
  renderIdeaDetail('question',forms);
  renderIdeaDetail('method',methods);
  renderIdeaDetail('manual',manual);
  renderIdeaSelection();
}

function renderIdeaSelection(){
  const forms=ideaForms(), methods=ideaMethods(), busy=ideaRunning();
  const chips=(selection,cards,kind)=>[...selection].filter(index=>cards[index]).map(index=>
    `<button type="button" class="idea-chip" data-idea-remove="${kind}:${index}" aria-label="移除 ${esc(cards[index].title)}">${esc(cards[index].title)} <span aria-hidden="true">×</span></button>`).join('');
  $('#idea-search-drop').innerHTML=chips(idea.search,forms,'question')||'<span>拖入问题形式，或点小球选择</span>';
  $('#idea-combine-drop').innerHTML=`<div class="idea-slot"><span>拖入问题形式</span>${chips(idea.questions,forms,'question')}</div>
    <div class="idea-slot"><span>拖入候选方法</span>${chips(idea.methods,methods,'method')}${chips(idea.manual,ideaManualMethods(),'manual')}</div>`;
  $('#idea-search').disabled=busy||!idea.search.size;
  $('#idea-search-web').disabled=busy||!idea.search.size;
  $('#idea-combine').disabled=busy||!idea.questions.size||!(idea.methods.size||idea.manual.size);
  $('#idea-form button').disabled=idea.sending;
  $('#idea-new').disabled=idea.sending;
  $('#idea-manual-form button').disabled=busy;
}

function ideaSelection(target,kind){
  if(target==='search')return kind==='question'?idea.search:null;
  if(kind==='question')return idea.questions;
  return kind==='manual'?idea.manual:idea.methods;
}

function addIdeaCard(target,kind,index){
  const cards={question:ideaForms,method:ideaMethods,manual:ideaManualMethods}[kind]?.()||[];
  const selection=ideaSelection(target,kind);
  if(!selection||!cards[index])return;
  selection.add(index);
  renderIdeaSelection();
}

async function sendIdea(stage,body){
  if(ideaRunning())return;
  const session=idea.session, root=idea.id;
  const url=stage==='frame'?'/idea':`/idea/${encodeURIComponent(root)}/${stage}`;
  const key=JSON.stringify([url,body]);
  const request_id=idea.pending?.key===key?idea.pending.id:crypto.randomUUID();
  idea.pending={key,id:request_id};
  idea.sending=true;
  renderIdeaSelection();
  try{
    const result=await api(url,{method:'POST',body:{...body,request_id}});
    if(session!==idea.session)return;
    idea.pending=null;
    if(idea.id!==root)return;
    if(stage==='frame')selectIdea(result.id);
    else{
      if(stage==='methods')$('#idea-manual-form').reset();
      idea.request++;
      idea.loading=false;
    }
    await loadIdea(stage==='frame');
  }catch(error){if(session===idea.session)toast(error.message)}
  finally{
    if(session===idea.session){idea.sending=false;renderIdeaSelection()}
  }
}

$('#work-mode-idea').onclick=()=>{chooseWorkMode('idea');loadIdea(true).catch(error=>toast(error.message))};
$('#work-mode-research').onclick=()=>{chooseWorkMode('research');openWork().catch(error=>toast(error.message))};
$('#idea-history').onchange=e=>{selectIdea(e.target.value);loadIdea().catch(error=>toast(error.message))};
$('#idea-new').onclick=()=>{selectIdea('');$('#idea-form').reset();$('#idea-question').focus()};
$('#idea-form').onsubmit=e=>{
  e.preventDefault();
  const question=$('#idea-question').value.trim();
  if(question)sendIdea('frame',{question});
};
$('#idea-search').onclick=()=>sendIdea('search',{questions:[...idea.search]});
$('#idea-search-web').onclick=()=>sendIdea('search',{questions:[...idea.search],search_source:'web'});
$('#idea-combine').onclick=()=>sendIdea('combine',{
  questions:[...idea.questions],methods:[...idea.methods],manual_methods:[...idea.manual],
  search_id:idea.methods.size?idea.view.search.id:'',
});
$('#idea-manual-form').onsubmit=e=>{
  e.preventDefault();
  const input=new FormData(e.target);
  const title=input.get('title').trim(), description=input.get('description').trim();
  if(title&&description)sendIdea('methods',{title,description});
};

ideaBoard.onclick=e=>{
  const add=e.target.closest('[data-idea-add]');
  if(add){addIdeaCard(add.dataset.ideaAdd,add.dataset.ideaKind,Number(add.dataset.ideaIndex));return}
  const bubble=e.target.closest('.idea-bubble');
  if(bubble){
    const {ideaKind:kind,ideaIndex}=bubble.dataset, index=Number(ideaIndex);
    const open=bubble.getAttribute('aria-expanded')==='true';
    idea.inspect=open?null:{kind,index};
    for(const card of $$('#idea-board .idea-bubble'))card.setAttribute('aria-expanded',String(!open&&card===bubble));
    renderIdeaDetail('question',ideaForms());
    renderIdeaDetail('method',ideaMethods());
    renderIdeaDetail('manual',ideaManualMethods());
    return;
  }
  const remove=e.target.closest('[data-idea-remove]');
  if(remove){
    const [kind,index]=remove.dataset.ideaRemove.split(':');
    const drop=remove.closest('[data-idea-drop]');
    ideaSelection(drop.dataset.ideaDrop,kind).delete(Number(index));
    renderIdeaSelection();
    return;
  }
  if(e.target.closest('[data-idea-restart]'))sendIdea('frame',{question:idea.view.question});
};

let ideaDrag=null;
ideaBoard.ondragstart=e=>{
  const bubble=e.target.closest('.idea-bubble');
  if(!bubble)return;
  ideaDrag={kind:bubble.dataset.ideaKind,index:Number(bubble.dataset.ideaIndex),root:idea.id,search:idea.view?.search?.id};
  ideaBoard.classList.add('dragging');
  e.dataTransfer.setData('text/plain',bubble.textContent.trim());
  e.dataTransfer.effectAllowed='copy';
};
const clearIdeaDrag=()=>{
  ideaDrag=null;
  ideaBoard.classList.remove('dragging');
  for(const zone of $$('#idea-board .idea-drop'))zone.classList.remove('over');
};
ideaBoard.ondragend=clearIdeaDrag;
for(const zone of $$('#idea-board [data-idea-drop]')){
  const target=zone.dataset.ideaDrop;
  zone.ondragover=e=>{
    if(!ideaDrag||!ideaSelection(target,ideaDrag.kind))return;
    e.preventDefault();
    e.dataTransfer.dropEffect='copy';
    zone.classList.add('over');
  };
  zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('over')};
  zone.ondrop=e=>{
    if(!ideaDrag)return;
    e.preventDefault();
    if(ideaDrag.root===idea.id&&(ideaDrag.kind!=='method'||ideaDrag.search===idea.view?.search?.id))
      addIdeaCard(target,ideaDrag.kind,ideaDrag.index);
    clearIdeaDrag();
  };
}
renderIdea();
