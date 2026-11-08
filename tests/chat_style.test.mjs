import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
test('settings load, save and default reset round-trip the style; failed saves preserve edits',async()=>{
  const form={elements:{chat_style:{value:'',focus(){}},api_key:{value:''},
    max_tools:{value:24},max_seconds:{value:300},secure_cookie:{type:'checkbox',checked:false}}};
  const reset={},status={},toasts=[],writes=[];
  let stored={chat_style:'像学习搭档',has_api_key:true},fail=false;
  const context={state:{},location:{protocol:'https:'},confirm:()=>true,
    $:s=>s==='#settings-form'?form:s==='#reset-chat-style'?reset:status,
    toast:s=>toasts.push(s),
    FormData:class {constructor(f){return Object.entries(f.elements).map(([k,v])=>[k,v.value??''])}},
    api:async(path,options)=>{
      assert.equal(path,'/settings');
      if(options){if(fail)throw Error('保存失败');writes.push(options.body);stored={...stored,...options.body}}
      return stored;
    }};
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('async function loadSettings()'),source.indexOf("$('#test-model').onclick")),context);
  await context.loadSettings();
  assert.equal(form.elements.chat_style.value,'像学习搭档');
  form.elements.chat_style.value='回答简短一点 <script>';
  await form.onsubmit({preventDefault(){},target:form});
  assert.equal(writes.at(-1).chat_style,'回答简短一点 <script>');
  assert.equal(form.elements.chat_style.value,stored.chat_style);
  reset.onclick();
  assert.equal(form.elements.chat_style.value,'');
  assert.equal(stored.chat_style,'回答简短一点 <script>');
  await form.onsubmit({preventDefault(){},target:form});
  assert.equal(stored.chat_style,'');
  form.elements.chat_style.value='未保存的修改';fail=true;
  await form.onsubmit({preventDefault(){},target:form});
  assert.equal(form.elements.chat_style.value,'未保存的修改');
  assert.equal(stored.chat_style,'');assert.equal(toasts.at(-1),'保存失败');
});
