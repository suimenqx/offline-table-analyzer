# Offline Table Analyzer — User Guide (v23.2.0)

## 1. Import data

### 1.1 Three import paths

| Method | How |
| --- | --- |
| **Paste** | Paste text directly into the left-panel source editor. The editor accepts JSON table data, CSV, TSV, HTML tables, Markdown/pipe tables, ASCII tables, fixed-width and aligned fixed-width tables, CLI `table-data` blocks, CLI multi-block tables, Data-Block `data <table> [...]` blocks, and plain whitespace-delimited text. |
| **Drag file** | Drag a supported text file onto the editor area. A visible drop zone highlight confirms detection. |
| **Select file** | Click **导入文件** (or press `Ctrl/Cmd+O`) and choose a file. Accepted extensions: `.csv`, `.tsv`, `.json`, `.txt`, `.log`, `.md`, `.markdown`, `.html`, `.htm`. |

Sources are limited to **128 MiB** of file bytes and UTF-16 text estimate. Large originals use a bounded read-only preview; complete text remains available for parsing, recovery and original-text export.

### 1.2 File extension auto-detection

When a file is opened by drag or click, the extension is used to pre-populate the format selector:

| Extension | Preselected format |
| --- | --- |
| `.csv` | CSV |
| `.tsv` | Excel/TSV |
| `.json` | JSON table |
| `.html`, `.htm` | HTML table |
| `.md`, `.markdown` | Markdown/Pipe table |
| Anything else | Auto detect |

If the auto-detected format was already set to "Auto detect", the selector is updated for you.

### 1.3 Format selection

The **Format** dropdown includes fourteen options:

1. **Auto detect** — checks strong format signatures, scores a bounded set of parser candidates on progressively larger samples, then parses the complete input with the selected parser (recommended).
2. **CLI table-data** — multi-table blocks with `table-data <name>` headers and `validflag` rows.
3. **Data-Block** — named tables using `data <table> [...]`, with one output table per block.
4. **CLI multi-block** — repeated aligned CLI blocks with independent table names.
5. **CSV** — comma-delimited, with quoted-field support.
6. **JSON table** — arrays of records, two-dimensional arrays, a single object record, or a top-level object containing named table arrays.
7. **Excel/TSV** — tab-delimited data (e.g., copy-paste from spreadsheet apps).
8. **Semicolon CSV** — semicolon-delimited (common in some European locales).
9. **HTML table** — extracts `<table>` elements from HTML markup.
10. **Markdown/Pipe table** — GitHub-flavored pipe tables with optional alignment separators.
11. **ASCII table** — box-drawn tables using `+`, `-`, and `|` characters.
12. **Fixed width** — columns inferred from repeated spacing patterns.
13. **Aligned fixed width** — delimiter-free aligned output whose column positions are inferred from the header row.
14. **Whitespace text** — splits each line on whitespace; useful for simple columnar logs.

**When auto-detection needs help:** The app shows the best usable table first and places corrections beside the preview. If two formats would produce materially different tables, choose one of the sample results shown there. For an uncertain header, use **首行作为表头** or **首行作为数据**; the choice applies only to the current input. Irregular row widths are parsed automatically, with overflow values retained and a visible warning. Open **更多 → 解析详情** for candidate reasons and all diagnostics; heuristic scores rank candidates and are not correctness probabilities.

Automatic selection verifies bounded samples and expands them within a fixed budget. The final parser reads the complete source or identified table regions. A blocking format choice appears beside the preview only when close/weak candidates produce materially different tables. The original source remains unchanged. A single best result can be reviewed or switched before export.

Paste multiple CLI `table-data` outputs together to import each named block as a separate table. A command line containing `table-data <name>` can be followed by status lines before the `validflag` header. Each block detects its own layout (TSV, CSV, pipe, or fixed-width) from that header.
For fixed-width CLI output, a selection starting at the `validflag` header and including a record whose flag is 0 or 1 is enough for auto detection. The app uses each header's column positions and starts a new table when the columns change. To keep table names, include each `table-data <name>` line when copying.

JSON object fields become columns in first-seen order; missing fields become empty cells. Nested arrays and objects appear as compact JSON text inside one cell. Two-dimensional arrays use the selected header mode. Invalid JSON and non-tabular arrays show a parse error.

Keep identifiers with leading zeros or more than 15 digits as JSON strings; JSON numbers follow JavaScript numeric precision.

### 1.4 Aligned fixed-width tables

The **Aligned fixed width** parser is intended for reports whose columns line up by character position but have no `|` borders. It recognizes `-` or `-`/`+` separator lines and supports:

- separators above and/or below a table;
- a separator between the header block and data block;
- multiple tables in one input;
- preserves cell text such as `--` instead of interpreting it as empty.

Column boundaries are inferred from stable character positions across the data rows; header words do not all need two spaces between them. A standalone line between tables can be used as the next table's name. Values are sliced at the inferred column boundaries, so a value that overlaps the next column can be cut at that boundary.

### 1.5 Header selection

Three header modes in the dropdown:

- **Auto header** (default) — compares the first row's cell types against the rest of the data. A row is promoted to headers when names look like identifiers, types differ substantially from data rows, or common header names (id, name, date, status, etc.) are detected.
- **First row header** — always treats the first row as column names.
- **No header** — keeps the first row as data and generates `Column1`, `Column2`, … headers.

When format is **CLI table-data**, headers come from the `validflag` line and the header mode control is disabled (greyed out).

Duplicate or empty header names receive numeric suffixes (e.g., `Name_2`).

### 1.6 Diagnostics

The editor shows a notice for malformed quotes, rows with mismatched column counts, and other issues needing attention. Irregular rows remain available in the table, including overflow cells. Ordinary successful parse counts appear once in the card summary. Open **更多 → 解析详情** for all diagnostics, including informational notes; format and header corrections are also available beside the preview when needed.

---

## 2. Source editor

### 2.1 Resizable input

Drag the horizontal handle below the source textarea to resize it. The height range is **120–600 px**. Your preferred height is saved automatically to `localStorage` and restored on subsequent visits.

### 2.2 Data cards (卡片式数据源)

The source area holds a **card list**: each card is one data segment with its own raw text, parse options (format / header mode), and a visibility toggle.

- **Click a card** to select it — the left panel then shows its content and parse options, and parsing applies to it.
- A **brown selection bar** matches **原文 · 卡名**. From four cards, **展开列表** temporarily enlarges the list; selecting a card collapses it. From eight cards, **搜索卡片名称** searches names without changing analysis/export scope or concatenation order. Use **清除** or Escape to reset search, and ↓ to focus its first result. Sorting is available after clearing search.
- Click a card's **待确认**, **解析失败**, or **未识别表格** badge to open its own diagnostics directly. Closing details returns focus to that card's action.
- After deleting a card, **撤销** recovers the most recent deletion within **15 seconds**, including raw input, visibility, options, corrections and its position. Recovery selects the card and rebuilds parsed results. It is available only in this page session; another deletion replaces it, and removing its project or importing a workspace discards it.
- **Paste** inserts at the caret or replaces the selection in the editable source. Select all before pasting to replace the whole card. **＋ 新增** adds an empty, visible card, selects it and focuses its source input.
- Click **编辑完整原文** beside the card’s source label to continue editing in full screen with the current inline selection. **自动换行** wraps long lines for reading. From either editor, use `Ctrl/⌘+F` to find, `Ctrl/⌘+H` to replace or `Ctrl/⌘+G` to jump to a line. Selecting a short word or phrase first fills the search field. In full screen, **保存原文** or `Ctrl/⌘+S` applies the draft once. **取消** or `Esc` discards the draft. An unchanged save preserves the exact original, including CRLF.
- In either source editor, hold **Alt** and drag with the left mouse button to select a rectangle. Drag straight down for multiple insertion points, or use **Alt+Shift+Arrow** from the caret. Type to replace each selected slice, then keep typing at all the carets. A short line accepts text at its end. Pasting one line repeats it, and pasting one line per selected row fills the rows in order. Press **Esc** once to leave column editing.
- Above 512 Ki characters the source box shows a bounded read-only preview. **编辑完整原文** still opens the entire source. Pasting into the read-only preview replaces the complete source. **撤销上次修改** restores the previous source after a full-editor save or a preview replacement when the previous source is within the session undo budget.
- The **eye button** shows or hides the card's tables in the **table pool**, the context for preview, filtering, JOIN and data export. A slashed eye and muted card/title/summary express hidden data; the card stays editable. Selection and keyboard focus remain clear even on a hidden card. Hidden cards retain their source and parsed dataset until deletion.
- The workspace tab bar now manages **projects (工程)**: each project is a container holding a group of cards and its own JOIN views.
- **Rename** a card by double-clicking its title or pressing `F2`: edit in place, `Enter`/blur saves, `Escape` cancels. New default cards consistently use **数据段 N**; historical names remain unchanged. Default main-card downloads retain the project's filename prefix; after an explicit card rename, downloads use that card name.
- **Keyboard**: ↑↓ and Home/End move card focus without selecting; Enter/Space selects. **Order**: drag the handle or use Alt+↑↓. During dragging, neighboring cards preview the insertion position; order changes only when dropped inside the list. Press Escape or release outside the list to cancel. This controls concatenation order and never deduplicates records or changes the editing target. Reduced-motion preferences remove movement interpolation without removing these controls.
- Cards retain the existing light/dark colors. Their first row holds the drag handle, name, eye and delete actions; their second row holds a single status or success summary. Success uses a checkmark, format and full row count (plus table count for multiple tables). Empty cards show **空**; pending, parsing, confirmation and error states retain explicit short labels. **解析中** appears only during an actual background parse and clears on completion, failure or cancellation.
- The card heading counts all cards. The right-hand header reports **显示 N/M 张卡片** and full filtered result counts, including enabled JOIN views. The tooltip explains that counts cover all matching records rather than the current page.
- **Delete** any card with its × button or `Delete`, including the last card. An empty project keeps its JOIN views; source editing and data export stay disabled until you click **＋ 新增**. Reloading does not add a replacement card.

---

## 3. Sidebar layout

The left sidebar has two tabs:

| Tab | Contains |
| --- | --- |
| **Data** (数据源) | Card list, source textarea, format/header selects, automatic parsing, import/parse/clear actions and actionable parse notices. **更多** holds source diagnostics, paste metadata, original-text export and sample data; an empty editor also offers the sample directly. |
| **Config** (分析规则) | View settings, filters/highlights, column focus, and Excel export options. Rule syntax is available from one keyboard-accessible help button. |

The top **工作区** disclosure holds raw Excel, workspace backup/restore, configuration import/export and the global original-text saving preference. Formula protection is in the existing **复制设置** popover. Tool disclosures support keyboard activation, Escape, outside click and focus restoration after dialogs.

### 3.1 Collapse the sidebar

Click the sidebar toggle (the OTA logo button) to collapse the sidebar into a narrow icon-only strip. Click again to expand.

**On mobile** (viewport narrower than 760 px), the sidebar starts collapsed and slides in as a drawer when toggled open.

### 3.2 Accordions in Config

The **分析规则** tab groups controls under **视图设置** (view settings), **筛选与高亮** (filters and highlights), and **导出选项** (export options). Click a section heading to expand or collapse it.

---

## 4. Analysis tabs

Each analysis **tab** is a project that can contain multiple source cards. A card stores its own original text, parse options, visibility, and cell-correction overlay. Project-level JOIN views and enabled-view settings are shared by its cards; each card's filter, column, page, and preview settings remain attached to that card. Parsed tables are session data reconstructed from saved source text when needed, not persisted in the workspace.

| Action | Method |
| --- | --- |
| **New tab** | Click **New tab** or press `Ctrl/Cmd+N` |
| **Rename tab** | Double-click the tab label, or select the tab and press `F2`. Press `Enter` to confirm, `Escape` to cancel. |
| **Reorder tabs** | Drag a tab left or right. A visual indicator shows the drop target. |
| **Close tab** | Click × or focus the tab and press `Delete`, including the final tab. After all tabs are deleted, the workspace stays empty across reloads; **New tab** starts again at `Analysis 1`. |
| **Switch tabs** | Click a tab, or use `←` / `→` arrow keys when a tab is focused. |
| **Activate tab** | Press `Enter` or `Space` on a focused tab. |

---

## 5. Filter and highlight syntax

Filters and highlight rules share the same expression language. Enter rules under **分析规则 → 筛选与高亮**.

### 5.1 Operators

| Operator | Meaning | Example |
| --- | --- | --- |
| `=` | Exact equals (case-insensitive) | `Status=Error` |
| `:` | Contains / substring (default operator) | `Message:timeout` |
| `!=` | Not equals | `Level!=INFO` |
| `>` | Greater than (numeric) | `CPU>90` |
| `>=` | Greater or equal (numeric) | `Memory>=1024` |
| `<` | Less than (numeric) | `Latency<5` |
| `<=` | Less or equal (numeric) | `Count<=0` |

If no operator is present, the token is treated as a **contains** test across the entire row (all columns joined).

### 5.2 Combining conditions

- **AND** — Separate tokens with **spaces**. All space-separated tokens must match for the row to pass.

  ```
  Status=Error Host:web-01
  ```
  Matches rows where `Status` equals `Error` AND the `Host` column contains `web-01`.

- **OR** — Separate values within a single token with `|` (pipe). The token matches if *any* alternative matches.

  ```
  error|warning|critical
  ```
  Matches rows containing "error", "warning", or "critical" anywhere.

- **NOT** — A bare `!` prefix negates a token.

  ```
  !debug
  ```
  Matches rows that do NOT contain "debug".

### 5.3 Regex

Wrap a complete regular expression in `/` (forward slashes) to match across the entire row (all columns joined with a space):

```
/timeout|refused/
```
Performs a case-insensitive regex search for "timeout" or "refused".

Spaces and comparison characters inside the slashes are part of the expression. For example, `/connection timeout/` matches that phrase and `/id=42/` searches the row for the literal text `id=42`.

The complete `/.../` token is evaluated as one regular expression, so the `|` inside `/timeout|refused/` remains regex alternation rather than being split into plain-text OR terms.

**Safety limit:** regex patterns longer than **200 characters** are silently ignored (the token returns `false`).

Invalid regex patterns that throw an error during construction also return `false`.

### 5.4 Quoted values

Values containing spaces must be wrapped in double or single quotes:

```
Message:"connection timeout"
```
```
Name:'John Doe'
```

Quotes are stripped before comparison. Use `""` (doubled) to include a literal quote inside a quoted value.

### 5.5 Numeric comparisons

Numeric operators (`>`, `>=`, `<`, `<=`) attempt to parse both the cell value and the filter value as numbers (`parseFloat`). If either side is `NaN`, the comparison returns `false`.

### 5.6 Column-unknown keys

If a filter key (left-hand side of an operator) does not match any column header, the token returns `false` — treating the row as non-matching.

### 5.7 Per-column contains filter

Click any column header in a preview table to open a small popover. Enter text to apply an additional **case-insensitive contains** filter on that specific column. Active column filters are indicated by a blue dot on the header. Click **Clear** in the popover to remove the filter. These per-column filters are AND-ed with the rule-engine filters.

### 5.8 Filter fields reference

| Field | Location | Scope |
| --- | --- | --- |
| **Highlight rule** | `hlInput` in Config | Matches are highlighted visually in preview rows. |
| **Row filter** | `filterInput` in Config | Rows that do NOT match are excluded from preview and export. |
| **Global filter** | `globalFilter` in Config | Applied across ALL target tables; rows not matching are excluded. |
| **Column filters** | Popover per column header | Additional contains filter on one column. |

---

### 5.9 Active analysis state and chips

The preview sub-bar shows the current counts for active filters, enabled JOIN views, cell corrections, and the Store state revision. The **active chips** beside it list each global, table, highlight/focus, column filter, and enabled JOIN view. Click a chip to remove that individual filter or view immediately.

## 6. Highlight mode

- **Enable highlight** — Toggle the checkbox to turn visual highlighting on/off. When off, rows are not styled even if the highlight rule matches.
- **Only show highlighted (Focus mode)** — When enabled, rows that do NOT match the highlight rule are hidden from the preview. This is a quick way to focus on interesting rows.

---

## 7. Selecting tables and columns

### 7.1 Show raw tables

Click the multi-select chip area under **Show raw tables** (Config tab) to open a checkbox list of all parsed source tables. By default, all tables are shown (`默认全显`). Uncheck tables to hide them from the preview.

### 7.2 Enable JOIN views

Click the selection under **Enable JOIN views** to choose which saved views appear in the preview. With an empty library, this opens the JOIN designer.

If a source column used in a saved JOIN condition changes name or disappears, the preview identifies the missing column. Other tables remain available. Full and Preview Excel require you to repair or disable the affected view, including any enabled view that depends on it. Raw Excel remains available. Restoring the original column automatically restores the view.

### 7.3 Focus/display columns

Select a **target table** from the dropdown, then either type comma-separated column names or click **Select** for a searchable checkbox list. Only those columns are displayed for that table. Other columns are hidden from preview and export (when `Export displayed columns` is enabled).

### 7.4 Collapse tables

- **Double-click** a table heading in the preview area to collapse/expand it.
- Use the **Collapse / Expand** button in the table toolbar.

Collapsed tables show only the header bar; the data body is hidden. The collapse state is saved per table on its source card.

---

## 8. Build a JOIN view

After parsing the sources, open **分析规则 → 视图设置** in the sidebar. Click **＋ 新建** beside **启用 JOIN 视图** to start a view. Click **管理** to search, edit, copy, export, delete or import saved definitions in this project.

To start from a preview table, click **关联其他表** in its header. The designer uses that table as the left source, focuses the right-source picker and defaults to keeping all left rows. Choose a right source and adopt a match key to see a sample. The initial selection includes the left match fields, up to three other left fields and up to three supplementary right fields. You can change the name and select more fields before saving. Choose **找左表未匹配记录** to see only left rows with no match.

**保存并查看** opens the new enabled result in the project preview. Use **继续关联** in its header to use that result as the left source for another view. The new draft starts with the upstream view's columns in their existing order. Keep the fields required by the next match in the upstream view. The downstream view can use those fields for matching with its own output selection.

If a likely next key exists on an upstream table, the designer offers **补入上游字段**. Review and save the upstream edit to return to the original draft. You can also open the upstream editor directly to choose another field. The preview header offers **只看此结果** and **导出此结果**. The latter exports all matching rows and displayed columns of the selected result across all pages.

### 8.1 Sources and match conditions

1. Name the view and choose its left and right sources. A source can be a parsed table or a saved JOIN view. A new view starts with two different sources when available.
2. Choose which rows the JOIN will return.

   | Type | Output |
   | --- | --- |
   | Inner | Every matching pair |
   | Left | Every matching pair plus each unmatched left row |
   | Right | Every matching pair plus each unmatched right row |
   | Full | Every matching pair plus the unmatched rows from both sides |
   | Semi | One row per matched left row, using the first match for right-side fields |
   | Anti | Each unmatched left row |

3. Search the source dropdowns or the manual match fields when there are many options. **Recommended keys** (推荐关联键) gives sample overlap, repeated right values, and examples. **采用** uses a pair. **试用** replaces the conditions, **恢复上组条件** brings the previous choice back, and **追加条件** requires both the new and existing conditions. When several same-name fields are available, choose which ones must match.
4. Check **Match preview** (匹配预览). It shows left-side coverage, output rows, matching pairs, unmatched rows, repeated matches, and valid versus empty-key matches. **查看异常键** shows bounded examples in the selected category, including unmatched records excluded by the JOIN type. The JOIN reads all source rows. The preview applies display filters to the resulting tables. If the inspection fails, use **重试匹配预览**.

### 8.2 Output fields and order

Search either source by field name and check the fields you need. **Select all** applies to the visible search results. **Only selected** shows the fields you have picked.

Choose **左表全部＋右表补充** to select every left field followed by supplementary right fields. Right and Full joins retain every right match key so a right-only row can still be identified. Other join types omit the duplicate right keys. The preset follows changes to the join type and match keys until you customize the selection or its order. **仅选左表** and **仅选右表** select all fields from one source. Presets retain aliases on fields that remain selected.

**Result examples** (结果样例) shows up to five actual output rows in the current column order. The first column identifies matched pairs and unmatched rows. Outer joins include examples of each kind present, and a match that expands a left row is included when present. Changing an alias, moving a column or switching the connection type updates the sample from the same scan.

In **Output columns** (输出列), enter a display alias, drag a row or use its arrow buttons to change its position. The remove button drops that field. Expand **Sorting and bulk actions** to move a selected field to either end, show columns from one side, rebuild the left-to-right order or clear selections.

An English comma separates output columns in a saved definition. For a single heading such as `金额，含税`, use the Chinese comma `，`. The alias box flags an English comma as you type. Correcting it restores the sample immediately.

If a source header contains JOIN syntax, the designer identifies the affected field before saving. For example, `ref=code` cannot serve as a match field, and `Net, USD` would split into two output fields. Change the header in the source or select a different field. A comma in a data cell is fine.

### 8.3 Saving and enabling

The footer identifies the next item needed to save, including incomplete conditions, missing output fields, conflicting names and circular dependencies. Closing the designer with unsaved changes asks for confirmation.

**Enable in this project** (在当前工程启用) is selected for a new view. Clear it to save the definition for later. Editing a saved view starts with its current enabled setting.

The footer shows the expected rows, selected columns and cells for the current data. A JOIN can produce up to 1,000,000 rows. Displayed source tables and enabled JOIN results share an 8,000,000-cell preview budget before filtering. Both the designer and the enable dialog check the proposed selection before applying it. If the result exceeds a limit, narrow the match, reduce the columns, or save the definition with **Enable in this project** cleared. A disabled definition can still supply another view. When a source definition itself is too large or unavailable, the footer identifies enabled dependents that will also be turned off when you save it disabled.

The designer checks the aggregate size as soon as it has enough information. Its budget controls can focus the output picker, turn off enabling for this draft, or propose disabling other views when saving. For an upstream edit that breaks downstream fields, the footer lists the affected views and asks you to confirm the deactivation of enabled dependents before saving.

References saved by the designer remember the source type and local identity. Legacy definitions with ambiguous names need a source selection. If a saved view is unavailable, Excel export lists the affected views and offers repair, deactivation, or explicit export of the remaining tables. Raw Excel exports the available original tables.

When renaming a view, the designer lists the affected downstream views. Saving updates their source references, the enabled selection and per-card filters and preview settings together. Wait for the save confirmation before reloading. If local storage fails, the app reports the error and keeps the change in the current session so you can back up the workspace.

For single and batch deletion, **管理** lists the surviving views that depend on the selection, including indirect references. Confirming deletes the selected definitions and disables their dependents. To repair a chain, edit the view that used the deleted source, select its replacement and check the match fields and output columns. Then use **启用 JOIN 视图** to re-enable the results you want to display.

When editing an older view, **来源不可用** marks a source outside the current table pool. The designer keeps its saved name, match fields, output order and aliases. Restore the source (for example, show its hidden card and reopen the designer), or choose a replacement. Matching field names carry over. If a switch would remove fields, the confirmation lists them and applies only to the side you changed. For a source whose headers have changed, replace any match field marked **字段缺失** and remove or restore the missing output fields before saving.

If the source is another saved view, the footer identifies the unavailable dependency or match condition. Repair that upstream view first, then reopen the dependent view. Its field selections and aliases are preserved while its source is unavailable.

### 8.4 Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Focus the left field search from outside an input |
| `Alt+↑` / `Alt+↓` | Move the focused or selected output column |
| `Ctrl/Cmd+Enter` | Save a valid view, including from a text input |
| `Escape` | Close the designer |

### 8.5 Find customers without orders

Paste this JSON into the source editor and parse it.

```json
{
  "Orders": [
    {"order_id": "O1", "customer_id": "C1"},
    {"order_id": "O2", "customer_id": "C2"}
  ],
  "Customers": [
    {"customer_id": "C1", "name": "Lin"},
    {"customer_id": "C42", "name": "Chen"}
  ]
}
```

1. Create a view named `OrderCustomers`. Choose `Orders` on the left, `Customers` on the right, and **全连接 · FULL**.
2. Match `customer_id` on both sides and click **左表全部＋右表补充**. In **输出列**, give the right-side `customer_id` the alias `customer_ref`.
3. **匹配预览** shows three output rows and one matching pair. In **结果样例**, order `O2` is marked **仅左表**. Customer `C42` is marked **仅右表**, with an empty `order_id` and `C42` under `customer_ref`.
4. Leave **在当前工程启用** checked and click **保存视图**. The preview now includes the three rows under `JOIN:OrderCustomers`.

---

## 9. Preview and pagination

### 9.1 View modes

Each table offers two display orientations via toggle buttons in its toolbar:

- **Column header** (default) — conventional layout with headers at the top, columns across.
- **Row header** — transposed layout where the first column contains header names. Useful for very wide tables with few rows.

### 9.2 Pagination

Large text datasets keep their complete parsed tables in a local Worker. The page receives table metadata and only the current visible records; editing, undo/redo and copying use those records, while Excel exports still read complete Worker results. With multiple visible cards, the Worker holds one dataset per card and derives the table pool (same-name, same-structure tables are concatenated without deduplication; differently-shaped same-name tables are shown side by side with the card name as a qualifier).

Choose **50, 100, 250, or 500** rows per page from the sub-bar selector. Pagination shows current page / total pages with **Previous** and **Next** buttons.

Filtering, highlighting, sorting, and preview export use the complete result across all pages. The page control affects only what is rendered on screen.

### 9.3 Sort a preview table

In a table's toolbar, choose a field in **排序字段** (Sort field) to reveal the type and direction controls. A different field starts in **自动** (Auto) and **升序** (Ascending). Use **排序类型** (Sort type) to choose how values are compared. Changing the type keeps the current direction. Use **排序方向** (Sort direction) to switch between **升序** (Ascending) and **降序** (Descending). Select **原始顺序** (Original order) to clear the sort. Each change returns that table to page one. The controls work in both view modes and on JOIN results.

- **自动** (Auto) compares numerically when all nonblank values in the filtered result are plain decimal numbers. Other fields use natural text order, with `item2` before `item10` in ascending order.
- **数值** (Number) compares signed decimals, scientific notation, numbers with comma-grouped thousands such as `1,234.5`, and signed or unsigned hexadecimal integers prefixed with `0x` or `0X`. It compares the exact value across bases. For example, ascending order puts `-0x10`, `2`, `0xF`, and `0X10` in that order. Entries that fail numeric conversion follow the valid numbers in source order. The toolbar shows how many filtered rows contain such entries.
- **文本** (Text) compares characters using locale collation, with `item10` before `item2` in ascending order.

Blank values go last in both directions, and equal values follow source order. Type conversion applies to sort keys. Preview cells, copying, and export use the existing cell values and formatting rules. **导出预览** (Export preview) uses the sorted order across all matching pages. Sorting applies during the current session for the card's current source and parser settings.

### 9.4 Large datasets and many tables

When an input contains many tables or a large number of cells, the preview automatically switches to **single-table mode**. The sub-bar shows a table selector with each table's row and column counts; only the selected table is materialized in the page, while filtering and preview export still cover all matching rows across the visible cards of the current project. Each table uses its own horizontal/vertical scroll area, and long cells are shown on one line with the full value available on hover.

The Worker session keeps complete datasets for resident cards. Parsing and query/export work share an 8-million-cell session budget; hiding a card only excludes it from the table pool and does not release its resident dataset. Delete a card to release that dataset. Operations that exceed the applicable budget report an error and keep the original source.

---

## 10. Cell corrections

Double-click any cell in a **raw table** (source tables, not JOIN views) to edit its value inline. Corrections are stored as a **non-destructive overlay** — the original parsed data remains unchanged underneath. Corrections persist when the same source is re-parsed. Changing the source text, imported file, parser format, or header mode clears existing corrections with a visible notice so row-indexed edits cannot be applied to different records.

**JOIN views are read-only** — cells in derived tables cannot be edited.

The inline editor supports line breaks. Press **Shift+Enter** to insert a newline, **Enter** or **Tab** to commit, **Escape** to cancel, or click away to commit. Existing line breaks remain intact while editing.

Corrections are scoped per source card and are saved with the workspace.

---

## 11. Undo / Redo

Cell corrections support undo and redo during the current session:

| Action | Shortcut | Toolbar |
| --- | --- | --- |
| Undo | `Ctrl/Cmd+Z` | ↶ button |
| Redo | `Ctrl/Cmd+Y` (or `Ctrl/Cmd+Shift+Z`) | ↷ button |

The undo/redo history is session-only and is cleared when you switch cards or projects, or re-parse.

---

## 12. Copy data

### 12.1 Selecting cells

- **Drag** across cells in a preview table to select a rectangular range. Selection auto-scrolls when the pointer is near the table or viewport edge.
- **`Ctrl/Cmd+A`** selects all cells on the current visible page of the active table.
- Selection is per-table — only one table's cells can be selected at a time.

### 12.2 Copy format

Use **包含表头** beside the copy format button in the top toolbar to include or omit column names when copying a selection. JSON and Lua use the column names as field names and keep this switch on. Switching back to a tabular format restores your preference.

The copy format menu offers the following clipboard text formats.

| Format | Clipboard text |
| --- | --- |
| **TSV** (default) | Tab-delimited, with RFC 4180-style quoting for cells containing tabs, newlines, or quotes. |
| **CSV** | Comma-delimited. |
| **Markdown** | GitHub-flavored pipe table with alignment separator. Column widths are auto-calculated. |
| **ASCII** | Box-drawn table with `+`, `-`, and `|`. |
| **Lua inline** | A Lua table with one record per line. Field expressions are aligned by column when values have different widths. |
| **Lua expanded** | A Lua table with one record per child table and one field per line, using four-space indentation. |
| **JSON inline** | An array of objects with one compact object on each line. Selected column names become keys and cell values remain strings. |
| **JSON expanded** | An array of objects with each field on its own line. Existing saved JSON copy preferences use this layout. |

Lua adds no separate configuration panel or export dialog. The current selection alone determines which fields and records are copied, and the selected copy format is saved as the existing global copy preference.

### 12.3 Clipboard behavior

Copy writes **both** plain text and HTML to the clipboard:

- **Plain text** uses the selected format (TSV/CSV/Markdown/ASCII/JSON/Lua).
- **HTML** remains a complete `<table>` element for TSV/CSV/Markdown/ASCII. JSON and Lua use `<pre><code>` with HTML-escaped text so rich-text editors preserve code formatting.

The selected rectangle determines both the copied rows and columns. In **Column header** mode, the selected column headers become JSON/Lua field names and each selected data row becomes one record. Existing text formats include the synthetic "字段" (Field) header column in **Row header** mode; JSON and Lua instead restore the selected transposed rectangle to the same field-header-plus-record-row structure as Column header mode, without exporting that synthetic column. JSON and Lua always include selected headers because they provide field names.

For example, selecting `id,name` and two rows produces `[{"id":"001","name":"Alice"},{"id":"002","name":"Bob"}]` as a JSON array. The inline option prints each object on one line inside the array; the expanded option prints each field on a separate line. Both use the same selected values and JSON escaping.

Lua does not treat `validflag` specially: it is copied whenever it is inside the selected rectangle and omitted when it is outside it. Record indexes always start at `[1]` and increase in selected row order; original source row numbers are not used.

### 12.4 Lua table rules

Both Lua layouts use explicit string keys, such as `["fieldName"] = value`, so Chinese names, spaces, punctuation, and Lua keywords are safe. Values are converted as follows:

- `0x...` and `0X...` hexadecimal integers remain hexadecimal, except all-zero values become `0`.
- Decimal integers and standard decimal floats remain numeric literals. Multi-digit leading-zero integers such as `00123` remain strings.
- Only lowercase `true` and `false` become booleans; `nil` remains the string `"nil"`.
- Empty cells become `""`; other strings retain their cell text and escape backslashes, quotes, newlines, carriage returns, and tabs.

With headers `fieldA`, `fieldB` and two rows, Lua inline produces:

```lua
{
    [1] = { ["fieldA"] = 0, ["fieldB"] = 0x1 },
    [2] = { ["fieldA"] = 1, ["fieldB"] = 0x2 },
}
```

Lua expanded produces the same data structure with one field per line:

```lua
{
    [1] = {
        ["fieldA"] = 0,
        ["fieldB"] = 0x1,
    },
    [2] = {
        ["fieldA"] = 1,
        ["fieldB"] = 0x2,
    },
}
```

If the selected rectangle contains only the header row, both layouts copy `{}`.

### 12.5 Formula protection

When enabled (default), cells that start with potentially executable spreadsheet formula characters receive a leading apostrophe (`'`) in the clipboard output:

| Cell starts with | Protected? |
| --- | --- |
| `=` | Yes |
| `+` | Yes |
| `@` | Yes |
| `-` followed by non-numeric | Yes |
| `-` followed by a number (e.g., `-42`) | No — treated as a negative number |

This prevents pasted data from being interpreted as formulas in Excel, Google Sheets, and similar tools. Disable formula protection in **复制设置** in the top toolbar when you need exact formula text and trust the destination. JSON and Lua formats never apply this spreadsheet prefix: a cell such as `=value` remains a JSON or Lua string regardless of the toggle.

---

## 13. Export and back up

### 13.1 Export types

For a direct conversion, leave **Format → Auto detect**, paste the original text and click **Full Excel**. No separate parse click is needed, including for 100,000-row inputs or when automatic parsing is disabled. The default full export includes all rows and columns across all pages; explicit table/column/JOIN export settings still apply. A manually selected format or header mode remains authoritative.

All Excel actions reuse a matching completed parse (and its corrections), wait for a matching in-progress parse, or parse the latest source first. Large text is parsed and exported in the background with visible stages and a **Cancel** control. Parse/export failures stop the download without losing the original text. Replacing the source, changing parse settings or switching cards/projects prevents a download from the previous source; click export again for the new data.

| Export | Button location | Contents |
| --- | --- | --- |
| **Raw Excel** | Top toolbar → "工作区" → "原始 Excel" | All visible source tables in source order. One sheet per table. |
| **Full Excel** | Top toolbar → "全量 Excel" | All rows of selected raw tables and enabled JOIN views, in source or JOIN order. Respects "Export displayed columns" if enabled. |
| **Export preview** | Top toolbar → "导出预览" | All matching rows across all pages in the current project, in preview order and with the active focus columns. |
| **Back up workspace** | Top toolbar → "工作区" → "备份工作区" | Complete workspace as versioned JSON: all tabs, raw sources, rules, cell corrections, JOIN views, and preferences. |
| **Restore backup** | Top toolbar → "工作区" → "恢复备份" | Import a workspace JSON. Choose to **replace** the current workspace or **append** backup tabs as new tabs. |
| **Export configuration** | Top toolbar → "工作区" → "导出配置" | Rules, JOIN views, and per-card UI settings only. **No raw source data.** |
| **Import configuration** | Top toolbar → "工作区" → "导入配置" | Apply exported configuration to the current project. Matches cards by **title first**, then by ID. |

### 13.2 Excel format

Excel files are `.xlsx` (Office Open XML) generated entirely in the browser. The ZIP archive is built with CRC-32 checksums using the Deflate store method. Each table becomes a separate worksheet. Sheet names are sanitized to ≤ 31 characters with unique suffixes when conflicts arise. Safe numeric values are typed as numbers; numeric-looking strings with more than 15 significant digits, unsafe leading zeros, or non-finite values are emitted as inline text to preserve identifiers and precision. Other text cells use inline strings with XML-escaped values.

### 13.3 Export file naming

Exported files are named with a safe sanitized prefix followed by a UTC timestamp. The default main card uses its project title; a renamed card uses its card title. Workspace and configuration backups use the active project's export title:
```
<Title>_<YYYYMMDD_HHMMSS>.xlsx
```

### 13.4 Export column control

In **Config → Export options**:
- **Export only checked tables** — limits Full Excel to tables explicitly selected in "Show raw tables".
- **Column mode** — choose between "Export all columns" (full width) and "Export displayed columns" (respects the focus-column projection for each table).

---

## 14. Privacy and data persistence

### 14.1 Save raw data on this device

Toggle **工作区 → 本地保存原文**. When **enabled** (default), source text is saved locally and survives browser refresh; large originals use IndexedDB snapshots. When **disabled**, rules, preferences, and column filters are still saved, but raw text only remains in the current page and is not restored after refresh.

### 14.2 Spreadsheet formula protection

Toggle **复制设置 → 公式防护**. Controls whether a leading apostrophe is added to dangerous formula-starting cells when copying spreadsheet-oriented text formats (see §12.5). It does not affect JSON/Lua formats or the Excel export.

### 14.3 Clear local data

The **Clear local data** button in the status bar removes the app's current and legacy workspace keys, saved source-editor height, and its IndexedDB raw snapshots. It does not erase unrelated browser storage or downloaded files. Use this when you want a fresh start; back up first if you need to keep the current workspace.

### 14.4 Storage status

The status bar reports save state in real time:
- **"已保存 · X KB"** — data saved successfully, with estimated size.
- **"原文仅保留在当前页面 · 规则已保存"** — raw data persistence is off.
- **"保存失败"** (in red) — saving settings or an IndexedDB raw snapshot failed. The colored meter estimates saved workspace size against a fixed reference; it does not measure actual browser quota.

If storage is full, **do not close the page** — download a workspace backup first, then clear local data.

### 14.5 Data stays local

All processing (parsing, filtering, JOIN execution, Excel generation) runs in the browser. No data is sent to any network server.

---

## 15. Keyboard shortcuts

### 15.1 Global

| Action | Shortcut |
| --- | --- |
| Parse current data source | `Ctrl/Cmd+Enter` |
| New analysis tab | `Ctrl/Cmd+N` |
| Open file | `Ctrl/Cmd+O` |
| Save workspace | `Ctrl/Cmd+S` |
| Undo cell correction | `Ctrl/Cmd+Z` |
| Redo cell correction | `Ctrl/Cmd+Y` (or `Ctrl/Cmd+Shift+Z`) |
| Select all in active preview table | `Ctrl/Cmd+A` |
| Rename active project | `F2` |
| Show help | `?` |

### 15.2 JOIN designer

| Action | Shortcut |
| --- | --- |
| Focus left column search | `/` (when no input is focused) |
| Move a focused output column | `Alt+↑` / `Alt+↓` |
| Save view | `Ctrl/Cmd+Enter` |
| Close designer | `Escape` |

### 15.4 Cell editing

| Action | Key |
| --- | --- |
| Commit edit | `Enter` or `Tab` |
| Cancel edit | `Escape` |

### 15.5 Tab management (when a tab is focused via click or keyboard)

| Action | Key |
| --- | --- |
| Activate focused tab | `Enter` or `Space` |
| Rename focused tab | `F2` |
| Close focused tab | `Delete` (the workspace may be left with no projects) |
| Move to previous/next tab | `←` / `→` |

---

## 16. Status bar

The bottom status bar provides:

- **100% 本地离线** indicator — the app is designed to process data locally and makes no runtime network requests.
- **Save status** — current workspace state (saved / temporary / error).
- **Storage meter** — approximate saved workspace size, including raw text when persistence is enabled; it is not a browser-quota meter.
- **Keyboard hint** — quick reminder of the two most common shortcuts.
- **Clear local data** — removes this app's current and legacy workspace keys, saved source-editor height, and IndexedDB raw snapshots.
