import {readFile} from 'node:fs/promises';
import {createLargeTableData} from '../tests/helpers/large-data.mjs';
import {test,expect} from '@playwright/test';
import {readSheet} from 'read-excel-file/node';

const data={
  Orders:[{order:'A1',cid:'C1',amount:20},{order:'A2',cid:'C2',amount:30}],
  Customers:[{cid:'C1',name:'Alice',rid:'R1'},{cid:'C2',name:'Bob',rid:'R2'}],
  Regions:[{rid:'R1',city:'杭州',sid:'S1'},{rid:'R2',city:'南京',sid:'S2'}],
  Staff:[{sid:'S1',owner:'Li'},{sid:'S2',owner:'Wang'}]
};
const head=(page,table,field)=>page.locator('table[data-table-name="'+table+'"] [data-filter-column="'+field+'"]');
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function setup(page){
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify(data));
  await page.locator('#parseBtn').click();
  await button(page,'新建关联').click();
  await expect(page.getByRole('button',{name:'关联其他表',exact:true})).toHaveCount(0);
  await head(page,'Orders','order').click();
}
async function link(page,source,field,key){
  await head(page,source,field).click();
  const editor=page.locator('#joinModal');
  await expect(editor).toBeVisible({timeout:2500});
  await expect(editor.getByText(/按来源全量记录关联/)).toBeVisible();
  await editor.locator('.je-rel-l').selectOption(key);
  await editor.locator('.je-rel-r').selectOption(key);
  await editor.locator('#jeAccept').click();
  await expect(editor).toBeHidden();
}
test('四表连续选列、撤销重做、一次保存和 Excel 回读',async ({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await link(page,'Regions','city','rid');
  await link(page,'Staff','owner','sid');
  const draft=page.locator('#joinDraft');
  await expect(draft.locator('tbody')).toContainText('Li');
  await page.keyboard.press('Control+z');
  await expect(draft.locator('tbody')).not.toContainText('Li');
  await page.keyboard.press('Control+y');
  await expect(draft.locator('tbody')).toContainText('Li');
  await head(page,'Orders','amount').click();
  await expect(draft.locator('tbody')).toContainText('20');
  await draft.locator('#draftDone').click();
  await expect(draft).toBeHidden();
  await page.reload();
  const saved=page.locator('table[data-table-name^="JOIN:"]');
  await expect(saved).toHaveCount(1);
  await expect(saved.locator('tbody tr').first().locator('td')).toHaveText(['A1','Alice','杭州','Li','20']);
  const downloading=page.waitForEvent('download');
  await button(page,'导出此结果').click();
  const rows=await readSheet(await (await downloading).path());
  expect(rows[1].map(String)).toEqual(['A1','Alice','杭州','Li','20']);
  await button(page,'添加字段').click();
  await head(page,'Customers','name').click();
  await expect(draft.locator('tbody')).not.toContainText('Alice');
  await page.locator('#draftUndo').click();
  await expect(draft.locator('tbody')).toContainText('Alice');
});
test('不同工程的草稿隔离，导出需明确选择已保存结果',async ({page})=>{
  await setup(page);
  const draft=page.locator('#joinDraft');
  await head(page,'Orders','amount').click();
  await page.keyboard.press('Control+z');
  await expect(draft.locator('tbody')).not.toContainText('20');
  await page.keyboard.press('Control+Shift+z');
  await expect(draft.locator('tbody')).toContainText('20');
  const dialog=page.waitForEvent('dialog',{timeout:2500});
  const exp=page.locator('#exportPrevBtn').click();
  const warning=await dialog;
  expect(warning.message()).toContain('不包含');
  await warning.dismiss();await exp;
  await page.locator('#addTabBtn').click();
  await expect(draft).toBeHidden();
  await page.locator('.doc-tab').first().click();
  await expect(draft.locator('tbody')).toContainText('20');
});

test('取消第三表保留上一步，撤销首个关联后还能重做',async ({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await head(page,'Regions','city').click();
  await expect(page.locator('.je-rel-l option[value="rid"]')).toHaveText(/Customers.rid/);
  await page.locator('#jeCancel').click();
  const draft=page.locator('#joinDraft');
  await expect(draft.locator('tbody')).toContainText('Alice');
  await draft.locator('#draftUndo').click();
  await expect(draft.locator('tbody')).not.toContainText('Alice');
  await draft.locator('#draftRedo').click();
  await expect(draft.locator('tbody')).toContainText('Alice');
  await link(page,'Regions','city','rid');
  await expect(draft.locator('#draftRelations')).toBeVisible();
  await expect(draft.locator('#draftRelations')).toHaveText('Orders → Customers → Regions');
  await draft.locator('#draftSettings').click();
  await page.locator('#jeName').fill('不保存');
  await page.locator('#jeCancel').click();
  await expect(draft.locator('#draftTitle')).not.toHaveText('不保存');
  await expect(draft.locator('tbody')).toContainText('杭州');
});

test('后台大表连续关联、重复匹配提示与宽表搜索',async ({page,context})=>{
  test.setTimeout(90000);
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  const text = createLargeTableData({rows:2200,columns:120}).text+
    '\n\ntable-data Details\nvalidflag Label Value\n1 Label1_a Alpha';
  await page.evaluate(value=>navigator.clipboard.writeText(value),text);
  await page.locator('#rawInput').press('Control+V');
  await page.locator('#parseBtn').click();
  await expect(page.locator('#previewTableSelect')).toHaveValue('Wide');
  expect(await page.evaluate(()=>OTA.require('table-registry').TableRegistry.isBackground())).toBe(true);
  await button(page,'新建关联').click();
  await page.locator('#draftAdd').click();
  const source=page.locator('#draftSource');
  await source.selectOption('Wide');
  await page.locator('#draftFields').getByText('再显示 20 个字段').click();
  await expect(page.locator('#draftFields button')).toHaveCount(120);
  await page.locator('#draftSearch').fill('F119');
  await expect(page.locator('#draftFields button')).toHaveText('F119');
  await page.locator('#draftFields button').click();
  for(const [table,col,key] of [['Lookup','Label','Bucket'],['Details','Value','Label']]){
    if(await source.isHidden()) await page.locator('#draftAdd').click();
    await source.selectOption(table);
    await page.locator('#draftFields').getByText(col,{exact:true}).click();
    await page.locator('.je-rel-l').selectOption(key);
    await page.locator('.je-rel-r').selectOption(key);
    await page.locator('#jeAccept').click();
    if(table==='Lookup') await expect(page.locator('#draftHint')).toContainText('展开为多行');
  }
  await expect(page.locator('#joinDraft tbody')).toContainText('Alpha');
  await page.locator('#draftDone').click();
  await expect(page.locator('#previewTableSelect')).toHaveValue(/^JOIN:/);
});

test('来源字段临时缺失时保留草稿，恢复后重新计算',async({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  for(const input of [{...data,Customers:[{id:'C1'}]},data]){
    await page.locator('#rawInput').fill(JSON.stringify(input));
    await page.locator('#parseBtn').click();
    if(input!==data) await expect(page.locator('#draftRecovery')).toBeVisible();
  }
  await expect(page.locator('#joinDraft tbody')).toContainText('Alice');
  await expect(page.locator('#draftRecovery')).toBeHidden();
});

test('单个视图导出包含关联步骤，重名导入保留独立依赖',async({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await link(page,'Regions','city','rid');
  await page.locator('#draftDone').click();
  await expect(page.locator('#joinDraft')).toBeHidden();
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  const library=page.getByRole('dialog',{name:'管理 JOIN 视图'});
  await expect(library.locator('.view-item')).toHaveCount(1);
  await expect(library.locator('.view-item')).toContainText('Orders × Customers × Regions');
  await library.getByLabel('搜索视图').fill('cid');
  const task=page.waitForEvent('download');
  await library.getByRole('button',{name:'导出',exact:true}).click();
  const raw=(await readFile(await (await task).path(),'utf8')).replace(/^\uFEFF/,'');
  const {views}=JSON.parse(raw);
  expect(views).toHaveLength(2);
  expect(views[0].joinStep).toBe(true);
  expect(views[1].left).toBe(views[0].view);
  await library.getByText('从 JSON 导入视图').click();
  await library.getByLabel('视图 JSON 配置').fill(raw);
  page.on('dialog',dialog=>dialog.dismiss());
  await library.getByRole('button',{name:'导入配置'}).click();
  await expect(library.locator('.view-item')).toHaveCount(2);
  await library.getByLabel('显示关联步骤').check();
  await expect(library.locator('.view-item')).toHaveCount(4);
  const stored=await page.evaluate(()=>OTA.require('store').Store.getViews());
  expect(stored.filter(v=>!v.joinStep).map(v=>v.left)).toEqual(stored.filter(v=>v.joinStep).map(v=>v.view));
});

test('同一标签页刷新恢复多表草稿，完成后不重复恢复',async({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await link(page,'Regions','city','rid');
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
  await page.reload();
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
  await expect(page.locator('#draftUndo')).toBeDisabled();
  await page.locator('#draftRelations').press('Enter');
  const steps=page.locator('#draftSteps li');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toContainText('Orders.cid = Customers.cid');
  await expect(steps.last()).toContainText('Customers.rid = Regions.rid');
  await expect(steps.last()).toContainText('LEFT');
  await page.locator('#draftRelations').press('Enter');
  await expect(steps.first()).toBeHidden();
  await expect(page.locator('table[data-table-name^="JOIN:"]')).toHaveCount(0);
  await head(page,'Orders','amount').click();
  await page.locator('#draftDone').click();
  await expect(page.locator('#joinDraft')).toBeHidden();
  await page.reload();
  await expect(page.locator('table[data-table-name^="JOIN:"] tbody')).toContainText('杭州');
  await expect(page.locator('#joinDraft')).toBeHidden();
});

test('在草稿直接查看未匹配记录并返回，保留撤销历史',async({page})=>{
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify({...data,Customers:data.Customers.slice(0,1)}));
  await page.locator('#parseBtn').click();
  await button(page,'新建关联').click();
  await head(page,'Orders','order').click();
  await link(page,'Customers','name','cid');
  const detail = page.locator('#joinDraft').getByRole('button',{name:/左表未匹配 1/});
  await detail.click({timeout:3000});
  await expect(page.locator('#jeDiagnosticKind')).toBeFocused();
  await expect(page.locator('#jeDiagnosticSample')).toContainText('C2');
  await page.locator('#jeAccept').click();
  await expect(detail).toBeFocused();
  await page.locator('#draftUndo').click();
  await expect(page.locator('#draftDone')).toBeHidden();
});

test('刷新只恢复已确认的表头，取消后刷新不再恢复',async({page})=>{
  await setup(page);
  await head(page,'Customers','name').click();
  await page.locator('#jeName').fill('尚未确认的名称');
  await page.reload();
  const draft=page.locator('#joinDraft');
  await expect(draft.locator('tbody')).toContainText('A1');
  await expect(draft.locator('th[data-index]')).toHaveCount(1);
  await expect(page.locator('#joinModal')).toBeHidden();
  await expect(draft.locator('#draftDone')).toBeHidden();
  await page.locator('#cancelJoinDraft').click();
  await page.reload();
  await expect(head(page,'Orders','order')).toBeVisible();
  await expect(draft).toBeHidden();
});

test('逐步诊断、修改中间步骤、删除末步与撤销保存',async({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await link(page,'Regions','city','rid');
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
  await page.locator('#draftRelations').click();
  const first=page.locator('#draftSteps li').first();
  await first.getByText('检查匹配').click();
  await expect(first).toContainText('左表覆盖 2/2');
  await first.getByText('编辑第 1 步').click();
  await first.getByLabel('步骤关联类型').selectOption('inner');
  await first.getByText('应用到草稿').click();
  await expect(first).toContainText('INNER');
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
  page.once('dialog',d=>d.accept());
  await button(page,'删除第 2 步').click();
  await expect(page.locator('#draftPath')).toBeHidden();
  await expect(page.locator('#joinDraft tbody')).toContainText('Alice');
  await page.locator('#draftUndo').click();
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
  await page.locator('#draftDone').click();
  const result=page.locator('table[data-table-name^="JOIN:"]');
  await expect(result).toContainText('南京');
  await page.locator('#undoJoinSave').click();
  await expect(result).toHaveCount(0);
});

test('重新打开已保存的多表视图，删除中间步骤时显式修复下游键',async({page})=>{
  await setup(page);
  await link(page,'Customers','name','cid');
  await link(page,'Regions','city','rid');
  await link(page,'Staff','owner','sid');
  await page.locator('#draftDone').click();
  const card=page.locator('.table-container').filter({has:page.locator('table[data-table-name^="JOIN:"]')});
  await card.getByRole('button',{name:'添加字段'}).click();
  await expect(page.locator('#joinDraft .draft-badge')).toBeHidden();
  await expect(page.locator('#draftSource option')).toHaveCount(4);
  await page.locator('#draftRelations').click();
  await button(page,'删除第 2 步').click();
  const apply=button(page,'确认替代字段');
  await expect(apply).toBeDisabled();
  await page.getByLabel(/请为 Staff.sid 选择新的左表字段/).selectOption('rid');
  page.once('dialog',d=>d.accept());
  await apply.click();
  await expect(page.locator('#draftSteps li')).toHaveCount(2);
  await expect(page.locator('#draftSteps li').last()).toContainText('Customers.rid = Staff.sid');
  await expect(page.locator('#joinDraft .draft-badge')).toBeVisible();
  await page.locator('#draftUndo').click();
  await expect(page.locator('#draftSteps li')).toHaveCount(3);
  await expect(page.locator('#joinDraft tbody')).toContainText('杭州');
});
