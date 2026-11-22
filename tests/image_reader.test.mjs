import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../web/images.js',import.meta.url),'utf8');
function harness(api){
  const nodes={},views=[];
  const context={api,URLSearchParams,state:{view:'library',librarySection:'images'},markdownRequest:0,
    esc:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    toast(){},confirm:()=>true,bindKnowledgeResults(){},knowledgeResults:rows=>rows.map(r=>r.title).join(','),
    FormData:class{constructor(form){this.fields=Object.entries(form.fields)}[Symbol.iterator](){return this.fields[Symbol.iterator]()}},
    $:s=>nodes[s]??=(s==='#modal'?{open:true}:{}),$$:()=>[],
    modal(title,body){context.markdownRequest++;context.$('#modal').open=true;views.push({title,body})}};
  vm.createContext(context);vm.runInContext(code,context);
  return {context,nodes,views};
}
function image(){return {id:'image-id',title:'<script>title</script>',hash:'current-hash',original_available:true,
  vision:{state:'complete'},markdown:'source',record:{title:'photo',capture:{datetime_original:'2025-11-08T14:39:30'},user_notes:'朋友发来的',history:[],
    vision:{state:'complete',observations:'海港',ocr:'天星小輪',hypotheses:'疑似香港'}}};}

test('image details separate file claims, model observations, OCR, guesses and user notes',async()=>{
  const h=harness(async()=>image());await h.context.openImage('image-id');
  const body=h.views.at(-1).body;
  for(const text of ['拍摄信息','画面描述','图片文字','推测','朋友发来的'])assert(body.includes(text));
  assert(body.includes('天星小輪'));
  assert(body.includes('2025-11-08 14:39:30'));
  assert(!body.includes('datetime_original'));
  assert(!body.includes('<script>'));
});

test('late image read cannot replace another modal or reopen a closed one',async()=>{
  for(const action of ['close','another']){
    let resolve;const h=harness(()=>new Promise(done=>resolve=done));
    const pending=h.context.openImage('image-id');
    if(action==='close')h.context.$('#modal').open=false;
    else h.context.modal('other','other');
    resolve(image());await pending;
    assert(!h.views.some(v=>v.title==='<script>title</script>'));
  }
});

test('save freezes read hash, preserves inputs on conflict and never reopens after navigation',async()=>{
  for(const outcome of ['closed','conflict']){
    let resolve,reject;const calls=[];
    const h=harness(async(path,options)=>{
      calls.push({path,options});if(!options)return image();
      return new Promise((done,fail)=>{resolve=done;reject=fail});
    });
    await h.context.openImage('image-id');const count=h.views.length;
    const button={};const form={fields:{title:'edited',user_notes:'unsaved note'},querySelector:()=>button};
    const pending=h.context.$('#image-edit').onsubmit({preventDefault(){},target:form});
    assert.equal(calls[1].options.body.expected_hash,'current-hash');
    if(outcome==='closed'){h.context.$('#modal').open=false;resolve({});}
    else reject(Error('version conflict'));
    await pending;
    assert.equal(h.views.length,count);
    assert.equal(form.fields.user_notes,'unsaved note');
    if(outcome==='conflict')assert.match(h.context.$('#image-edit-status').textContent,/conflict/);
  }
});

test('a late gallery search does not replace results after switching to documents',async()=>{
  let resolve;const h=harness(()=>new Promise(done=>resolve=done));
  h.context.$('#image-query').value='香港';
  h.context.$('#image-results').innerHTML='keep';
  const pending=h.context.loadImages();h.context.state.librarySection='documents';resolve([image()]);await pending;
  assert.equal(h.context.$('#image-results').innerHTML,'keep');
});

test('event search response cannot replace a newly opened reader',async()=>{
  let resolve;const h=harness(async path=>path.startsWith('/events/')?new Promise(done=>resolve=done):image());
  await h.context.openImage('image-id');
  h.context.$('#image-event-query').value='香港';
  h.context.$('#image-event-results').innerHTML='keep';
  const pending=h.context.$('#image-event-search').onsubmit({preventDefault(){}});
  h.context.modal('another','another');
  resolve([{id:'trip',title:'old trip',body:'old'}]);await pending;
  assert.equal(h.context.$('#image-event-results').innerHTML,'keep');
});

test('event write preserves selected versions and conflict reason text',async()=>{
  const calls=[];const h=harness(async(path,options)=>{
    calls.push({path,options});
    if(!options)return {id:'trip',title:'香港旅行',hash:'event-hash',body:'trip'};
    throw Error('version conflict');
  });
  await h.context.editImageEvent({id:'photo',title:'meal',hash:'image-hash'},{id:'trip',title:'trip'});
  const button={},form={fields:{decision:'exclude',reason:'朋友发来的'},querySelector:()=>button};
  await h.context.$('#image-event-edit').onsubmit({preventDefault(){},target:form});
  assert.equal(calls[1].options.body.expected_hash,'image-hash');
  assert.equal(calls[1].options.body.expected_event_hash,'event-hash');
  assert.equal(calls[1].options.body.decision,'exclude');
  assert.match(h.context.$('#image-event-status').textContent,/conflict/);
  assert.equal(form.fields.reason,'朋友发来的');
});

test('organization questions expose a choice and explicit retry does not reopen a closed reader',async()=>{
  let resolve;const row=image();row.record.organization={state:'questions',questions:[{event_id:'trip',reason:'这是香港旅行的照片吗？'}]};
  const h=harness(async(path,options)=>options?new Promise(done=>resolve=done):row);
  await h.context.openImage('image-id');
  assert(h.views.at(-1).body.includes('待补充'));
  assert(h.views.at(-1).body.includes('data-organize-event="trip"'));
  assert(h.views.at(-1).body.includes('允许自动整理经历'));
  const before=h.views.length;
  const pending=h.context.$('#image-organize').onclick({target:{}});
  h.context.$('#modal').open=false;resolve({});await pending;
  assert.equal(h.views.length,before);
});

test('gallery starts with month collections and fetches only a selected page',async()=>{
  const paths=[];
  const h=harness(async path=>{paths.push(path);return path.includes('overview=')?
    {total:2000,buckets:[{key:'2025-05',count:90}],issues:[]}:
    {total:90,images:[{...image(),vision:{state:'complete'}}],issues:[]}});
  h.context.$('#image-query').value='';
  await h.context.loadImages();
  assert.equal(paths[0],'/images?overview=true');
  assert.match(h.context.$('#image-results').innerHTML,/2025 年 05 月/);
  assert(!h.context.$('#image-results').innerHTML.includes('<img'));
  vm.runInContext("imageBucket='2025-05';imageOffset=40",h.context);
  await h.context.loadImages();
  assert.match(paths[1],/bucket=2025-05&offset=40&limit=40/);
  assert.match(h.context.$('#image-results').innerHTML,/41–80/);
  await h.context.$('#image-back').onclick();
  assert.equal(paths.at(-1),'/images?overview=true');
});

function removalPreview(){return {image:{title:'photo'},originals:1,token:'scope-version',
  memories:[{title:'trip'}],chats:[{title:'discussion'}],other_images:[],backups:['old.zip'],generated:[]};}

test('forget requires an impact preview and a late preview cannot replace another modal',async()=>{
  let resolve;const h=harness(()=>new Promise(done=>resolve=done));
  const pending=h.context.previewImageRemoval('photo','forget');
  h.context.modal('other','keep');resolve(removalPreview());await pending;
  assert.equal(h.views.at(-1).body,'keep');
  const ready=harness(async()=>removalPreview());
  await ready.context.previewImageRemoval('photo','forget');
  const body=ready.views.at(-1).body;
  for(const text of ['trip','discussion','old.zip','整份删除','type="checkbox" required'])assert(body.includes(text));
});

test('removal submits the frozen scope and preserves errors without reopening',async()=>{
  for(const outcome of ['conflict','closed']){
    let resolve,reject;const calls=[];
    const h=harness(async(path,options)=>{
      calls.push({path,options});if(!options)return removalPreview();
      return new Promise((done,fail)=>{resolve=done;reject=fail});
    });
    await h.context.previewImageRemoval('photo','forget');
    const count=h.views.length,button={};
    const pending=h.context.$('#image-removal-confirm').onsubmit({preventDefault(){},target:{querySelector:()=>button}});
    assert.equal(calls[1].options.body.token,'scope-version');
    assert.equal(calls[1].options.body.mode,'forget');
    if(outcome==='closed'){h.context.$('#modal').open=false;resolve({ok:true})}
    else reject(Error('请重新预览'));
    await pending;
    assert.equal(h.views.length,count);
    if(outcome==='conflict')assert.match(h.context.$('#image-removal-status').textContent,/重新预览/);
  }
});
