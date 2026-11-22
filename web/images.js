'use strict';
let imageRequest=0;
let imageBucket='',imageOffset=0;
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
function imageLibraryVisible(){
  return state.view==='library'&&state.librarySection==='images';
}
function imageCollections(buckets){
  if(!buckets.length)return '<p class="empty">图库还没有图片。</p>';
  const cards=buckets.map(({key,count})=>{
    const title=key==='unknown'?'其他照片':key.replace('-',' 年 ')+' 月';
    return `<button type="button" class="image-collection" data-image-bucket="${esc(key)}">
      <strong>${esc(title)}</strong><span>${count} 张 <span aria-hidden="true">›</span></span>
    </button>`;
  });
  return `<div class="image-collections">${cards.join('')}</div>`;
}
async function loadImages(){
  if(!imageLibraryVisible())return;
  const request=++imageRequest;
  $('#image-status').textContent='正在读取图库…';
  try{
    const q=$('#image-query').value.trim();
    const scope=$('#image-scope').value||'image',mode=$('#image-mode').value||'keyword';
    const data=q?{images:await api('/knowledge/search?'+new URLSearchParams({q,scope,mode})),issues:[]}:await api('/images?'+(imageBucket?new URLSearchParams({bucket:imageBucket,offset:imageOffset,limit:40}):'overview=true'));
    if(request!==imageRequest||!imageLibraryVisible())return;
    const count=q?`${data.images.length} 条结果`:`${data.total} 张图片`;
    $('#image-status').textContent=[count,...data.issues].join(' · ');
    $('#image-results').innerHTML=q?knowledgeResults(data.images):!imageBucket?imageCollections(data.buckets):
      `<div class="actions"><button id="image-back" class="secondary">返回收纳</button><span>${esc(imageBucket)} · ${imageOffset+1}–${Math.min(imageOffset+40,data.total)} / ${data.total}</span><button id="image-prev" class="secondary" ${imageOffset===0?'disabled':''}>上一页</button><button id="image-next" class="secondary" ${imageOffset+40>=data.total?'disabled':''}>下一页</button></div><div class="image-grid">${data.images.map(imageCard).join('')}</div>`;
    $$('[data-image-bucket]').forEach(b=>b.onclick=()=>{imageBucket=b.dataset.imageBucket;imageOffset=0;loadImages()});
    if(!q&&imageBucket){
      $('#image-back').onclick=()=>{imageBucket='';imageOffset=0;loadImages()};
      $('#image-prev').onclick=()=>{imageOffset=Math.max(0,imageOffset-40);loadImages()};
      $('#image-next').onclick=()=>{imageOffset+=40;loadImages()};
    }
    bindKnowledgeResults('#image-results');
  }catch(e){if(request===imageRequest&&imageLibraryVisible())$('#image-status').textContent=e.message;}
}
$('#image-search').onsubmit=e=>{e.preventDefault();imageBucket='';imageOffset=0;loadImages()};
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
    $('#image-upload-status').textContent=`已导入 ${completed} 张，其中 ${duplicates} 张为已有图片。识别进度可在图库查看。`;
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
      <details><summary>删除与忘记</summary><p>删除图库原图会保留文字资料和经历。彻底忘记会先列出相关内容。</p><div class="actions"><button id="image-delete-original" class="secondary" ${r.media_deleted?'disabled':''}>删除图库原图</button><button id="image-forget" class="secondary">彻底忘记</button></div></details>
      <details><summary>修订历史</summary>${r.history.map((h,i)=>`<p>${esc(h.at)} · ${esc(h.actor)} <button class="quiet" data-image-revision="${i}">恢复此修改前的版本</button></p>`).join('')||'<p>暂无修订</p>'}</details>
      <details><summary>完整 Markdown 与识别用量</summary><pre>${esc(row.markdown)}</pre></details>`);
    let eventRequest=0;const detailVersion=markdownRequest;
    $('#image-delete-original').onclick=()=>previewImageRemoval(id,'original');
    $('#image-forget').onclick=()=>previewImageRemoval(id,'forget');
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

async function previewImageRemoval(id,mode){
  modal('清理范围','<p role="status">正在计算…</p>');const request=markdownRequest;
  try{
    const p=await api('/images/'+encodeURIComponent(id)+'/removal?'+new URLSearchParams({mode}));
    if(request!==markdownRequest||!$('#modal').open)return;
    const list=(title,items)=>items.length?`<h3>${title}（${items.length}）</h3><ul>${items.map(x=>`<li>${esc(typeof x==='string'?x:x.title)}</li>`).join('')}</ul>`:'';
    modal(mode==='forget'?'彻底忘记这张照片':'删除图库原图',`<p><strong>${esc(p.image.title)}</strong></p><p>删除图库内 ${p.originals} 份原图及缩略图。导入来源文件保留。</p>${mode==='original'?'<p>文字资料、修订历史、经历和已有备份保留。</p>':
      `<p>清除这张照片的文字资料、修订历史、检索缓存和聊天引用快照。</p>${list('同时删除的记忆',p.memories)}${list('保留内容、调整关联或清除历史的记忆',p.updated_memories||[])}${list('同时删除的整段聊天',p.chats)}${list('调整关联并清除修订历史的其他照片',p.other_images)}${list('同时删除的生成笔记',p.generated)}${list('同时删除的临时备份',p.temporary_backups||[])}${list('同时删除的完整备份文件',p.backups)}${p.backups.length?'<p>以上备份文件会整份删除，包括其中的其他资料。</p>':''}`}
      <form id="image-removal-confirm">${mode==='forget'?'<label class="inline"><input name="confirmed" type="checkbox" required>确认清除以上内容</label>':''}<button class="primary">${mode==='forget'?'确认彻底忘记':'确认删除原图'}</button><button type="button" id="image-removal-cancel" class="secondary">返回照片</button><p id="image-removal-status" role="status"></p></form>`);
    const version=markdownRequest;
    $('#image-removal-cancel').onclick=()=>openImage(id);
    $('#image-removal-confirm').onsubmit=async e=>{
      e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
      try{
        await api('/images/'+encodeURIComponent(id)+'/removal',{method:'POST',body:{mode,token:p.token}});
        if(version!==markdownRequest||!$('#modal').open)return;
        if(mode==='original')await openImage(id);
        else{modal('已忘记','<p>照片及预览中列出的相关内容已清除。</p>');imageBucket='';imageOffset=0;}
        await loadImages();
      }catch(e){if(version===markdownRequest&&$('#modal').open){$('#image-removal-status').textContent=e.message;button.disabled=false;}}
    };
  }catch(e){if(request===markdownRequest&&$('#modal').open)modal('无法预览清理',`<p role="alert">${esc(e.message)}</p>`);}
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
