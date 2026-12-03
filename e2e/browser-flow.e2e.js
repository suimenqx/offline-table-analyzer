import fs from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import readExcelFile from 'read-excel-file/node';

test('paste, parse, filter, join, copy, and export the offline release', async ({ page, context }, testInfo) => {
  const unexpectedRequests = [];
  const allowedOrigin = 'http://127.0.0.1:4173';
  page.on('request', request => {
    if (new URL(request.url()).origin !== allowedOrigin) unexpectedRequests.push(request.url());
  });

  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: allowedOrigin });
  await page.goto('/index.html');
  await expect(page).toHaveTitle(/Offline Table Analyzer/);
  await page.locator('#autoParseToggle').uncheck();

  const source = [
    'table-data Products',
    'validflag ID     Product',
    '1        101    Widget_A',
    '1        102    Widget_B',
    '',
    'table-data Orders',
    'validflag OrderID ProdID Qty Status',
    '1        5001    101    2   shipped',
    '1        5002    102    1   pending',
  ].join('\n');

  await page.evaluate(async value => navigator.clipboard.writeText(value), source);
  await page.locator('#rawInput').click();
  await page.locator('#rawInput').press('Control+V');
  await expect(page.locator('#rawInput')).toHaveValue(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('#datasetSummary')).toContainText('2 表');

  await page.locator('#sidebarConfigTabBtn').click();
  await page.locator('#manageViewsBtn').click();
  await page.locator('#jeAddNew').click();
  await page.locator('#jeName').fill('OrderProducts');
  await page.locator('#jeLeftTable').selectOption('Orders');
  await page.locator('#jeRightTable').selectOption('Products');
  await page.locator('.je-rel-l').selectOption('ProdID');
  await page.locator('.je-rel-r').selectOption('ID');
  await page.locator('#jeLList input[value="OrderID"]').check();
  await page.locator('#jeLList input[value="Status"]').check();
  await page.locator('#jeRList input[value="Product"]').check();
  await page.locator('#jeSave').click();
  await expect(page.locator('#joinModal')).toHaveClass(/hidden/);

  await page.locator('#viewsTrigger').click();
  await page.locator('#modalOverlay .checkbox-row input[value="OrderProducts"]').check();
  await page.locator('#saveMod').click();
  await page.locator('.acc-item[data-acc="rules"] .acc-head').click();
  await expect(page.locator('#globalFilter')).toBeVisible();
  await page.locator('#globalFilter').fill('Status=shipped');

  const joinedTable = page.locator('#previewArea .table-container').filter({ hasText: 'JOIN:OrderProducts' });
  await expect(joinedTable).toContainText('Widget_A');
  await expect(joinedTable).not.toContainText('Widget_B');

  await joinedTable.locator('tbody td').first().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  await expect(page.locator('#toast')).toContainText('已复制');
  const copiedText = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedText).toContain('OrderID\tStatus\tProduct');
  expect(copiedText).toContain('5001\tshipped\tWidget_A');

  const downloadWait = page.waitForEvent('download');
  await page.locator('#exportPrevBtn').click();
  const download = await downloadWait;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const exportPath = testInfo.outputPath('preview.xlsx');
  await download.saveAs(exportPath);

  const sheets = await readExcelFile(await fs.readFile(exportPath));
  const joinedSheet = sheets.find(sheet => sheet.sheet === 'JOIN_OrderProducts');
  expect(joinedSheet).toBeDefined();
  expect(joinedSheet.data[0]).toEqual(['OrderID', 'Status', 'Product']);
  expect(joinedSheet.data.slice(1)).toEqual([[5001, 'shipped', 'Widget_A']]);
  expect(unexpectedRequests).toEqual([]);
});

test('keeps project tabs and workspace actions usable at constrained widths', async ({ page }) => {
  await page.setViewportSize({ width:1067, height:720 });
  await page.goto('/index.html');
  const tabs = page.locator('#tabsContainer');
  const tab = tabs.getByRole('tab', { selected:true });
  const close = tab.getByRole('button', { name:'关闭 Analysis 1' });
  const tabListRight = await tabs.evaluate(element => element.getBoundingClientRect().right);
  for (const control of [tab, close]) {
    const right = await control.evaluate(element => element.getBoundingClientRect().right);
    expect.soft(right).toBeLessThanOrEqual(tabListRight + 1);
  }

  await page.locator('#autoParseToggle').uncheck();
  const tables = Object.fromEntries(Array.from({ length:8 }, (_, index) =>
    [`Table_${index}`, [{ id:index, name:`Item ${index}` }]]));
  await page.locator('#rawInput').fill(JSON.stringify(tables));
  await page.locator('#parseBtn').click();
  await expect(page.locator('#previewTableSelect')).toBeVisible();
  await page.locator('#sidebarToggle').click();
  await page.setViewportSize({ width:390, height:744 });

  for (const id of ['previewTableSelect', 'pageSizeSelect', 'toggleSidebarMobileBtn', 'exportPrevBtn']) {
    const control = page.locator(`#${id}`);
    await expect(control).toBeVisible();
    const fits = await control.evaluate(element => {
      const { left, right } = element.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth;
    });
    expect.soft(fits, `${id} fits the viewport`).toBe(true);
  }

  const workspace = page.locator('#workspaceTools');
  await workspace.locator('summary').click();
  const fullExport = workspace.getByRole('button', { name:'全量 Excel', exact:true });
  await expect(fullExport).toBeVisible();
  const downloadWait = page.waitForEvent('download');
  await fullExport.click();
  const download = await downloadWait;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const sheets = await readExcelFile(await fs.readFile(await download.path()));
  expect(sheets).toHaveLength(8);
});

test('toggle clipboard headers directly from the toolbar for the current selection', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/index.html');
  const headers = page.getByRole('switch', { name: '包含表头' });
  await expect(headers).toBeVisible();
  await expect(headers).toBeChecked();
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill('id,name\n001,Alice');
  await page.locator('#parseBtn').click();
  await page.locator('#previewArea tbody td').first().click();
  await page.keyboard.press('Control+A');

  await headers.click();
  await expect(headers).not.toBeChecked();
  await page.keyboard.press('Control+C');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('001\tAlice');

  await page.reload();
  await expect(headers).not.toBeChecked();
  await page.locator('#copySettingsBtn').click();
  for (const format of ['json-expanded', 'lua-inline']) {
    await page.locator('#copyFormatSelect').selectOption(format);
    await expect(headers).toBeChecked();
    await expect(headers).toBeDisabled();
  }
  await page.locator('#copyFormatSelect').selectOption('csv');
  await page.locator('#copySettingsCloseBtn').click();
  await expect(headers).toBeEnabled();
  await expect(headers).not.toBeChecked();
  await headers.press('Space');
  await expect(headers).toBeChecked();
});

test('parse JSON records and copy both JSON layouts', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin:'http://127.0.0.1:4173' });
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill('[{"id":"001","name":"Alice"},{"id":"002","name":"Bob"}]');
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('JSON 表格');
  await expect(page.locator('#previewArea')).toContainText('Alice');

  await page.locator('#copySettingsBtn').click();
  await page.locator('#copyFormatSelect').selectOption('json-expanded');
  await page.locator('#copySettingsCloseBtn').click();
  await page.locator('#previewArea tbody td').first().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied)).toEqual([
    { id:'001', name:'Alice' }, { id:'002', name:'Bob' },
  ]);
  expect(copied).toContain('    "id": "001"');

  await page.locator('#copySettingsBtn').click();
  await page.locator('#copyFormatSelect').selectOption('json-inline');
  await page.locator('#copySettingsCloseBtn').click();
  await page.locator('#previewArea tbody td').first().click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  const inline = await page.evaluate(() => navigator.clipboard.readText());
  expect(inline).toBe('[\n  {"id":"001","name":"Alice"},\n  {"id":"002","name":"Bob"}\n]');
});

test('copies only selected text from an inline cell editor', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin:'http://127.0.0.1:4173' });
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill('id,name\n001,Alice');
  await page.locator('#parseBtn').click();
  await expect(page.locator('#previewArea tbody td').first()).toHaveText('001');

  await page.locator('#previewArea tbody td').first().dblclick();
  const editor = page.locator('#previewArea textarea.cell-editor');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('001');
  await page.keyboard.press('Control+C');

  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('001');
});

test('parse a copied JSON fragment and show recovery diagnostics', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill('"name":"cut"},\n{id: 1, name: \'Alice\'},\n{id: 2, name:');
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('JSON 表格');
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('2 行');
  await expect(page.locator('#previewArea')).toContainText('Alice');
  await expect(page.locator('#previewArea tbody tr')).toHaveCount(2);
  await expect(page.locator('#previewArea tbody tr').last().locator('td').first()).toHaveText('2');
  await expect(page.locator('#previewArea')).not.toContainText('cut');
  await page.locator('#diagnosticsBtn').click();
  await expect(page.locator('#modalOverlay')).toContainText('JSON_FRAGMENT_RECOVERED');
  await expect(page.locator('#modalOverlay')).toContainText('JSON_PARTIAL_RECORD');
});

test('recognize a data block after JSON and keep marker text inside CSV cells', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill('[{"id":1}]');
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('JSON 表格');

  await page.locator('#rawInput').fill('data T [{id:1,note:"table-data"}]');
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('Data-Block 数据块');
  await expect(page.locator('#previewArea')).toContainText('table-data');
  await expect(page.locator('#targetTableSelect')).toHaveValue('T');

  await page.locator('#rawInput').fill('id,note\n1,"<table>hello</table>"\n2,table-data');
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('CSV');
  await expect(page.locator('.data-card.active .data-card-summary')).toContainText('2 行');
});
