'use strict';
let imageRequest=0;
const imageStates={pending:'等待闲置识别',complete:'已完成本地识别',failed:'识别未完成，可重试'};
const organizationStates={pending:'等待整理',done:'已整理',questions:'待补充',failed:'整理未完成'};
function imageCapture(capture){
  const fields=[];
  if(capture.datetime_original)fields.push(['拍摄时间',String(capture.datetime_original).replace('T',' ')]);
  if(capture.offset_original)fields.push(['时区',capture.offset_original]);
  if(Number.isFinite(capture.latitude)&&Number.isFinite(capture.longitude))fields.push(['位置',`${capture.latitude}, ${capture.longitude}`]);
  return fields.length?`<dl class="image-capture">${fields.map(([label,value])=>`<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`:'<p class="muted">暂无拍摄信息</p>';
}
function imageCard(row){
  return `<article class="image-card"><button class="image-open" data-image="${esc(row.id)}">${row.original_available?`<img loading="lazy" src="/api/images/${encodeURIComponent(row.id)}/preview" alt="${esc(row.title)}">`:'<span class="image-missing">原件缺失或变化</span>'}<strong>${esc(row.title)}</strong></button><p>${esc(imageStates[row.vision.state]||row.vision.state)} · ${esc(organizationStates[row.organization?.state||'pending'])}</p><p>${esc(row.vision.observations||'画面描述尚未生成；可先按文件名、拍摄信息及用户说明搜索。')}</p>${row.reason?`<small>${esc(row.reason)}</small>`:''}${row.issue?`<p class="notice">${esc(row.issue)}</p>`:''}</article>`;
}
async function loadImages(){
  const request=++imageRequest;
  $('#image-status').textContent='正在读取图库…';
  try{
    const q=$('#image-query').value.trim();
    const scope=$('#image-scope').value||'image',mode=$('#image-mode').value||'keyword';
    const data=q?{images:await api('/knowledge/search?'+new URLSearchParams({q,scope,mode})),issues:[]}:await api('/images');
    if(request!==imageRequest||state.view!=='images')return;
    $('#image-status').textContent=`${data.images.length} ${q?'条结果':'张图片'}。${data.issues.join('；')}`;
    $('#image-results').innerHTML=q?knowledgeResults(data.images):data.images.map(imageCard).join('')||'<p class="empty">暂无图片。可以先导入几张。</p>';
    bindKnowledgeResults('#image-results');
  }catch(e){if(request===imageRequest)$('#image-status').textContent=e.message;}
}
$('#image-search').onsubmit=e=>{e.preventDefault();loadImages()};
$('#refresh-images').onclick=()=>loadImages();
$('#image-upload').onsubmit=async e=>{
  e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
  const files=[...$('#image-files').files];let completed=0,duplicates=0;
  try{
    for(const file of files){
      $('#image-upload-status').textContent=`正在导入 ${completed+1} / ${files.length}：${file.name}`;
      const form=new FormData();form.append('file',file);
      const result=await api('/images/import',{method:'POST',body:form});
      completed++;if(result.duplicate)duplicates++;
    }
    $('#image-files').value='';
    $('#image-upload-status').textContent=`已导入 ${completed} 张，其中 ${duplicates} 张复用已有图片。主机闲置时逐张本地识别；点击刷新查看进度。`;
  }catch(e){$('#image-upload-status').textContent=`已完成 ${completed} 张；${e.message}。重试导入会复用相同内容。`;}
  finally{button.disabled=false;await loadImages();}
};
async function openImage(id){
  modal('图片资料','<p role="status">正在读取…</p>');const request=markdownRequest;
  try{
    const row=await api('/images/'+encodeURIComponent(id));
    if(request!==markdownRequest||!$('#modal').open)return;
    const r=row.record,v=r.vision,org=r.organization||{state:'pending'};
    modal(row.title,`${row.original_available?`<img class="image-detail" src="/api/images/${encodeURIComponent(id)}/preview" alt="${esc(row.title)}"><a class="secondary" href="/api/images/${encodeURIComponent(id)}/file" target="_blank" rel="noopener">打开图库原件</a>`:`<p class="notice">${esc(row.issue)}</p>`}
      <p>${esc(imageStates[v.state])}${v.error?' · '+esc(v.error):''}</p>
      <h3>拍摄信息</h3>${imageCapture(r.capture)}
      <h3>画面描述</h3><p>${esc(v.observations||'尚无描述')}</p>
      <h3>图片文字</h3><pre>${esc(v.ocr||'暂无文字')}</pre>
      <h3>推测</h3><p>${esc(v.hypotheses||'暂无')}</p>
      <h3>整理</h3><p>${esc(organizationStates[org.state])}</p>${(org.questions||[]).map(q=>`<div class="image-event"><p>${esc(q.reason)}</p>${q.event_id?`<button class="secondary" data-organize-event="${esc(q.event_id)}">确认经历</button>`:'<p>可在下方用户说明中补充经历。</p>'}</div>`).join('')}
      <h3>关联经历</h3><div>${(row.event_links||[]).map(e=>`<div class="image-event"><button class="quiet" data-image-event-note="${esc(e.id)}">${esc(e.title)}</button><span class="badge">${{confirmed:'已关联',excluded:'已排除',changed:'经历已修改'}[e.state]}</span><p>${esc(e.reason)}</p><button class="secondary" data-image-event-change="${esc(e.id)}">调整关联</button></div>`).join('')||'<p>还没有关联经历</p>'}</div>
      <form id="image-event-search"><label>查找已有经历<input id="image-event-query" required maxlength="1000" placeholder="例如：香港旅行"></label><button class="secondary">查找经历</button></form><div id="image-event-results"></div>
      <form id="image-edit"><label>标题<input name="title" required maxlength="200" value="${esc(r.title)}"></label><label>用户说明<textarea name="user_notes" maxlength="16000" rows="4">${esc(r.user_notes)}</textarea></label><label class="inline"><input type="checkbox" name="auto_memory" ${r.memory_opt_out?'':'checked'}>允许自动整理经历</label><button class="primary">保存修改</button><p id="image-edit-status" role="status"></p></form>
      <div class="actions"><button id="image-retry" class="secondary" ${row.original_available?'':'disabled'}>重新排队识别</button><button id="image-organize" class="secondary" ${v.state==='complete'?'':'disabled'}>重新整理</button></div>
      <details><summary>修订历史</summary>${r.history.map((h,i)=>`<p>${esc(h.at)} · ${esc(h.actor)} <button class="quiet" data-image-revision="${i}">恢复此修改前的版本</button></p>`).join('')||'<p>暂无修订</p>'}</details>
      <details><summary>完整 Markdown 与识别用量</summary><pre>${esc(row.markdown)}</pre></details>`);
    let eventRequest=0;const detailVersion=markdownRequest;
    $('#image-event-search').onsubmit=async e=>{
      e.preventDefault();const request=++eventRequest;
      try{
        const events=await api('/events/search?'+new URLSearchParams({q:$('#image-event-query').value}));
        if(request!==eventRequest||detailVersion!==markdownRequest||!$('#modal').open)return;
        $('#image-event-results').innerHTML=events.map(event=>`<div class="image-event"><strong>${esc(event.title)}</strong><p>${esc(event.body)}</p><button class="secondary" data-pick-event="${esc(event.id)}">选择这段经历</button></div>`).join('')||'<p>没有找到。可先到「长期记忆」添加一条情景经历。</p>';
        $$('#image-event-results [data-pick-event]').forEach(b=>b.onclick=()=>editImageEvent(row,events.find(event=>event.id===b.dataset.pickEvent)));
      }catch(e){if(detailVersion===markdownRequest&&$('#modal').open)$('#image-event-results').textContent=e.message;}
    };
    $$('#modal-content [data-image-event-note]').forEach(b=>b.onclick=()=>openNote(b.dataset.imageEventNote));
    $$('#modal-content [data-image-event-change]').forEach(b=>b.onclick=()=>editImageEvent(row,(row.event_links||[]).find(event=>event.id===b.dataset.imageEventChange)));
    $$('#modal-content [data-organize-event]').forEach(b=>b.onclick=()=>editImageEvent(row,{id:b.dataset.organizeEvent,title:'经历'}));
    $('#image-organize').onclick=async e=>{
      e.target.disabled=true;const version=markdownRequest;
      try{await api('/images/'+encodeURIComponent(id)+'/organize',{method:'POST',body:{expected_hash:row.hash}});if(version===markdownRequest&&$('#modal').open)await openImage(id);}
      catch(e){toast(e.message);}
    };
    $('#image-edit').onsubmit=async e=>{
      e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;const version=markdownRequest;
      try{await api('/images/'+encodeURIComponent(id),{method:'PUT',body:{expected_hash:row.hash,...Object.fromEntries(new FormData(e.target)),auto_memory:e.target.elements?.auto_memory?.checked}});toast('图片资料已保存');if(version===markdownRequest&&$('#modal').open)await openImage(id);}
      catch(e){if(version===markdownRequest&&$('#modal').open){$('#image-edit-status').textContent=e.message;button.disabled=false;}}
    };
    $('#image-retry').onclick=async e=>{
      e.target.disabled=true;const version=markdownRequest;
      try{await api('/images/'+encodeURIComponent(id)+'/retry',{method:'POST',body:{expected_hash:row.hash}});if(version===markdownRequest&&$('#modal').open)await openImage(id);}
      catch(e){toast(e.message);}
    };
    $$('#modal-content [data-image-revision]').forEach(b=>b.onclick=async()=>{
      if(!confirm('恢复选定修改前的版本？当前内容会保留为新的修订。'))return;
      b.disabled=true;const version=markdownRequest;
      try{await api('/images/'+encodeURIComponent(id)+'/restore',{method:'POST',body:{expected_hash:row.hash,revision:Number(b.dataset.imageRevision)}});if(version===markdownRequest&&$('#modal').open)await openImage(id);}
      catch(e){toast(e.message);b.disabled=false;}
    });
  }catch(e){if(request===markdownRequest&&$('#modal').open)modal('无法读取图片',`<p role="alert">${esc(e.message)}</p>`);}
}

async function editImageEvent(image,event){
  modal('关联经历','<p role="status">正在读取…</p>');const request=markdownRequest;
  let current;
  try{current=await api('/notes/'+encodeURIComponent(event.id));}
  catch(e){current={id:event.id,title:event.title,hash:null,body:''};}
  if(request!==markdownRequest||!$('#modal').open)return;
  modal('关联经历',`<p><strong>${esc(image.title)}</strong> → <strong>${esc(current.title)}</strong></p><p>${esc(current.body)}</p><form id="image-event-edit"><label>关系<select name="decision"><option value="confirm">属于这段经历</option><option value="exclude">不属于这段经历</option></select></label><label>原因<textarea name="reason" required maxlength="4000" rows="3" placeholder="例如：这张是香港旅行期间拍的餐食照"></textarea></label><button class="primary">保存关联</button><p id="image-event-status" role="status"></p></form>`);
  const version=markdownRequest;
  $('#image-event-edit').onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
    try{
      await api('/images/'+encodeURIComponent(image.id)+'/event',{method:'POST',body:{
        ...Object.fromEntries(new FormData(e.target)),event_id:current.id,expected_event_hash:current.hash,expected_hash:image.hash}});
      if(version===markdownRequest&&$('#modal').open)await openImage(image.id);
    }catch(e){if(version===markdownRequest&&$('#modal').open){$('#image-event-status').textContent=e.message;button.disabled=false;}}
  };
}
