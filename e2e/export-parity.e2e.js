import {test, expect} from '@playwright/test';
import readExcelFile from 'read-excel-file/node';

const source=JSON.stringify({
  Orders:[{id:'001',key:'A',status:'ok'},{id:'002',key:'B',status:'hold'},{id:'003',key:'A',status:'ok'}],
  Products:[{key:'A',label:'Alpha'},{key:'B',label:'Beta'}],
});
const expected={
  raw:[
    {sheet:'Orders',data:[['id','key','status'],['001','A','ok'],['002','B','hold'],['003','A','ok']]},
    {sheet:'Products',data:[['key','label'],['A','Alpha'],['B','Beta']]},
  ],
  full:[
    {sheet:'Orders',data:[['status','id'],['ok','001'],['hold','002'],['ok','003']]},
    {sheet:'JOIN_OrderLabels',data:[['label','id'],['Alpha','001'],['Beta','002'],['Alpha','003']]},
  ],
  preview:[
    {sheet:'Orders',data:[['status','id'],['ok','001'],['ok','003']]},
    {sheet:'JOIN_OrderLabels',data:[['label','id'],['Alpha','001'],['Alpha','003']]},
  ],
};

test('a saved compound JOIN reports the missing column and recovers after the source is restored', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  const sourceWith = rightKey => JSON.stringify({
    Stock:[{id:'42',region:'east'},{id:'42',region:'west'}],
    Prices:[{id:'42',[rightKey]:'east',price:'10'},{id:'42',[rightKey]:'west',price:'20'}],
  });
  const parse = async key => {
    await page.locator('#rawInput').fill(sourceWith(key));
    await page.locator('#parseBtn').click();
  };
  await parse('region');
  await page.evaluate(() => {
    const {Store} = OTA.require('store');
    Store.transition('view:upsert',{view:{view:'Regional',left:'Stock',right:'Prices',type:'inner',
      on:'id=id,region=region',select:'left.region,right.price'}});
    Store.transition('view:setEnabled',{enabledViews:['Regional']});
  });
  const joined = page.locator('.table-container').filter({hasText:'JOIN:Regional'});
  await expect(joined.locator('tbody tr')).toHaveCount(2);
  await parse('area');
  await expect(joined).toHaveCount(0);
  await expect(page.locator('#joinWarning')).toBeVisible();
  await expect(page.locator('#joinWarning')).toContainText('Prices.region');
  await expect(page.locator('#viewsTrigger .view-unavailable')).toHaveAttribute('title', /Prices\.region/);
  const downloads = [];
  page.on('download', download => downloads.push(download));
  for (const button of ['#exportFullBtn','#exportPrevBtn']) {
    await page.locator(button).click();
    const issue = page.getByRole('dialog',{name:'有 JOIN 视图无法导出'});
    await expect(issue).toContainText(/Regional.*Prices\.region/);
    await expect(issue.getByRole('button',{name:'只导出其余表'})).toBeVisible();
    await page.keyboard.press('Escape');
  }
  expect(downloads).toHaveLength(0);
  await parse('region');
  await expect(joined.locator('tbody tr')).toHaveCount(2);
  await expect(page.locator('#viewsTrigger .view-unavailable')).toHaveCount(0);
  await expect(page.locator('#joinWarning')).toBeHidden();
  const pending = page.waitForEvent('download');
  await page.locator('#exportFullBtn').click();
  const workbook = await readExcelFile(await (await pending).path());
  expect(workbook.find(sheet => sheet.sheet === 'JOIN_Regional').data).toEqual([['region','price'],['east',10],['west',20]]);
  expect(downloads).toHaveLength(1);
});

test('exports only the selected JOIN and offers explicit partial export when another view is broken', async ({page}) => {
  await page.goto('/index.html');
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');
  await page.evaluate(() => {
    const {Store}=OTA.require('store');
    const view = {view:'Labels',left:'Orders',right:'Products',type:'left',on:'key=key',select:'left.id,right.label'};
    Store.transition('view:replaceAll',{views:[view,{...view,view:'Broken',right:'Unavailable'}]});
    Store.transition('view:setEnabled',{enabledViews:['Labels','Broken']});
  });
  const selectedDownload = page.waitForEvent('download');
  await page.getByRole('button',{name:'导出此结果'}).click();
  const selected = await readExcelFile(await (await selectedDownload).path());
  expect(selected.map(sheet=>sheet.sheet)).toEqual(['JOIN_Labels']);
  expect(selected[0].data.slice(1)).toEqual([['001','Alpha'],['002','Beta'],['003','Alpha']]);
  await page.locator('#exportPrevBtn').click();
  const issue = page.getByRole('dialog',{name:'有 JOIN 视图无法导出'});
  await expect(issue).toContainText('Unavailable');
  const partialDownload = page.waitForEvent('download');
  await issue.getByRole('button',{name:'只导出其余表'}).click();
  const partial = await readExcelFile(await (await partialDownload).path());
  expect(partial.map(sheet=>sheet.sheet)).toEqual(['Orders','Products','JOIN_Labels']);
  await expect(page.locator('#viewsTrigger')).toContainText('Broken');
});

for(const background of [false,true]) {
  test(`${background?'Worker':'Window'} exports the same complete raw/full/preview workbook semantics`,async({page})=>{
    const external=[];
    page.on('request',request=>{if(new URL(request.url()).origin!=='http://127.0.0.1:4173')external.push(request.url());});
    await page.goto('/index.html');
    await page.locator('#autoParseToggle').uncheck();
    await page.locator('#rawInput').fill(source);
    await page.locator('#parseBtn').click();
    await expect(page.locator('.data-card.active')).toHaveAttribute('data-parse-state','ready');
    if(background) {
      await page.locator('#addCardBtn').click();
      await page.locator('.data-card').first().click();
      await expect(page.locator('.data-card.active')).toHaveAttribute('data-parse-state','ready');
    }
    await expect.poll(()=>page.evaluate(()=>OTA.require('table-registry').TableRegistry.isBackground())).toBe(background);
    await page.evaluate(()=>{
      const {Store}=OTA.require('store');
      Store.transition('view:upsert',{view:{view:'OrderLabels',left:'Orders',right:'Products',type:'inner',on:'key=key',select:'left.id,left.status,right.label'}});
      Store.transition('view:setEnabled',{enabledViews:['OrderLabels']});
      for(const [key,value] of Object.entries({
        displayTables:['Orders'],exportOnlyChecked:true,exportCols:'shown',globalFilter:'status=ok',
        rules:{Orders:{focus:['status','Missing','id']},'JOIN:OrderLabels':{focus:['label','id']}},
        tablePages:{Orders:3},collapsedTables:{Orders:true},
      })) Store.transition('ui:set',{key,value});
    });
    await expect(page.locator('#viewsTrigger')).toContainText('OrderLabels');
    await expect(page.locator('#datasetSummary')).toContainText('2 表 · 4 行');
    for(const mode of ['raw','full','preview']) {
      if(mode==='raw') await page.locator('#workspaceTools summary').click();
      const pending=page.waitForEvent('download');
      await page.locator(mode==='raw'?'#exportRawBtn':mode==='full'?'#exportFullBtn':'#exportPrevBtn').click();
      const download=await pending;
      expect(download.suggestedFilename()).toMatch(new RegExp(`_${mode}_\\d{8}_\\d{6}\\.xlsx$`));
      expect(await readExcelFile(await download.path())).toEqual(expected[mode]);
    }
    await expect(page.locator('#rawInput')).toHaveValue(source);
    expect(external).toEqual([]);
    if(background) expect(await page.evaluate(()=>OTA.require('table-registry').TableRegistry.getRaw().every(table=>table.rows.length===0))).toBe(true);
  });
}
