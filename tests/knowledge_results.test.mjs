import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../web/knowledge.js',import.meta.url),'utf8');
test('mixed search groups confirmed photos first and escapes memory titles',()=>{
  const context={esc:s=>String(s).replaceAll('<','&lt;'),noteStatus:()=>'',imageCard:h=>h.title};
  vm.createContext(context);vm.runInContext(code,context);
  const rendered=context.knowledgeResults([
    {id:'guess',kind:'image',group:'possible',title:'possible photo'},
    {id:'trip',kind:'memory',group:'memory',title:'<script>trip</script>',status:{}},
    {id:'photo',kind:'image',group:'confirmed',title:'confirmed photo'}]);
  assert(rendered.indexOf('confirmed photo')<rendered.indexOf('possible photo'));
  assert(rendered.includes('已关联照片')&&rendered.includes('可能相关'));
  assert(!rendered.includes('<script>'));
  assert(rendered.includes('data-note="trip"'));
});
