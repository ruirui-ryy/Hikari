import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const html=await readFile(new URL('../web/index.html', import.meta.url),'utf8');
const app=await readFile(new URL('../web/app.js', import.meta.url),'utf8');
const handler=app.match(/\$\('#composer'\)\.onsubmit=[\s\S]*?\n};/)[0];

test('composer sends effort and reuses request identity only for the same mode',async()=>{
  const options=html.match(/<select id="effort"[^>]*>(.*?)<\/select>/)[1];
  assert.deepEqual([...options.matchAll(/value="([^"]*)"/g)].map(option=>option[1]),['','direct','low','high']);
  const fields={'#composer':{},'#prompt':{value:'问题'},'#effort':{value:'low'},'#send':{}};
  const pending=new Map(),sent=[];
  let next=0,fail=true;
  vm.runInNewContext(handler,{
    $:key=>fields[key],state:{chat:'a'},document:{body:{}},window:{scrollTo(){}},
    sessionStorage:{getItem:key=>pending.get(key),setItem:(key,value)=>pending.set(key,value),
      removeItem:key=>pending.delete(key)},
    crypto:{randomUUID:()=>String(++next)},toast(){},loadChats(){},loadChat(){},
    api:async (_url,{body})=>{sent.push(body);if(fail)throw Error('connection');},
  });
  const submit=()=>fields['#composer'].onsubmit({preventDefault(){}});
  await submit();
  await submit();
  fields['#effort'].value='high';
  fail=false;
  await submit();
  assert.deepEqual(sent.map(({effort,request_id})=>[effort,request_id]),[['low','1'],['low','1'],['high','2']]);
  assert.equal(pending.size,0);
});
