import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../web/pdf.js',import.meta.url),'utf8');
const boot=source.slice(source.indexOf('async function boot(){'),source.indexOf("window.addEventListener('pagehide'"));
function reader(extension,states){
  const elements=new Map(),messages=[],requests=[],loads=[];
  const $=id=>{if(!elements.has(id))elements.set(id,{hidden:true,setAttribute(){}});return elements.get(id)};
  const context={$,params:new URLSearchParams({doc:'doc',version:'hash',page:'2'}),document:{querySelector:()=>({})},
    URLSearchParams,Date,Math,Number,Error,setTimeout:callback=>callback(),message:text=>messages.push(text),render:async()=>{},
    fetch:async(url,options)=>{
      requests.push({url,options});
      if(url.endsWith('/content'))return new Response(JSON.stringify({path:'deck.'+extension,version:'hash'}));
      return states.shift();
    },getDocument:options=>{loads.push(options);return {promise:Promise.resolve({numPages:3})}}};
  vm.createContext(context);vm.runInContext(boot,context);
  return {context,elements,messages,requests,loads};
}
test('PPTX waits for preview, preserves slide 2 and keeps original download separate',async()=>{
  const h=reader('PPTX',[new Response('{"status":"processing"}'),new Response('{"status":"ready"}')]);
  await h.context.boot();
  assert.equal(h.loads[0].url,'/api/documents/doc/preview?version=hash');
  assert.equal(h.context.page,2);
  assert.equal(h.elements.get('download').href,'/api/documents/doc/file?version=hash');
  assert.equal(h.requests[1].options.headers['X-Hikari'],'1');
});
test('dependency failure and expired login remain visible with original download',async()=>{
  for(const [status,detail] of [[503,'无法生成幻灯片预览。请确认主机 PowerPoint。'],[401,'登录已过期']]){
    const h=reader('pptx',[new Response(JSON.stringify({detail}),{status})]);
    await h.context.boot();
    assert.equal(h.loads.length,0);
    assert.match(h.messages.at(-1),status===401?/登录已过期/:/PowerPoint/);
    assert.equal(h.elements.get('download').hidden,false);
  }
});
test('PDF keeps original PDF route without starting Office conversion',async()=>{
  const h=reader('pdf',[]);await h.context.boot();
  assert.equal(h.requests.length,1);
  assert.equal(h.loads[0].url,'/api/documents/doc/file?version=hash');
});
