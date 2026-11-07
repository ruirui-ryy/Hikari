import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function openSource('),source.indexOf('async function openDoc('));
function reader(api){
  const views=[],dialog={open:true};
  const context={api,markdownRequest:0,$:()=>dialog,
    esc:v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    modal(title,body){context.markdownRequest++;views.push({title,body});dialog.open=true}};
  vm.createContext(context);vm.runInContext(code,context);
  return {context,views,dialog};
}
test('memory source displays the actual read snapshot, UUID, version and historical-source caveat safely',async()=>{
  for(const current of [true,false]){
    const h=reader(async()=>({kind:'memory',current,version:'abc123def456789',snapshot:{id:'note-uuid'},text:'<script>old note</script>'}));
    await h.context.openSource('evidence');
    const body=h.views.at(-1).body;
    assert.match(body,/note-uuid/);assert.match(body,/abc123def456/);
    assert.match(body,/历史保存/);assert.match(body,/&lt;script&gt;/);
    assert(!body.includes('<script>'));
    assert.match(body,current?/与当前文件一致/:/当前文件已变化/);
  }
});
test('a late source fetch cannot reopen a closed dialog or replace another view',async()=>{
  for(const close of [true,false]){
    let resolve;
    const h=reader(()=>new Promise(done=>{resolve=done}));
    const pending=h.context.openSource('evidence');
    if(close)h.dialog.open=false;else h.context.modal('another','other');
    const count=h.views.length;
    resolve({kind:'memory',snapshot:{id:'old'},version:'hash',text:'old'});
    await pending;
    assert.equal(h.views.length,count);
    assert.equal(h.dialog.open,!close);
  }
});
