import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function openSource('),source.indexOf('async function ',source.indexOf('async function openDoc(')+1));
for(const extension of ['pdf','pptx','PPTX']){
  test(extension+' opens library document and current citation in the shared reader',async()=>{
    const opened=[];
    const context={api:async()=>({id:'doc',doc:'doc',path:'course/slides.'+extension,version:'hash',position:2,current:true}),
      modal(){},markdownRequest:0,$:()=>({open:true}),esc:String,
      location:{assign:url=>opened.push(url)},pdfURL:(doc,version,page)=>[doc,version,page].join(':')};
    vm.createContext(context);vm.runInContext(code,context);
    await context.openDoc('doc');await context.openSource('evidence');
    assert.deepEqual(opened,['doc:hash:1','doc:hash:2']);
  });
}
test('historical slide citation retains excerpt and never opens new slide version',async()=>{
  const views=[];
  const context={api:async()=>({doc:'doc',path:'slides.pptx',version:'old',position:2,current:false,text:'old excerpt',label:'Slide 2'}),
    modal:(title,body)=>views.push(body),markdownRequest:0,$:()=>({open:true}),esc:String,
    location:{assign(){assert.fail('stale citation navigated')}}};
  vm.createContext(context);vm.runInContext(code,context);
  await context.openSource('evidence');
  assert.match(views.at(-1),/old excerpt/);assert.match(views.at(-1),/原件已变化/);
});
