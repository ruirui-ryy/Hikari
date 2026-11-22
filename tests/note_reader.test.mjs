import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../web/notes.js',import.meta.url),'utf8');
function reader(api){
  const nodes={},views=[];
  const context={api,state:{view:'chat'},URLSearchParams,crypto:{randomUUID:()=> 'request-uuid-001'},markdownRequest:0,esc:s=>String(s??'').replaceAll('<','&lt;'),markdown:t=>'rendered:'+t,
    $:s=>nodes[s]??=(s==='#modal'?{open:true,classList:{add(){}}}:{}),$$:()=>[],
    modal(title,body){context.markdownRequest++;context.$('#modal').open=true;views.push({title,body})}};
  vm.createContext(context);vm.runInContext(code,context);
  return {context,nodes,views};
}

test('preparing a correction opens the collapsed writing panel and focuses its title',async()=>{
  const h=reader(async()=>({hash:'support-version'}));
  h.context.state.view='memory';
  h.context.$('#modal').close=()=>{h.context.$('#modal').open=false};
  h.context.$('#note-write-title').focus=()=>assert(h.context.$('#note-write-panel').open);
  const row=note('existing');
  row.hash='read-version';
  row.relations=[{type:'supports',target:'dependent'}];
  await h.context.prepareNoteWrite(row,'corrects');
  assert.equal(h.context.$('#note-write-panel').open,true);
  assert.match(h.context.$('#note-write-reference').textContent,/纠正：existing/);
});
const note=id=>({id,title:id,body:'完整正文',markdown:'---\n元信息\n---\n完整正文',
  status:{nature:'inference',successors:[],review_hints:[],issues:[]},
  relations:[{type:'derived_from',target:'source-id',reason:'<script>unsafe</script>'}],sources:[]});
test('note reader displays full Markdown, inference and relation IDs safely',async()=>{
  const h=reader(async path=>{assert.equal(path,'/notes/id');return note('id')});
  await h.context.openNote('id');
  assert.match(h.views.at(-1).body,/推测/);
  assert.match(h.views.at(-1).body,/data-related-note="source-id"/);
  assert.match(h.views.at(-1).body,/&lt;script>/);
  assert.match(h.views.at(-1).body,/元信息/);
});
test('late note response cannot replace another reader or reopen a closed dialog',async()=>{
  for(const action of ['close','another']){
    let resolve;const h=reader(()=>new Promise(done=>resolve=done));
    const pending=h.context.openNote('id');
    if(action==='close')h.context.$('#modal').open=false;
    else h.context.modal('another','other document');
    resolve(note('id'));await pending;
    assert(!h.views.some(v=>v.title==='id'));
  }
});
test('failed note read displays an error without keeping the previous body',async()=>{
  const h=reader(async()=>{throw Error('ID 不存在或歧义')});
  await h.context.openNote('missing');
  assert.equal(h.views.at(-1).title,'无法读取记忆');
  assert.match(h.views.at(-1).body,/ID 不存在或歧义/);
});

test('write uses an object body and retries the frozen request after form edits',async()=>{
  const calls=[];
  const h=reader(async(path,options)=>{
    calls.push({path,options});return {ids:{note:'new-id'},duplicate:calls.length>1};
  });
  for(const [id,value] of Object.entries({'title':'title','body':'body','type':'episodic','nature':'user_statement','source':'fictional','reason':''}))
    h.context.$('#note-write-'+id).value=value;
  await h.context.$('#note-write').onsubmit({preventDefault(){}});
  h.context.$('#note-write-body').value='unsent edits';
  await h.context.$('#note-write-retry').onclick();
  assert.equal(calls.length,2);
  assert.equal(calls[0].path,'/notes');
  assert.equal(typeof calls[0].options.body,'object');
  assert.deepEqual(calls[0].options.body,calls[1].options.body);
  assert.equal(calls[1].options.body.entries[0].body,'body');
  assert.match(h.context.$('#note-write-status').textContent,/未重复写入/);
});

test('event dates are written as entered and an inverted range keeps the form',async()=>{
  const calls=[];const h=reader(async(path,options)=>{calls.push(options.body);return {ids:{note:'trip'}}});
  for(const [id,value] of Object.entries({title:'香港旅行',body:'旅行经历',type:'episodic',nature:'user_statement',source:'手工录入',reason:'',from:'2025-05-01',until:'2025-05-06'}))h.context.$('#note-write-'+id).value=value;
  await h.context.$('#note-write').onsubmit({preventDefault(){}});
  assert.equal(calls[0].entries[0].valid_from,'2025-05-01');
  assert.equal(calls[0].entries[0].valid_until,'2025-05-06');
  h.context.$('#note-write-until').value='2025-04-30';
  await h.context.$('#note-write').onsubmit({preventDefault(){}});
  assert.equal(calls.length,1);
  assert.match(h.context.$('#note-write-status').textContent,/结束日期/);
});
