'use strict';
let imageRequest=0;
const imageStates={pending:'等待闲置识别',complete:'已完成本地识别',failed:'识别未完成，可重试'};
function imageCard(row){
  return `<article class="image-card"><button class="image-open" data-image="${esc(row.id)}">${row.original_available?`<img loading="lazy" src="/api/images/${encodeURIComponent(row.id)}/preview" alt="${esc(row.title)}">`:'<span class="image-missing">原件缺失或变化</span>'}<strong>${esc(row.title)}</strong></button><p>${esc(imageStates[row.vision.state]||row.vision.state)}</p><p>${esc(row.vision.observations||'画面描述尚未生成；可先按文件名、拍摄信息及用户说明搜索。')}</p>${row.reason?`<small>${esc(row.reason)}</small>`:''}${row.issue?`<p class="notice">${esc(row.issue)}</p>`:''}</article>`;
}
async function loadImages(){
  const request=++imageRequest;
  $('#image-status').textContent='正在读取图库…';
  try{
    const q=$('#image-query').value.trim();
    const data=q?{images:await api('/images/search?'+new URLSearchParams({q})),issues:[]}:await api('/images');
    if(request!==imageRequest||state.view!=='images')return;
    $('#image-status').textContent=`${data.images.length} 张${q?'匹配图片（尚不表示属于你的经历）':''}。${data.issues.join('；')}`;
    $('#image-results').innerHTML=data.images.map(imageCard).join('')||'<p class="empty">暂无图片。可导入图片，或更换关键词。</p>';
    $$('#image-results [data-image]').forEach(b=>b.onclick=()=>openImage(b.dataset.image));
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
    const r=row.record,v=r.vision;
    modal(row.title,`${row.original_available?`<img class="image-detail" src="/api/images/${encodeURIComponent(id)}/preview" alt="${esc(row.title)}"><a class="secondary" href="/api/images/${encodeURIComponent(id)}/file" target="_blank" rel="noopener">打开图库原件</a>`:`<p class="notice">${esc(row.issue)}</p>`}
      <p>${esc(imageStates[v.state])}${v.error?' · '+esc(v.error):''}</p>
      <h3>拍摄信息（文件记载，非真实性保证）</h3><pre>${esc(JSON.stringify(r.capture,null,2))}</pre>
      <h3>模型画面描述（未人工核验）</h3><p>${esc(v.observations||'尚无描述')}</p>
      <h3>图片文字（识别结果可能有误）</h3><pre>${esc(v.ocr||'未识别到文字或尚未识别')}</pre>
      <h3>模型推测（待核实）</h3><p>${esc(v.hypotheses||'未记录')}</p>
      <form id="image-edit"><label>标题<input name="title" required maxlength="200" value="${esc(r.title)}"></label><label>用户说明<textarea name="user_notes" maxlength="16000" rows="4">${esc(r.user_notes)}</textarea></label><p class="muted">这里记录你明确提供的说明；模型不会覆盖。此阶段不会自动创建旅行记忆。</p><button class="primary">保存修改</button><p id="image-edit-status" role="status"></p></form>
      <div class="actions"><button id="image-retry" class="secondary" ${row.original_available?'':'disabled'}>重新排队识别</button></div>
      <details><summary>修订历史（恢复前会核对当前版本）</summary>${r.history.map((h,i)=>`<p>${esc(h.at)} · ${esc(h.actor)} <button class="quiet" data-image-revision="${i}">恢复此修改前的版本</button></p>`).join('')||'<p>暂无修订</p>'}</details>
      <details><summary>完整 Markdown 与识别用量</summary><pre>${esc(row.markdown)}</pre></details>`);
    $('#image-edit').onsubmit=async e=>{
      e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;const version=markdownRequest;
      try{await api('/images/'+encodeURIComponent(id),{method:'PUT',body:{expected_hash:row.hash,...Object.fromEntries(new FormData(e.target))}});toast('图片资料已保存');if(version===markdownRequest&&$('#modal').open)await openImage(id);}
      catch(e){if(version===markdownRequest&&$('#modal').open){$('#image-edit-status').textContent=e.message;button.disabled=false;}}
    };
    $('#image-retry').onclick=async e=>{
      if(!confirm('重新识别会增加一次本地模型调用，旧结果保留在修订历史。用户说明不变。'))return;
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
