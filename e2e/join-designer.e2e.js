import { expect, test } from '@playwright/test';
import { createLargeTableData } from '../tests/helpers/large-data.mjs';

const source = [
  'table-data Customers',
  'validflag ID Name',
  '1         1  Alice',
  '1         2  Sam',
  '',
  'table-data Orders',
  'validflag ID Amount',
  '1         1  20',
  '1         3  40',
].join('\n');

test('enrich the current table, inspect coverage and continue through a third table', async ({page}) => {
  const input = {
    Orders:[
      {order_id:'O1', customer_id:'C1', status:'closed'},
      {order_id:'O2', customer_id:'C1', status:'open'},
      {order_id:'O3', customer_id:'C2', status:'open'},
      {order_id:'O4', customer_id:'C3', status:'open'},
    ],
    Customers:[
      {customer_id:'C1', status:'open', customer:'Ada', region_id:'R1'},
      {customer_id:'C1', status:'open', customer:'Ada', region_id:'R2'},
      {customer_id:'C2', status:'open', customer:'Bo', region_id:'R2'},
      {customer_id:'C4', status:'closed', customer:'Cam', region_id:'R1'},
    ],
    Regions:[{region_id:'R1', owner:'Lee'},{region_id:'R2', owner:'Cui'}],
  };
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify(input));
  await page.locator('#parseBtn').click();
  const tableHeader = page.locator('.table-meta');
  await tableHeader.filter({has:page.getByText('Orders',{exact:true})}).getByRole('button',{name:'关联其他表'}).click();
  const editor = page.locator('#joinModal');
  await expect(editor.getByLabel('左表',{exact:true})).toHaveValue('Orders');
  const right = editor.getByLabel('右表',{exact:true});
  await expect(right).toBeFocused();
  await expect(right).toHaveValue('');
  await expect(editor.getByLabel('连接方式')).toHaveValue('left');
  await right.selectOption('Customers');
  await editor.getByRole('button',{name:'采用 customer_id = customer_id',exact:true}).click();
  const stats = editor.locator('#jePreview');
  await expect(stats).toContainText('3/4');
  await expect(editor.locator('#jeRetry')).toBeHidden();
  await expect(stats).toContainText('2 条左表记录匹配多条右表记录');
  await expect(stats).toContainText('5 对匹配 ＋ 1 行左表未匹配');
  await expect(stats).toContainText('75%');
  await editor.getByRole('button',{name:'查看重复匹配样例'}).press('Enter');
  await expect(editor.getByLabel('查看异常键')).toHaveValue('duplicate');
  await expect(editor.locator('#jeDiagnosticSample')).toContainText('C1');
  await editor.getByRole('button',{name:'查看左表未匹配样例'}).click();
  await expect(editor.locator('#jeDiagnosticSample')).toContainText('C3');
  await editor.getByRole('button',{name:'查看右表未匹配样例'}).click();
  await expect(editor.locator('#jeDiagnosticSample')).toContainText('C4');
  const diagnostic = editor.locator('#jeDiagnosticSample');
  await expect(diagnostic).toContainText('order_id');
  await editor.locator('#jeLList input[value="order_id"]').uncheck();
  await expect(diagnostic).not.toContainText('order_id');
  await editor.locator('#jeLList input[value="order_id"]').check();
  const jumps = editor.getByRole('navigation',{name:'定位 JOIN 设置'});
  await jumps.getByText('选列').press('Enter');
  await expect(editor.getByRole('heading',{name:'选择输出字段'})).toBeFocused();
  await jumps.getByText('预览').click();
  await expect(editor.getByRole('heading',{name:'匹配预览'})).toBeFocused();
  const sample = editor.getByRole('table',{name:'JOIN 结果样例'});
  await expect(sample.getByText('Ada').first()).toBeVisible();
  await expect(sample.getByText('仅左表')).toBeVisible();
  await expect(editor.locator('#jeRList input[value="status"]')).not.toBeChecked();
  await editor.getByLabel('视图名称').fill('Enriched');
  await editor.locator('#jeSave').click();
  const enriched = tableHeader.filter({has:page.getByText('JOIN:Enriched',{exact:true})});
  await expect(enriched).toBeFocused();
  await enriched.getByRole('button',{name:'继续关联'}).click();
  await expect(editor.getByLabel('左表',{exact:true})).toHaveValue('Enriched');
  await right.selectOption('Regions');
  await editor.getByRole('button',{name:'采用 region_id = region_id',exact:true}).click();
  await expect(sample.getByText('Cui').first()).toBeVisible();
  await editor.locator('#jeLList input[value="region_id"]').uncheck();
  await editor.getByLabel('视图名称').fill('WithRegion');
  await editor.locator('#jeSave').click();
  const final = page.getByRole('table',{name:'JOIN:WithRegion 列表头预览'});
  await expect(final.locator('tbody tr')).toHaveCount(6);
  await expect(final.getByText('Ada',{exact:true}).first()).toBeVisible();
  await expect(final.getByRole('columnheader',{name:/region_id/})).toHaveCount(0);
  await page.reload();
  await expect(final.getByText('Cui').first()).toBeVisible();

  const namesake = {customer_id:'C0',order_id:'O0',status:'open',customer:'Other',region_id:'R1'};
  await page.locator('#rawInput').fill(JSON.stringify({...input,Enriched:[namesake]}));
  await page.locator('#parseBtn').click();
  await expect(tableHeader.filter({has:page.getByText('Enriched',{exact:true})})).toBeVisible();
  await expect(final.getByText('Other',{exact:true})).toHaveCount(0);
  await expect(final.getByText('Ada',{exact:true}).first()).toBeVisible();
  await enriched.getByRole('button',{name:'继续关联'}).click();
  await expect(editor.getByLabel('左表',{exact:true})).toHaveValue('JOIN:Enriched');
  await expect(editor.getByLabel('左表',{exact:true}).locator('option:checked')).toContainText('Enriched');
});

test('try a replacement key, show blank matches, and find unmatched rows', async ({page}) => {
  const input = {
    Orders:[
      {customer_id:'C1', status:'closed'}, {customer_id:'C2', status:'open'},
      {customer_id:'', status:'unknown'}, {customer_id:'C3', status:'closed'},
    ],
    Customers:[
      {customer_id:'C1', status:'open', name:'Ada'}, {customer_id:'C2', status:'open', name:'Bo'},
      {customer_id:'', status:'unknown', name:'Unknown'}, {customer_id:'C4',status:'closed',name:'Cam'},
    ],
  };
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify(input));
  await page.locator('#parseBtn').click();
  const entry = page.locator('.table-meta').filter({has:page.getByText('Orders',{exact:true})}).getByRole('button',{name:'关联其他表'});
  await entry.press('Enter');
  const editor = page.locator('#joinModal');
  await editor.getByLabel('右表',{exact:true}).selectOption('Customers');
  await editor.getByLabel('条件 1 左表字段').selectOption('status');
  await editor.getByLabel('条件 1 右表字段').selectOption('status');
  await editor.getByRole('button',{name:'试用 customer_id = customer_id',exact:true}).click();
  await expect(editor.locator('.je-rel-l')).toHaveCount(1);
  await expect(editor.locator('#jePreview')).toContainText('1 条左表记录通过含空值的键匹配');
  await editor.getByRole('button',{name:'恢复上组条件'}).click();
  await expect(editor.getByLabel('条件 1 左表字段')).toHaveValue('status');
  await editor.getByRole('button',{name:'试用 customer_id = customer_id',exact:true}).click();
  await editor.getByLabel('连接方式').selectOption('anti');
  await expect(editor.locator('#jePreview')).toContainText('仅保留 1 行左表未匹配记录');
  await editor.getByRole('button',{name:'查看空键命中样例'}).click();
  await expect(editor.getByLabel('查看异常键')).toHaveValue('blank');
  await editor.getByLabel('查看异常键').selectOption('blank');
  await expect(editor.getByRole('table',{name:'JOIN 异常键样例'}).locator('tbody tr')).toHaveCount(1);
  const sample = editor.getByRole('table',{name:'JOIN 结果样例'});
  await expect(sample.locator('tbody tr')).toHaveCount(1);
  await expect(sample.getByText('C3',{exact:true})).toBeVisible();
  await expect(editor.locator('#jeRCount')).toHaveText('0/3');
  await editor.locator('#jeSave').click();
  const result = page.getByRole('table',{name:'JOIN:Orders · Customers 列表头预览'});
  await expect(result.locator('tbody tr')).toHaveCount(1);
  await expect(result.getByText('C3',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'只看此结果'}).click();
  await expect(page.locator('#previewArea .table-container')).toHaveCount(1);
  await page.getByRole('button',{name:'返回全部表'}).click();
  await expect(page.locator('#previewArea .table-container')).toHaveCount(3);
});

test('repair a missing intermediate key and return to the current draft', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify({
    Orders:[{customer_id:'C1',order:'O1'}],
    Customers:[{customer_id:'C1',name:'Ada',region_id:'R1'}],
    Regions:[{region_id:'R1',owner:'Lee'}]
  }));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('3 表');
  await page.evaluate(() => {
    const {Store}=OTA.require('store');
    Store.transition('view:upsert',{view:{view:'Enriched',left:'Orders',right:'Customers',type:'left',on:'customer_id=customer_id',
      select:'left.order,right.name'}});
    Store.transition('view:setEnabled',{enabledViews:['Enriched']});
  });
  await page.getByRole('button',{name:'继续关联'}).click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('搜索来源表和视图').fill('Regions');
  await editor.getByLabel('右表',{exact:true}).selectOption('Regions');
  await editor.getByLabel('视图名称').fill('My draft');
  await editor.getByRole('button',{name:'补入上游字段 Customers.region_id'}).click();
  await expect(editor.getByLabel('视图名称')).toHaveValue('Enriched');
  await editor.getByRole('button',{name:'保存视图',exact:true}).click();
  await expect(editor.getByLabel('视图名称')).toHaveValue('My draft');
  await expect(editor.getByLabel('右表',{exact:true})).toHaveValue('Regions');
  await editor.getByRole('button',{name:'采用 region_id = region_id',exact:true}).click();
  await editor.getByRole('button',{name:'保存并查看'}).click();
  await expect(page.getByRole('table',{name:'JOIN:My draft 列表头预览'})).toContainText('Lee');
});

test('shows downstream field impact before saving the upstream change', async ({page}) => {
  const base = {view:'Report',left:'Customers',right:'Orders',type:'inner',on:'ID=ID',select:'left.ID,left.Name as Customer'};
  const downstream = {view:'Final',left:'Report',right:'Orders',type:'left',on:'ID=ID',select:'left.Customer'};
  const editor = await editSavedView(page,base,[downstream]);
  await page.evaluate(() => OTA.require('store').Store.transition('view:setEnabled',{enabledViews:['Final']}));
  await editor.getByLabel('Customers.Name 的输出别名').fill('Client');
  await expect(editor.locator('#jeRenameImpact')).toContainText(/Final.*Customer/);
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await editor.getByLabel('保存并停用受影响的下游视图').check();
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  expect(await page.evaluate(() => ({views:OTA.require('store').Store.getViews().map(v=>v.view),
    enabled:OTA.require('store').Store.getEnabledViews()}))).toEqual({views:['Report','Final'],enabled:[]});
});

test('save and focus the contextual result in Worker single-table preview', async ({page,context}) => {
  const fixture = createLargeTableData({rows:7000});
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.evaluate(text => navigator.clipboard.writeText(text),fixture.text);
  await page.locator('#rawInput').press('Control+V');
  await page.locator('#parseBtn').click();
  await expect(page.locator('#previewTableSelect')).toHaveValue('Wide');
  expect(await page.evaluate(() => OTA.require('table-registry').TableRegistry.isBackground())).toBe(true);
  await page.getByRole('button',{name:'关联其他表'}).click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('右表',{exact:true}).selectOption('Lookup');
  await editor.getByRole('button',{name:'采用 Bucket = Bucket',exact:true}).click();
  await expect(editor.locator('#jePreview dd').first()).toHaveText('14,000');
  await editor.getByRole('button',{name:'保存并查看'}).click();
  await expect(page.locator('#previewTableSelect')).toHaveValue('JOIN:Wide · Lookup');
  const result = page.getByRole('table',{name:'JOIN:Wide · Lookup 列表头预览'});
  await expect(result.getByText('Label1_a',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'继续关联'})).toBeVisible();
});

async function editSavedView(page, fields, otherViews = []) {
  await page.goto('/index.html');
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  const library = page.locator('#modalContent');
  await library.getByText('从 JSON 导入视图').click();
  const view = {view:'Report',type:'inner',left:'Customers',right:'Orders',on:'ID=ID',...fields};
  await library.getByLabel('视图 JSON 配置').fill(JSON.stringify([view,...otherViews]));
  await library.getByRole('button',{name:'导入配置'}).click();
  await library.locator('#jeEdit_0').click();
  return page.locator('#joinModal');
}

test('repair missing sources one side at a time without losing saved keys, order or aliases', async ({page}) => {
  const select = 'right.Amount as Total,left.Name as Customer,left.ID';
  const editor = await editSavedView(page,{left:'Old customers',right:'Old orders',select:select+',left.LegacyName'});
  const left = editor.getByLabel('左表',{exact:true});
  const right = editor.getByLabel('右表',{exact:true});
  await expect(left).toHaveValue('Old customers');
  await expect(right).toHaveValue('Old orders');
  await expect(editor.locator('#jeWarn')).toContainText('Old customers');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await expect(editor.locator('#jeDirty')).toBeHidden();
  await left.selectOption('Orders'); // Default dialog dismissal cancels the loss of Name.
  await expect(left).toHaveValue('Old customers');
  let impact;
  page.once('dialog',async dialog => {
    impact = dialog.message();
    await dialog.accept();
  });
  await left.selectOption('Customers');
  expect(impact).toContain('LegacyName');
  expect(impact).not.toContain('Amount');
  await expect(editor.getByLabel('条件 1 右表字段')).toHaveValue('ID');
  await expect(editor.getByLabel('Old orders.Amount 的输出别名')).toHaveValue('Total');
  await expect(editor.locator('#jeWarn')).toContainText('Old orders');
  await right.selectOption('Orders');
  await expect(editor.locator('#jeSample thead th')).toHaveText(['匹配情况','Total','Customer','ID']);
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ota_v21_workspace')).projects[0].views[0]))
    .toMatchObject({left:'Customers',right:'Orders',on:'ID=ID',select});
});

test('repair missing fields after a source schema change', async ({page}) => {
  const editor = await editSavedView(page,{on:'FormerID=ID',select:'left.Name,right.Retired as OldTotal'});
  const key = editor.getByLabel('条件 1 左表字段');
  await expect(key).toHaveValue('FormerID');
  await expect(key.locator('option:checked')).toContainText('字段缺失');
  await expect(editor.locator('#jeDirty')).toBeHidden();
  await key.selectOption('ID');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await expect(editor.locator('#jeWarn')).toContainText('Orders.Retired');
  await expect(editor.locator('.join-chip').filter({hasText:'Retired'})).toContainText('字段缺失');
  await editor.getByRole('button',{name:'移除 Orders.Retired'}).click();
  await editor.locator('#jeRList input[value="Amount"]').check();
  await expect(editor.locator('#jeSample')).toContainText('20');
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
});

test('an unavailable upstream view identifies its missing source and preserves downstream fields', async ({page}) => {
  const upstream = {view:'Lookup',left:'Old customers',right:'Orders',type:'left',on:'ID=ID',select:'left.ID,left.Name'};
  const editor = await editSavedView(page,{select:'left.Name as Customer'},[upstream]);
  await editor.getByLabel('左表',{exact:true}).selectOption('Lookup');
  await expect(editor.locator('#jeWarn')).toContainText('Old customers');
  await expect(editor.getByLabel('条件 1 左表字段')).toHaveValue('ID');
  await expect(editor.getByLabel('Lookup.Name 的输出别名')).toHaveValue('Customer');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await editor.getByLabel('左表',{exact:true}).selectOption('Customers');
  await expect(editor.locator('#jeSample thead th').last()).toHaveText('Customer');
  await expect(editor.locator('#jeSave')).toBeEnabled();
});

test('an ambiguous alias is identified in place and correcting it restores the sample', async ({page}) => {
  const editor = await editSavedView(page,{select:'right.Amount as 金额，含税'});
  const alias = editor.getByLabel('Orders.Amount 的输出别名');
  await expect(editor.locator('#jeSample thead th').last()).toHaveText('金额，含税');
  await alias.fill('金额,含税');
  await expect(alias).toHaveAttribute('aria-invalid','true');
  await expect(alias).toHaveAccessibleDescription(/英文逗号/);
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await expect(editor.locator('#jeSize')).toContainText('1 行 × 1 列');
  await expect(editor.locator('#jeSample table')).toHaveCount(0);
  await alias.press('Control+Enter');
  await expect(alias).toBeFocused();
  await alias.fill('金额，含税');
  await expect(editor.locator('#jeSample thead th').last()).toHaveText('金额，含税');
  await alias.press('Control+Enter');
  await expect(editor).toBeHidden();
});

test('a separator in a source field cannot silently change the saved condition or output', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#rawInput').fill(JSON.stringify([{id:1,'ref=code':7,'Net, USD':19,'Tax: USD':2}]));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('1 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#newJoinBtn').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Totals');
  await editor.getByLabel('在当前工程启用').uncheck();
  const leftKey = editor.getByLabel('条件 1 左表字段');
  await leftKey.selectOption('ref=code');
  await editor.getByLabel('条件 1 右表字段').selectOption('id');
  await editor.locator('#jeLList input[value="id"]').check();
  await expect(editor.locator('#jeWarn')).toContainText('ref=code');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await leftKey.selectOption('id');
  for(const name of ['Net, USD','Tax: USD']) {
    const field = editor.locator('#jeLList').getByRole('checkbox',{name,exact:true});
    await field.check();
    await expect(editor.locator('#jeWarn')).toContainText(name);
    await expect(editor.locator('#jeSave')).toBeDisabled();
    await expect(editor.locator('#jeSample table')).toHaveCount(0);
    await field.uncheck();
  }
  await expect(editor.locator('#jeSave')).toBeEnabled();
  await expect(editor.locator('#jeSample thead th')).toHaveText(['匹配情况','id']);
});

test('an outer join preset follows the join type and preserves the right-only identifier', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#newJoinBtn').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Outer');
  await editor.getByRole('button',{name:'匹配同名字段'}).click();
  await editor.getByLabel('validflag = validflag',{exact:true}).check();
  await editor.getByLabel('ID = ID',{exact:true}).check();
  await editor.getByRole('button',{name:'使用所选同名字段'}).click();
  await editor.locator('#jePresetEnrich').click();
  const id = editor.locator('#jeRList input[value="ID"]');
  await expect(id).not.toBeChecked();
  for (const type of ['right','full']) {
    await editor.getByLabel('连接方式').selectOption(type);
    await expect(id).toBeChecked();
    await expect(editor.locator('#jeRList input[value="validflag"]')).toBeChecked();
    await expect(editor.locator('#jeSample tr').filter({hasText:'仅右表'}).getByRole('cell',{name:'3',exact:true})).toBeVisible();
  }
  await id.uncheck();
  await editor.getByLabel('连接方式').selectOption('right');
  await expect(id).not.toBeChecked();
  await editor.locator('#jePresetEnrich').click();
  await editor.locator('#jeSave').click();
  await expect(page.getByRole('table',{name:'JOIN:Outer 列表头预览'}).getByRole('cell',{name:'3',exact:true})).toHaveCount(1);
});

test('save a four-million-row Worker JOIN disabled, then tighten it and enable it', async ({page}) => {
  const rows = Array.from({length:2000}, (_,i) => ({id:String(i), group:'same', note:'source row for the scale check'}));
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify({L:rows,R:rows}));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#newJoinBtn').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Fanout');
  await editor.getByLabel('条件 1 左表字段').selectOption('group');
  await editor.getByLabel('条件 1 右表字段').selectOption('group');
  await editor.locator('#jeLList input[value="id"]').check();
  await expect(editor.locator('#jeSize')).toContainText('4,000,000 行 × 1 列');
  await expect(editor.locator('#jeWarn')).toContainText('1,000,000 行');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await expect(editor.locator('#jeSample tbody tr')).toHaveCount(5);
  await editor.getByLabel('在当前工程启用').uncheck();
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  await page.locator('#viewsTrigger').click();
  await page.locator('#modalContent input[value="Fanout"]').check();
  await page.locator('#saveMod').click();
  await expect(page.locator('#viewBudgetStatus')).toContainText('4,000,000 行');
  await expect(page.locator('#viewsTrigger')).not.toContainText('Fanout');
  await page.keyboard.press('Escape');
  await page.locator('#manageViewsBtn').click();
  await page.locator('#jeEdit_0').click();
  await editor.getByLabel('条件 1 左表字段').selectOption('id');
  await editor.getByLabel('条件 1 右表字段').selectOption('id');
  await expect(editor.locator('#jeSize')).toContainText('2,000 行 × 1 列');
  await editor.getByLabel('在当前工程启用').check();
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  await expect(page.locator('#viewsTrigger')).toContainText('Fanout');
});

test('the designer includes displayed source cells when a JOIN alone fits exactly', async ({page}) => {
  const row = {id:'x',a:'a',b:'b',c:'c',d:'d',e:'e',f:'f',g:'g'};
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify({Source:Array(1000).fill(row)}));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('1 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#newJoinBtn').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Exact');
  await editor.getByLabel('条件 1 左表字段').selectOption('id');
  await editor.getByLabel('条件 1 右表字段').selectOption('id');
  await editor.locator('#jePresetLeft').click();
  await expect(editor.locator('#jeSize')).toContainText('8,000,000 个单元格');
  await expect(editor.locator('#jeBudgetNotice')).toContainText('8,008,000 个单元格');
  await editor.locator('#jeSave').click();
  await expect(editor.locator('#jeWarn')).toContainText('8,008,000 个单元格');
  await editor.getByLabel('在当前工程启用').uncheck();
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  await expect(page.locator('#viewsTrigger')).not.toContainText('Exact');
});

test('rename and delete sources with visible downstream impact across a saved chain', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  const library = page.locator('#modalContent');
  const base = {view:'Base',left:'Customers',right:'Orders',type:'left',on:'ID=ID',select:'left.ID,left.Name'};
  await library.getByText('从 JSON 导入视图').click();
  await library.getByLabel('视图 JSON 配置').fill(JSON.stringify([base,{...base,view:'Middle',left:'Base'},{...base,view:'Final',left:'Middle'}]));
  await library.getByRole('button',{name:'导入配置'}).click();
  await page.keyboard.press('Escape');
  await page.locator('#viewsTrigger').click();
  await library.locator('input[value="Final"]').check();
  await library.locator('#saveMod').click();
  await expect(page.getByRole('table',{name:'JOIN:Final 列表头预览'})).toContainText('Alice');
  await page.locator('#manageViewsBtn').click();
  await library.locator('#jeEdit_0').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Renamed');
  await expect(editor.locator('#jeRenameImpact')).toContainText('Middle、Final');
  await editor.getByLabel('左表',{exact:true}).selectOption('Final');
  await expect(editor.locator('#jeWarn')).toContainText('循环');
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await editor.getByLabel('左表',{exact:true}).selectOption('Customers');
  await expect(editor.getByLabel('视图名称')).toHaveValue('Renamed');
  await page.evaluate(() => new Promise(held => {
    navigator.locks.request('ota_v21_workspace', () => new Promise(release => {
      window.releaseJoinSave = release;
      held(true);
    }));
  }));
  await editor.locator('#jeSave').click();
  await expect(editor.locator('#jeWarn')).toContainText('正在保存到此设备');
  await page.evaluate(() => window.releaseJoinSave());
  await expect(editor).toBeHidden();
  await expect(page.locator('#targetTableSelect option[value="JOIN:Renamed"]')).toHaveCount(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ota_v21_workspace')).projects[0].views[0].view)).toBe('Renamed');
  await page.reload();
  await expect(page.getByRole('table',{name:'JOIN:Final 列表头预览'})).toContainText('Alice');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  await library.locator('#jeDel_0').click();
  await expect(library.locator('#jeDelImpact_0')).toContainText('Middle、Final');
  await library.locator('#jeDelCancel_0').click();
  await library.getByLabel('选择 Renamed').check();
  await library.getByLabel('选择 Middle').check();
  await library.getByRole('button',{name:'删除所选',exact:true}).click();
  await expect(library.locator('#jeBatchImpact')).toContainText('Final');
  await expect(library.locator('#jeBatchImpact')).not.toContainText('Middle');
  await library.getByRole('button',{name:'确认删除所选'}).click();
  await expect(library.locator('.view-item')).toHaveCount(1);
  await expect(library.locator('.view-item')).toContainText('Final');
  await page.keyboard.press('Escape');
  await expect(page.locator('#viewsTrigger')).not.toContainText('Final');
});

test('apply a suggested key and an output preset, then preview actual rows before saving', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source.replace('ID Name','CustomerID Name'));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#newJoinBtn').click();
  const editor = page.locator('#joinModal');
  await editor.getByLabel('视图名称').fill('Enriched');
  await editor.getByLabel('条件 1 左表字段').selectOption('validflag');
  await editor.getByLabel('条件 1 右表字段').selectOption('validflag');
  const leftSearch = editor.getByLabel('搜索左表匹配字段');
  const rightSearch = editor.getByLabel('搜索右表匹配字段');
  await leftSearch.fill('CustomerID');
  await expect(editor.getByLabel('条件 1 右表字段').locator('option[value="ID"]')).toHaveCount(1);
  await rightSearch.fill('Amount');
  await expect(editor.getByLabel('条件 1 左表字段').locator('option[value="CustomerID"]')).toHaveCount(1);
  await expect(editor.getByLabel('条件 1 左表字段')).toHaveValue('validflag');
  await leftSearch.clear();
  await rightSearch.clear();
  const candidate = editor.getByRole('button', {name:'追加条件 CustomerID = ID',exact:true});
  await candidate.click();
  await expect(candidate).toBeDisabled();
  await expect(editor.locator('#jeTrialHint')).toBeVisible();
  await expect(editor.locator('#jeRelHint')).toContainText('2 组');
  await editor.locator('.join-key-suggestions summary').click();
  await editor.getByRole('button',{name:'删除条件 2'}).click();
  await expect(editor.locator('.je-rel-l')).toHaveCount(1);
  await editor.getByRole('button',{name:'恢复上组条件'}).click();
  await expect(editor.getByLabel('条件 1 左表字段')).toHaveValue('validflag');
  await expect(editor.getByLabel('条件 2 左表字段')).toHaveValue('CustomerID');
  await editor.getByLabel('连接方式').selectOption('left');
  await editor.getByRole('button', {name:'左表全部＋右表补充'}).click();
  await expect(editor.locator('#jeRList input[value="ID"]')).not.toBeChecked();
  await expect(editor.locator('#jeRList input[value="validflag"]')).not.toBeChecked();
  const sample = editor.getByRole('table', {name:'JOIN 结果样例'});
  await expect(sample.locator('tbody tr')).toHaveCount(2);
  await expect(sample.locator('tbody tr').first()).toContainText('Alice');
  await expect(sample.locator('tbody tr').last()).toContainText('仅左表');
  await expect(sample.locator('tbody tr').last().locator('td').last()).toHaveText('');
  await editor.getByLabel('Orders.Amount 的输出别名').fill('Total');
  await expect(sample.locator('thead th').last()).toHaveText('Total');
  await editor.getByRole('button', {name:'仅选右表'}).click();
  await expect(editor.locator('#jeLCount')).toHaveText('0/3');
  await expect(sample.locator('thead th').last()).toHaveText('Total');
  await editor.getByRole('button', {name:'左表全部＋右表补充'}).click();
  await editor.getByLabel('连接方式').selectOption('inner');
  await editor.getByLabel('条件 2 左表字段').selectOption('Name');
  await expect(editor.locator('#jeSample')).toContainText('没有输出行');
  await expect(sample).toHaveCount(0);
  await editor.getByLabel('条件 2 左表字段').selectOption('CustomerID');
  await editor.getByLabel('连接方式').selectOption('left');
  const expected = await sample.locator('tbody tr').evaluateAll(rows => rows.map(row => Array.from(row.querySelectorAll('td'), c => c.textContent)));
  await editor.locator('#jeSave').click();
  const saved = page.getByRole('table', {name:'JOIN:Enriched 列表头预览'});
  await expect(saved.locator('tbody tr')).toHaveCount(2);
  expect(await saved.locator('tbody tr').evaluateAll(rows => rows.map(row => Array.from(row.querySelectorAll('td'), c => c.textContent)))).toEqual(expected);
  await page.locator('#viewsTrigger').click();
  const choice = page.locator('#modalContent .checkbox-row').filter({hasText:'Enriched'});
  await expect(choice).toContainText('LEFT');
  await expect(choice).toContainText('validflag = validflag 且 CustomerID = ID');
  const originalResult = await saved.elementHandle();
  await page.locator('#saveMod').click();
  const result = page.locator('.table-meta').filter({hasText:'JOIN:Enriched'});
  await result.getByRole('button',{name:'编辑条件'}).press('Enter');
  await expect(editor.getByLabel('条件 1 左表字段')).toBeFocused();
  expect(await originalResult.evaluate(table=>table.isConnected)).toBe(true);
  await expect(editor.getByLabel('条件 2 右表字段')).toHaveValue('ID');
  await expect(editor.locator('#jeName')).toHaveValue('Enriched');
  await editor.getByRole('button',{name:'删除条件 1'}).click();
  await editor.getByLabel('Orders.Amount 的输出别名').fill('Paid');
  await editor.getByRole('button',{name:'恢复上组条件'}).click();
  await expect(editor.getByLabel('Orders.Amount 的输出别名')).toHaveValue('Paid');
  await editor.getByRole('button',{name:'删除条件 1'}).click();
  await editor.locator('#jeSave').click();
  await expect(result).toBeFocused();
  await result.getByRole('button',{name:'编辑条件'}).click();
  await expect(editor.locator('.je-rel-l')).toHaveCount(1);
  await expect(editor.getByLabel('条件 1 左表字段')).toHaveValue('CustomerID');
});

test('design a JOIN from the sidebar and inspect the effect before saving', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.getByRole('button', {name:'新建 JOIN 视图'}).click();
  const editor = page.getByRole('dialog', {name:'新建 JOIN 视图'});
  const name = editor.getByLabel('视图名称');
  await expect(name).toBeFocused();
  await name.fill('CustomerOrders');
  await expect(editor.getByLabel('左表', {exact:true})).toHaveValue('Customers');
  await expect(editor.getByLabel('右表', {exact:true})).toHaveValue('Orders');
  await expect(editor.locator('.je-rel-l')).toHaveValue('');
  await editor.getByRole('button', {name:'添加条件'}).press('Enter');
  await expect(editor.locator('.je-rel-l')).toHaveCount(2);
  await editor.locator('#jeLList input[value="Name"]').check();
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await editor.getByRole('button', {name:'匹配同名字段'}).click();
  await editor.getByLabel('validflag = validflag',{exact:true}).check();
  await editor.getByLabel('ID = ID',{exact:true}).check();
  await editor.getByRole('button',{name:'使用所选同名字段'}).click();
  await expect(editor.locator('#jePreview')).toContainText('输出行数');
  await expect(editor.locator('#jePreview dd').first()).toHaveText('1');
  for(const [type,explanation] of [
    ['inner','1 对匹配'],
    ['right','1 对匹配 ＋ 1 行右表未匹配'],
    ['semi','1 行左表记录，每行只保留一次'],
    ['full','1 对匹配 ＋ 1 行左表未匹配 ＋ 1 行右表未匹配']
  ]) {
    await editor.getByLabel('连接方式').selectOption(type);
    await expect(editor.locator('.join-breakdown')).toHaveText(explanation);
  }
  await expect(editor.locator('#jePreview dd').first()).toHaveText('3');
  const search = editor.getByLabel('搜索右表字段');
  await search.fill('Amount');
  await editor.locator('#jeRList input[value="Amount"]').check();
  await expect(editor.locator('#jeRCount')).toHaveText('1/3');
  await editor.locator('.join-alias').last().fill('Total');
  const amount = editor.locator('.join-chip').filter({hasText:'Amount'});
  await amount.press('Alt+ArrowUp');
  await expect(editor.locator('.join-chip').first()).toBeFocused();
  await editor.locator('#jeSave').click();
  await expect(editor).toBeHidden();
  await expect(page.locator('#previewArea')).toContainText('JOIN:CustomerOrders');
  await expect(page.locator('#previewArea')).toContainText('Total');
  await page.locator('#manageViewsBtn').click();
  await page.locator('#jeEdit_0').click();
  await expect(page.locator('#jeRSearch')).toHaveValue('');
  await expect(page.locator('.join-alias').first()).toHaveValue('Total');
  await page.keyboard.press('Escape');
  await expect(page.locator('#manageViewsBtn')).toBeFocused();
});

test('save a disabled view and enable it later at a narrow width', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#viewsTrigger').click();
  await page.setViewportSize({width:390, height:744});
  const editor = page.getByRole('dialog', {name:'新建 JOIN 视图'});
  // The view shares a name with a checked output field in the closed editor.
  await editor.getByLabel('视图名称').fill('Name');
  await editor.getByLabel('条件 1 左表字段').selectOption('ID');
  await editor.getByLabel('条件 1 右表字段').selectOption('ID');
  const field = editor.locator('#jeLList').getByLabel('Name');
  await field.check();
  await editor.locator('#jeLOnlySel').check();
  await field.press('Space');
  await expect(field).toHaveCount(0);
  await expect(editor.getByLabel('搜索左表字段')).toBeFocused();
  await expect(editor.locator('#jeLList')).toContainText('没有符合条件的字段');
  await expect(editor.locator('#jeLCount')).toHaveText('0/3');
  await editor.locator('#jeLOnlySel').uncheck();
  await field.check();
  await editor.getByLabel('在当前工程启用').uncheck();
  expect(await editor.locator('.join-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await editor.getByLabel('视图名称').press('Control+Enter');
  await expect(editor).toBeHidden();
  await page.setViewportSize({width:1280, height:720});
  await expect(page.locator('#viewsTrigger')).not.toContainText('Name');
  await page.locator('#viewsTrigger').click();
  await page.locator('#modalOverlay input[value="Name"]').check();
  await page.locator('#saveMod').click();
  await expect(page.locator('#previewArea')).toContainText('JOIN:Name');
  await page.locator('#viewsTrigger').click();
  await page.locator('#modalOverlay input[value="Name"]').uncheck();
  await page.locator('#saveMod').click();
  await expect(page.locator('#viewsTrigger')).not.toContainText('Name');
  await expect(page.locator('#previewArea')).not.toContainText('JOIN:Name');
});

test('manage saved views with search, copy and inline delete controls', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  const library = page.getByRole('dialog', {name:'管理 JOIN 视图'});
  await expect(library.getByRole('button', {name:'新建视图'})).toBeVisible();
  await library.getByText('从 JSON 导入视图').click();
  await library.getByLabel('视图 JSON 配置').fill(JSON.stringify({
    view:'Summary', left:'Orders', right:'Products', type:'left', on:'sku=sku', select:'left.sku',
  }));
  await library.getByRole('button', {name:'导入配置'}).click();
  await library.getByRole('button', {name:'复制'}).click();
  await library.getByLabel('搜索视图').fill('_copy');
  await expect(library.locator('.view-item')).toHaveCount(1);
  await expect(library.locator('.view-item')).toContainText('Summary_copy');
  await library.getByLabel('全选当前列表').check();
  await expect(library.getByRole('button', {name:'导出所选'})).toBeEnabled();
  await library.getByRole('button', {name:'删除',exact:true}).click();
  await library.getByRole('button', {name:'取消'}).press('Enter');
  await expect(library.getByRole('button', {name:'删除',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#manageViewsBtn')).toBeFocused();
});

test('展示区从表头逐列选取，跨表才询问关联，保存后只输出所选列', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  const start = page.getByRole('button',{name:'新建关联',exact:true});
  await expect(start).toBeVisible({timeout:2000});
  await start.press('Enter');
  const draft = page.getByRole('region',{name:'关联草稿'});
  const add = draft.getByRole('button',{name:'选择字段'});
  await expect(add).toBeFocused();
  await add.press('Enter');
  const table = draft.getByLabel('字段来源表');
  await table.selectOption('Customers');
  const field = name => draft.getByRole('button',{name,exact:true});
  await field('Name').click();
  await field('validflag').click();
  await expect(draft.getByRole('columnheader')).toHaveCount(3);
  await draft.getByRole('button',{name:'移除 Customers.validflag'}).click();
  await table.selectOption('Orders');
  const editor = page.locator('#joinModal');
  await expect(editor).toBeHidden();
  await field('Amount').press('Enter');
  await expect(editor.getByLabel('条件 1 左表字段')).toBeFocused();
  await expect(editor.locator('#jeSave')).toBeDisabled();
  await expect(editor.locator('#jeLeftTable')).toHaveValue('Customers');
  await expect(editor.locator('#jeRightTable')).toHaveValue('Orders');
  await expect(editor.locator('#jeFields')).toBeHidden();
  await expect(editor.locator('#jePicked')).toContainText('Customers.Name');
  await expect(editor.locator('#jePicked')).toContainText('Orders.Amount');
  await editor.getByRole('button',{name:'更多设置与选列'}).click();
  await expect(editor.locator('#jeFields')).toBeFocused();
  await expect(editor.locator('#jeLList input[value="Name"]')).toBeChecked();
  await expect(editor.locator('#jeRList input[value="Amount"]')).toBeChecked();
  await editor.locator('#jeCancel').click();
  await expect(field('Amount')).toBeFocused();
  await field('Amount').click();
  await editor.getByLabel('条件 1 左表字段').selectOption('ID');
  await editor.getByLabel('条件 1 右表字段').selectOption('ID');
  await expect(editor.locator('#jeStatus')).toHaveText('2 列');
  await editor.getByLabel('视图名称').fill('Quick');
  await editor.locator('#jeSave').click();
  await expect(draft).toBeHidden();
  const result = page.getByRole('table',{name:'JOIN:Quick 列表头预览'});
  await expect(result.locator('tbody tr').first().locator('td')).toHaveText(['Alice','20']);
  await expect(result.locator('tbody tr')).toHaveCount(2);
  await start.click();
  await add.click();
  await table.selectOption('Quick');
  await draft.getByLabel('搜索来源字段').fill('amo');
  await expect(field('Name')).toHaveCount(0);
  await field('Amount').click();
  await table.selectOption('Customers');
  await field('Name').click();
  await expect(editor.locator('#jeLeftTable')).toHaveValue('Quick');
  await expect(editor.locator('#jePicked')).toContainText('Quick.Amount');
  await editor.locator('#jeCancel').click();
  await draft.getByRole('button',{name:'取消新建'}).click();
  await expect(start).toBeFocused();
  await expect(result).toBeVisible();
});

test('直接点来源表头、确认后继续加列，拖动改名并从保存的结果补列',async ({page})=>{
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify({
    Orders:[{order:'A1',cust:'C1',amount:120},{order:'A2',cust:'C1',amount:90},{order:'A3',cust:'C3',amount:36}],
    Customers:[{id:'C1',name:'Alice',city:'杭州'},{id:'C2',name:'Bob',city:'南京'}]
  }));
  await page.locator('#parseBtn').click();
  const draft=page.locator('#joinDraft');
  const header=(table,col)=>page.locator('table[data-table-name="'+table+'"] [data-filter-column="'+col+'"]');
  await page.locator('#startJoinDraft').click();
  await header('Orders','order').click();
  await expect(page.locator('#fpInput')).toBeHidden({timeout:1300});
  await expect(draft.locator('tbody')).toContainText('A3');
  await header('Customers','name').press('Enter');
  await expect(page.locator('#jeTypeHint')).toContainText('Orders');
  await page.locator('#jeType').selectOption('right');
  await expect(page.locator('#jeTypeHint')).toContainText('Customers');
  await page.locator('#jeType').selectOption('left');
  await page.locator('.je-rel-l').selectOption('cust');
  await page.locator('.je-rel-r').selectOption('id');
  await page.getByRole('button',{name:'确认关联'}).click();
  await expect(page.locator('#joinModal')).toBeHidden();
  await header('Orders','amount').click();
  await expect(draft.locator('tbody tr').first()).toContainText('120');
  const heads=draft.locator('th[data-index]');
  await heads.nth(2).dragTo(heads.first());
  await expect(heads.first()).toContainText('amount');
  await heads.first().dblclick();
  await draft.getByRole('textbox',{name:'修改列名'}).fill('金额');
  await page.keyboard.press('Enter');
  await expect(heads.first()).toContainText('金额');
  await draft.getByRole('button',{name:'完成'}).click();
  const result=page.locator('.table-meta').filter({hasText:'JOIN:Orders · Customers'});
  await result.getByRole('button',{name:'添加字段'}).click();
  await draft.getByLabel('字段来源表').selectOption('Customers');
  await draft.getByRole('button',{name:'city',exact:true}).click();
  await expect(draft.locator('tbody')).toContainText('杭州');
  await draft.getByRole('button',{name:'完成'}).click();
  await expect(draft).toBeHidden();
  await page.reload();
  const saved=page.getByRole('table',{name:'JOIN:Orders · Customers 列表头预览'});
  await expect(saved.locator('tbody tr').first().locator('td')).toHaveText(['120','A1','Alice','杭州']);
  await expect(saved.locator('thead th').first()).toContainText('金额');
  await header('Orders','order').click();
  await expect(page.locator('#fpInput')).toBeVisible();
});

test('行表头也能选列，反向选择明确保留表，取消后不留下视图', async ({page})=>{
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  const orders = page.locator('.table-container').filter({hasText:'Orders'});
  await orders.getByRole('button',{name:/行表头/}).click();
  await page.locator('#startJoinDraft').click();
  await orders.locator('td[data-filter-column="Amount"]').press('Enter');
  const draft = page.locator('#joinDraft');
  const head = draft.locator('th[data-index]').first();
  await head.press('F2');
  await draft.getByLabel('修改列名').fill('实付');
  await page.keyboard.press('Enter');
  await page.locator('th[data-filter-column="Name"]').click();
  await expect(page.locator('#jeTypeHint')).toContainText('Orders');
  await page.locator('.je-rel-l').selectOption('ID');
  await page.locator('.je-rel-r').selectOption('ID');
  await page.locator('#jeAccept').click();
  await page.setViewportSize({width:390,height:750});
  await expect(page.locator('#sidebar')).toBeHidden({timeout:1500});
  expect(await draft.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await expect(head).toContainText('实付');
  await head.press('Alt+ArrowRight');
  await expect(head).toContainText('Name');
  await expect(draft.locator('tbody')).toContainText('40');
  await expect(draft.locator('tbody')).not.toContainText('Sam');
  page.once('dialog',dialog=>dialog.accept());
  await draft.getByRole('button',{name:'取消编辑'}).click();
  await expect(draft).toBeHidden();
  await expect(page.locator('.table-view-badge')).toHaveCount(0);
  await expect(page.locator('[data-pick]')).toHaveCount(0);
});
