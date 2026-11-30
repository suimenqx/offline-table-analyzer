import { it } from 'node:test';
import assert from 'node:assert/strict';
import { loadModules } from '../helpers/load-modules.mjs';
import { createDOMSandbox } from '../mocks/dom.js';

it('keeps the latest JOIN statistics when background requests finish out of order', async t => {
  const dom = createDOMSandbox();
  const {OTA} = loadModules(['join-editor'], {document:dom.document});
  const {JoinEditor} = OTA.require('join-editor');
  const {Joiner} = OTA.require('joiner');
  const {TableBuilder} = OTA.require('table-builder');
  const {TableRegistry} = OTA.require('table-registry');
  const requests = [];
  const projections = [];
  const sample = dom.getElementById('jeSample');
  sample.replaceChildren = child => { sample.children = [child]; };
  t.mock.method(TableBuilder, 'buildJoinSample', projected => {
    projections.push(projected);
    return dom.document.createElement('table');
  });
  t.mock.method(TableRegistry, 'isBackground', () => true);
  t.mock.method(TableRegistry, 'inspectJoin', config => new Promise(resolve => requests.push({config,resolve})));

  const tables = [
    {name:'Orders',headers:['id','sku'],rows:[['1','A'],['2','B']]},
    {name:'Customers',headers:['id','sku'],rows:[['3','A'],['4','C']]},
  ];
  const finish = index => {
    const {config,resolve} = requests[index];
    resolve(Joiner.inspect(tables,config,[],[],{samples:true}));
  };

  dom.getElementById('jeLeftTable').value = 'Orders';
  dom.getElementById('jeRightTable').value = 'Customers';
  dom.getElementById('jeType').value = 'inner';
  JoinEditor.state.rels = [{l:'id', r:'id'}];
  const older = JoinEditor.updatePreview();
  JoinEditor.state.rels = [{l:'sku', r:'sku'}];
  const pending = JoinEditor.updatePreview();
  dom.getElementById('jeType').value = 'full';
  JoinEditor.state.order = [{side:'l', col:'sku', alias:'Order SKU'}];
  await JoinEditor.updatePreview();
  assert.equal(requests.length, 2);

  finish(1);
  await pending;
  const panel = dom.getElementById('jePreview');
  assert.match(panel.innerHTML, /输出行数<\/dt><dd>3<\/dd>/);
  assert.deepEqual(projections.at(-1).headers,['Order SKU']);
  const current = panel.innerHTML;
  finish(0);
  await older;
  assert.equal(panel.innerHTML, current);

  dom.getElementById('jeType').value = 'anti';
  await JoinEditor.updatePreview();
  assert.equal(requests.length, 2);
  assert.match(panel.innerHTML, /输出行数<\/dt><dd>1<\/dd>/);
  assert.deepEqual(projections.at(-1).rows.map(row => row.cells),[['B']]);
});

it('retries an unsuccessful inspection for the same draft', async t => {
  const dom = createDOMSandbox();
  const {OTA} = loadModules(['join-editor'],{document:dom.document});
  const {JoinEditor} = OTA.require('join-editor');
  const {TableRegistry} = OTA.require('table-registry');
  const {Joiner} = OTA.require('joiner');
  t.mock.method(TableRegistry,'isBackground',()=>true);
  let attempts = 0;
  t.mock.method(TableRegistry,'inspectJoin',async cfg => {
    if(++attempts === 1) throw new Error('Temporary failure');
    const tables = ['Orders','Customers'].map(name=>({name,headers:['id'],rows:[['1']]}));
    return Joiner.inspect(tables,cfg,[],[],{samples:true});
  });
  JoinEditor.init();
  dom.getElementById('jeLeftTable').value = 'Orders';
  dom.getElementById('jeRightTable').value = 'Customers';
  dom.getElementById('jeType').value = 'left';
  JoinEditor.state.rels = [{l:'id',r:'id'}];
  await JoinEditor.updatePreview();
  const retry = dom.getElementById('jeRetry');
  assert.equal(retry.hidden,false);
  retry.onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,2);
  assert.equal(retry.hidden,true);
  assert.match(dom.getElementById('jePreview').innerHTML,/输出行数<\/dt><dd>1<\/dd>/);
});
