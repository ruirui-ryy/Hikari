import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../web/images.js',import.meta.url),'utf8');
function harness(api){
  const nodes={},views=[];
  const context={api,URLSearchParams,state:{view:'images'},markdownRequest:0,
    esc:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    toast(){},confirm:()=>true,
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

test('a late gallery search does not replace results after leaving the view',async()=>{
  let resolve;const h=harness(()=>new Promise(done=>resolve=done));
  h.context.$('#image-query').value='香港';
  h.context.$('#image-results').innerHTML='keep';
  const pending=h.context.loadImages();h.context.state.view='chat';resolve([image()]);await pending;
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
