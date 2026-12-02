import { test, expect } from '@playwright/test';
import { readSheet } from 'read-excel-file/node';

const previewCard = (page, name) => page.locator('#previewArea .table-container').filter({
  has: page.getByText(name, { exact:true }),
});

async function parseSource(page, source) {
  await page.goto('/index.html');
  await page.locator('#autoParseToggle').uncheck();
  await page.locator('#rawInput').fill(source);
  await page.locator('#parseBtn').click();
  await expect(page.locator('.data-card.active')).toHaveAttribute('data-parse-state', 'ready');
}

async function filterColumn(page, card, field, value) {
  await card.locator(`[data-filter-column="${field}"]`).click();
  const input = page.locator('#fpInput');
  await input.fill(value);
  await input.press('Enter');
  await expect(page.locator('#filterPopover')).toBeHidden();
}

async function expectCopiedTable(page, firstCell, text) {
  await firstCell.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n')))
    .toBe(text);
}

test('keeps the sort toolbar aligned, contained and keyboard accessible', async ({ page }) => {
  const name = `Scores_${'LongTableName_'.repeat(10)}summary`;
  const fieldName = `Score_${'LongFieldName_'.repeat(10)}amount`;
  await page.setViewportSize({ width:1440, height:900 });
  await parseSource(page, JSON.stringify({
    [name]: [
      { Status:'keep', [fieldName]:'0x123' },
      { Status:'keep', [fieldName]:'unknown' },
      { Status:'drop', [fieldName]:'1' },
    ],
    Other: [{ Status:'keep' }],
  }));
  const card = previewCard(page, name);
  const header = card.locator('.table-meta');
  const field = header.getByRole('combobox', { name:'排序字段' });
  const type = header.getByRole('combobox', { name:'排序类型' });
  const direction = header.getByRole('combobox', { name:'排序方向' });
  const title = header.getByText(name, { exact:true });
  const collapse = header.getByRole('button', { name:'折叠表格' });
  const orientation = header.getByRole('button', { name:'行表头', exact:true });
  const clearFilter = header.getByRole('button', { name:/清除.*筛选/ });
  const warning = header.getByText(/^1 个值无法转换为数值/);

  await filterColumn(page, card, 'Status', 'keep');
  await field.selectOption(fieldName);
  await type.selectOption('number');
  await expect(warning).toBeVisible();
  await expect(clearFilter).toBeVisible();

  for (const width of [1440, 900, 375]) {
    await page.setViewportSize({ width, height:900 });
    const [container, ...boxes] = await Promise.all([
      header, field, type, direction, title, collapse, orientation, clearFilter, warning,
    ].map(locator => locator.boundingBox()));
    const sortBoxes = boxes.slice(0, 3);
    for (const box of sortBoxes.slice(1)) {
      expect(Math.abs(box.y - sortBoxes[0].y), `sort controls align at ${width}px`).toBeLessThanOrEqual(1);
      expect(box.height).toBe(sortBoxes[0].height);
    }
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(container.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(container.x + container.width + 1);
    }
    const collapseBox = boxes[4];
    expect(container.x + container.width - (collapseBox.x + collapseBox.width)).toBeLessThanOrEqual(24);
    expect(collapseBox.y).toBeLessThanOrEqual(sortBoxes[0].y + 1);
  }
  await expect(title).toHaveAttribute('title', name);
  await expect(field).toHaveAttribute('title', fieldName);

  await orientation.press('Enter');
  await expect(card.getByRole('table', { name:`${name} 行表头预览` })).toBeVisible();
  await expect(orientation).toBeFocused();
  await collapse.press('Enter');
  const expand = header.getByRole('button', { name:'展开表格' });
  await expect(expand).toBeFocused();
  await expect(field).toBeHidden();
  await expand.press('Enter');
  await expect(collapse).toBeFocused();
  await expect(field).toHaveValue(fieldName);
});

test('sort from the keyboard, filter and copy the sorted preview in both orientations', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin:'http://127.0.0.1:4173' });
  const source = JSON.stringify({
    Scores: [
      { Id:'keep blank', Score:'' }, { Id:'drop one', Score:1 }, { Id:'keep ten', Score:10 },
      { Id:'keep two A', Score:2 }, { Id:'keep two B', Score:2 },
    ],
    Other: [{ Id:'other one', Score:1 }, { Id:'other zero', Score:0 }],
  });
  await parseSource(page, source);
  const scores = previewCard(page, 'Scores');
  const other = previewCard(page, 'Other');
  const field = scores.getByRole('combobox', { name:'排序字段' });
  const direction = scores.getByRole('combobox', { name:'排序方向' });
  const type = scores.getByRole('combobox', { name:'排序类型' });
  const ids = scores.locator('tbody tr td:first-child');
  await expect(field).toHaveValue('');
  await expect(direction).toBeHidden();
  await expect(type).toBeHidden();
  await expect(scores.locator('select[aria-label="排序方向"]')).toBeDisabled();
  await expect(scores.locator('select[aria-label="排序类型"]')).toBeDisabled();

  await field.press('End');
  await expect(field).toHaveValue('Score');
  await expect(direction).toHaveValue('asc');
  await expect(type).toHaveValue('auto');
  await expect(ids).toHaveText(['drop one', 'keep two A', 'keep two B', 'keep ten', 'keep blank']);
  await expect(field).toBeFocused();
  await expect(other.getByRole('combobox', { name:'排序字段' })).toHaveValue('');
  await expect(other.locator('tbody tr td:first-child')).toHaveText(['other one', 'other zero']);

  await type.press('End');
  await expect(type).toHaveValue('text');
  await expect(ids).toHaveText(['drop one', 'keep ten', 'keep two A', 'keep two B', 'keep blank']);
  await expect(type).toBeFocused();
  await type.press('Home');
  await expect(type).toHaveValue('auto');
  await expect(ids).toHaveText(['drop one', 'keep two A', 'keep two B', 'keep ten', 'keep blank']);

  await filterColumn(page, scores, 'Id', 'keep');
  await expect(ids).toHaveText(['keep two A', 'keep two B', 'keep ten', 'keep blank']);
  await expectCopiedTable(page, ids.first(), 'Id\tScore\nkeep two A\t2\nkeep two B\t2\nkeep ten\t10\nkeep blank\t');

  await scores.getByRole('button', { name:'行表头', exact:true }).click();
  const transposed = scores.getByRole('table', { name:'Scores 行表头预览' });
  const idRow = transposed.locator('tbody tr').filter({ has:page.locator('[data-filter-column="Id"]') });
  const transposedIds = idRow.locator('td:not(.row-header-cell)');
  await expect(transposedIds).toHaveText(['keep two A', 'keep two B', 'keep ten', 'keep blank']);
  await direction.press('End');
  await expect(direction).toHaveValue('desc');
  await expect(transposedIds).toHaveText(['keep ten', 'keep two A', 'keep two B', 'keep blank']);
  await expect(direction).toBeFocused();
  await expectCopiedTable(page, transposedIds.first(), '字段\tRow 1\tRow 2\tRow 3\tRow 4\nId\tkeep ten\tkeep two A\tkeep two B\tkeep blank\nScore\t10\t2\t2\t');

  await field.selectOption('');
  await expect(transposedIds).toHaveText(['keep blank', 'keep ten', 'keep two A', 'keep two B']);
  await expect(direction).toBeHidden();
  await expect(type).toBeHidden();
  await expect(page.locator('#rawInput')).toHaveValue(source);

  await field.selectOption('Score');
  await expect(transposedIds.first()).toHaveText('keep two A');
  await page.locator('#rawInput').fill(source.replace('keep ten', 'keep replacement'));
  await page.locator('#parseBtn').click();
  await expect(transposedIds).toContainText(['keep replacement']);
  await expect(field).toHaveValue('');
  await expect(transposedIds.first()).toHaveText('keep blank');
});

for (const background of [false, true]) {
  test(`${background ? 'Worker' : 'Window'} sorts all matches before paging and preserves the edited source row`, async ({ page }) => {
    const positives = Array.from({ length:102 }, (_, index) => index + 2);
    const source = JSON.stringify({ Items:[
      ...positives.map(Score => ({ Id:`record-${Score}`, Score, Status:'keep' })),
      { Id:'late minimum', Score:1, Status:'keep' },
      { Id:'grouped score', Score:'1,000', Status:'keep' },
      { Id:'hex maximum', Score:'0x400', Status:'keep' },
      { Id:'hex three', Score:'0X03', Status:'keep' },
      { Id:'invalid score', Score:'0x-invalid', Status:'keep' },
      { Id:'excluded', Score:0, Status:'drop' },
    ] });
    await parseSource(page, source);
    if (background) {
      await page.locator('#addCardBtn').click();
      await page.locator('.data-card').first().click();
      await expect(page.locator('.data-card.active')).toHaveAttribute('data-parse-state', 'ready');
    }
    await expect.poll(() => page.evaluate(() => OTA.require('table-registry').TableRegistry.isBackground())).toBe(background);

    const card = previewCard(page, 'Items');
    const ids = card.locator('tbody tr td:first-child');
    const next = card.getByRole('button', { name:'下一页', exact:true });
    const prev = card.getByRole('button', { name:'上一页', exact:true });
    const field = card.getByRole('combobox', { name:'排序字段' });
    const direction = card.getByRole('combobox', { name:'排序方向' });
    const type = card.getByRole('combobox', { name:'排序类型' });
    await filterColumn(page, card, 'Status', 'keep');
    await next.click();
    await expect(ids).toHaveText(['record-102', 'record-103', 'late minimum', 'grouped score', 'hex maximum', 'hex three', 'invalid score']);
    await expect(field).toHaveValue('');
    await field.selectOption('Score');
    await expect(prev).toBeDisabled();
    await expect(ids.first()).toHaveText('invalid score');
    await next.click();
    await expect(prev).toBeEnabled();
    await type.selectOption('number');
    await expect(field).toHaveValue('Score');
    await expect(direction).toHaveValue('asc');
    await expect(prev).toBeDisabled();
    await expect(ids.first()).toHaveText('late minimum');
    await expect(card.getByText(/^1 个值无法转换为数值/)).toBeVisible();

    const score = card.locator('tbody tr').first().locator('td').nth(1);
    await score.dblclick();
    await score.locator('textarea').fill('110');
    await score.locator('textarea').press('Enter');
    await expect(ids.first()).toHaveText('record-2');
    await next.click();
    await expect(ids).toHaveText(['record-101', 'record-102', 'record-103', 'late minimum', 'grouped score', 'hex maximum', 'invalid score']);
    await expect(card.locator('tbody tr').nth(3).locator('td').nth(1)).toHaveText('110');

    await direction.selectOption('desc');
    await expect(prev).toBeDisabled();
    await expect(ids.first()).toHaveText('hex maximum');
    await expect(ids.nth(1)).toHaveText('grouped score');
    await expect(ids.nth(2)).toHaveText('late minimum');
    await expect(type).toHaveValue('number');
    const pending = page.waitForEvent('download');
    await page.locator('#exportPrevBtn').click();
    const rows = await readSheet(await (await pending).path(), 'Items');
    expect(rows[0]).toEqual(['Id', 'Score', 'Status']);
    expect(rows.slice(1).map(row => row[1])).toEqual(['0x400', '1,000', 110, ...positives.slice(2).toReversed(), 3, '0X03', 2, '0x-invalid']);

    for (const button of ['#exportRawBtn', '#exportFullBtn']) {
      if (button === '#exportRawBtn') await page.locator('#workspaceTools summary').click();
      const pending = page.waitForEvent('download');
      await page.locator(button).click();
      const rows = await readSheet(await (await pending).path(), 'Items');
      expect(rows.slice(1).map(row => row[1])).toEqual([...positives, 110, '1,000', '0x400', '0X03', '0x-invalid', 0]);
    }
    await expect(page.locator('#rawInput')).toHaveValue(source);
  });
}
