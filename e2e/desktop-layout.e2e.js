import {test,expect} from '@playwright/test';
import readExcelFile from 'read-excel-file/node';

const data={
  Orders:Array.from({length:36},(_,i)=>({order:'A'+i,customerId:'C'+i%10,amount:i+1,status:'已付款',date:'2026-12-12'})),
  Customers:Array.from({length:10},(_,i)=>({id:'C'+i,name:'客户'+i,city:'上海'})),
  Cities:[{city:'上海',area:'华东'}]
};
const table=(page,name)=>page.locator('table[data-table-name="'+name+'"]');
const head=(page,name,col)=>table(page,name).locator('[data-filter-column="'+col+'"]');
async function setup(page) {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(JSON.stringify(data));
  await page.locator('#parseBtn').click();
  await expect(table(page,'Orders')).toBeVisible();
}
for(const scale of [1,1.25]) test.describe('2K '+scale,()=>{
  test.use({viewport:{width:2560/scale,height:1440/scale},deviceScaleFactor:scale});
  test('选表、跨表选列、预填和保存后首屏定位',async({page})=>{
    await setup(page);
    expect((await table(page,'Cities').boundingBox()).width).toBeLessThan(600);
    await page.locator('#startJoinDraft').click();
    await head(page,'Orders','amount').click();
    const nav=page.locator('#tableNav');
    await nav.getByRole('button',{name:/Customers/}).click();
    await expect(table(page,'Orders')).toBeHidden();
    await head(page,'Customers','name').click();
    await expect(page.locator('.je-rel-l')).toHaveValue('customerId');
    await expect(page.locator('.je-rel-r')).toHaveValue('id');
    await expect(page.locator('#jeSample')).toBeVisible();
    expect((await page.locator('.join-shell').boundingBox()).x).toBeGreaterThan(1200);
    await page.locator('#jeAccept').click();
    await nav.getByRole('button',{name:/全部表/}).click();
    await page.locator('#draftDone').click();
    const saved=page.locator('table[data-table-name^="JOIN:"]');
    await expect(saved.locator('tbody tr').nth(8)).toBeInViewport();
    expect((await saved.boundingBox()).width).toBeLessThan(600);
    await expect(table(page,'Orders')).toBeVisible();
    await expect(page.locator('#exportPrevBtn')).toHaveAttribute('title',/全部匹配行/);
    await page.locator('#startJoinDraft').click();
    await head(page,'Orders','order').click();
    await head(page,'Customers','name').click();
    await expect(page.locator('#jeKeyOrigin')).toContainText('沿用');
  });
});
test('调整列宽、重置、切换密度与表导航搜索',async({page})=>{
  await page.setViewportSize({width:1920,height:1080});
  await setup(page);
  const col=head(page,'Orders','amount');
  const base=await col.boundingBox();
  await col.press('Alt+ArrowRight');
  expect((await col.boundingBox()).width).toBeGreaterThan(base.width);
  await col.press('Alt+Home');
  expect((await col.boundingBox()).width).toBeCloseTo(base.width,0);
  await page.locator('#layoutMenu summary').click();
  await page.locator('#compactRows').check();
  expect((await col.boundingBox()).height).toBeLessThan(base.height);
  await page.locator('#stretchTables').check();
  expect((await table(page,'Orders').boundingBox()).width).toBeGreaterThan(1200);
  await page.keyboard.press('Escape');
  await page.locator('#tableNavSearch').fill('cit');
  await page.locator('#tableNavSearch').press('Enter');
  await expect(table(page,'Orders')).toBeHidden();
  await expect(table(page,'Cities')).toBeVisible();
});

test('侧栏按表名和字段定位，关联时直接选列，查看范围与导出范围分开',async({page})=>{
  await page.setViewportSize({width:2048,height:1152});
  await setup(page);
  const find=page.locator('#fieldFinder');
  await find.fill('Customers.name',{timeout:2500});
  await find.press('Enter');
  await expect(page.locator('#fpInput')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#startJoinDraft').click();
  await find.fill('Orders.amount');
  await find.press('Enter');
  await expect(page.locator('#draftHeaders')).toContainText('amount');
  await find.fill('Customers.name');
  await find.press('Enter');
  await expect(page.locator('#joinModal')).toBeVisible();
  await page.locator('#jeCancel').click();
  await page.locator('#cancelJoinDraft').click();
  await page.locator('#tableLinks').getByRole('button',{name:/Cities/}).click();
  await expect(page.locator('#navScope')).toContainText('导出预览含全部 3 表');
  const download=page.waitForEvent('download');
  await page.locator('#exportPrevBtn').click();
  const workbook=await readExcelFile(await (await download).path());
  expect(workbook.map(sheet=>[sheet.sheet,sheet.data.length-1])).toEqual([['Orders',36],['Customers',10],['Cities',1]]);
  await page.locator('#fieldRules').click();
  await expect(page.locator('#targetTableSelect')).toHaveValue('Cities');
  await expect(page.locator('#filterInput')).toBeFocused();
});

test('拖动调整列宽并双击恢复，不打开筛选',async({page})=>{
  await setup(page);
  const col=head(page,'Orders','amount');
  const width=(await col.boundingBox()).width;
  const grip=col.locator('.column-grip');
  const box=await grip.boundingBox();
  await page.mouse.move(box.x+4,box.y+10);
  await page.mouse.down();
  await page.mouse.move(box.x+84,box.y+10,{steps:4});
  await page.mouse.up();
  expect((await col.boundingBox()).width).toBeGreaterThan(width+65);
  await grip.dblclick();
  expect((await col.boundingBox()).width).toBeCloseTo(width,0);
  await expect(page.locator('#fpInput')).toBeHidden();
});

test('组合条件原样复用，已有条件冲突时等待用户选择',async({page})=>{
  await setup(page);
  const open=async()=>{
    await page.locator('#startJoinDraft').click();
    await head(page,'Orders','amount').click();
    await head(page,'Customers','name').click();
    await expect(page.locator('#jeKeySuggestions')).toContainText('样本');
  };
  const save=async()=>{
    await page.locator('#jeAccept').click();
    await page.locator('#draftDone').click();
    await expect(page.locator('#joinDraft')).toBeHidden();
  };
  await open();
  await page.locator('#jeAddRel').click();
  await page.locator('.je-rel-l').nth(1).selectOption('status');
  await page.locator('.je-rel-r').nth(1).selectOption('city');
  await save();
  await open();
  await expect(page.locator('#jeKeyOrigin')).toContainText('沿用');
  await expect(page.locator('.je-rel-l').nth(1)).toHaveValue('status');
  await expect(page.locator('.je-rel-r').nth(1)).toHaveValue('city');
  await page.getByRole('button',{name:'删除条件 2'}).click();
  await save();
  await open();
  await expect(page.locator('.je-rel-l')).toHaveValue('');
  await expect(page.locator('.je-rel-r')).toHaveValue('');
  await expect(page.locator('#jeAccept')).toBeDisabled();
});

test('宽表横向定位后仍可筛选，窄屏沿用原来的弹窗',async({page})=>{
  await page.setViewportSize({width:2048,height:1152});
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  const wide=Object.fromEntries(Array.from({length:24},(_,i)=>['指标'+i,i]));
  await page.locator('#rawInput').fill(JSON.stringify({Wide:[wide],Cities:data.Cities}));
  await page.locator('#parseBtn').click();
  await expect(table(page,'Wide')).toBeVisible();
  const find=page.locator('#fieldFinder');
  await find.fill('指标23');
  await find.press('Enter');
  await expect(page.locator('#fpInput')).toBeFocused();
  await expect(head(page,'Wide','指标23')).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:375,height:812});
  await expect(find).toBeHidden();
  await page.locator('#sidebarToggle').click();
  await page.locator('#startJoinDraft').click();
  await head(page,'Wide','指标23').click();
  await head(page,'Cities','city').click();
  await expect(page.locator('#joinModal')).toBeVisible();
  await expect(page.locator('#jeSample')).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('#jeCancel').click();
  await expect(page.locator('#draftHeaders')).toContainText('指标23');
});
