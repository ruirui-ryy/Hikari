import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8');
const app=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
const script=await readFile(new URL('../web/work.js',import.meta.url),'utf8');

test('effort is confined to the independent work mode',()=>{
  const chat=html.match(/<form id="composer".*?<\/form>/s)[0];
  const form=html.match(/<form id="work-form".*?<\/form>/s)[0];
  assert(!chat.includes('effort'));
  assert.deepEqual([...form.matchAll(/name="effort"[^>]*value="([^"]+)"/g)].map(match=>match[1]),['direct','low','high']);
  assert.match(html,/data-view="work"/);
  assert.match(app,/view==='work'\)await openWork\(\)/);
});

test('node graph preserves parent branches and escapes the displayed summary',()=>{
  const nodes={
    root:{id:'n0',label:'初始方案'},
    first:{id:'n1',label:'核对证据',summary:'<script>示例</script>'},
    second:{id:'n2',label:'验证做法'},
    depth:{id:'n3',label:'第 1 次修订'},
  };
  const context=vm.createContext({
    $:()=>({}), esc:value=>String(value).replaceAll('<','&lt;').replaceAll('>','&gt;'),
    nodes, children:new Map([['n0',[nodes.first,nodes.second]],['n2',[nodes.depth]]]),
    task:{best_node:'n1',deepen_node:'n2',status:'completed'},
  });
  vm.runInContext(script,context);
  const graph=vm.runInContext("workBranch(nodes.root,children,task,'n3')",context);
  assert.match(graph,/data-work-node="n1"[\s\S]*?最终交付/);
  assert.match(graph,/data-work-node="n2"[\s\S]*?深挖方向[\s\S]*?<ul>[\s\S]*?data-work-node="n3"\s+aria-pressed="true"/);
  assert(graph.includes('&lt;script&gt;示例'));
  assert(!graph.includes('<script>'));
});
