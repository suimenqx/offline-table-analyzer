# Requirements and Scope

The current workspace schema is `22`; application release **23.2.0**. Schema 21, schema 20 and legacy backups remain supported through migration. Historical additions below describe their release at the time; current requirements take precedence. The [large-data ADR](../architecture/large-data.md) records the authorized extension.

## 1. Product definition

Offline Table Analyzer is a local-first workbench for turning copied or text-file tabular data into inspectable, filterable, joinable, and exportable tables. It is not intended to replace a spreadsheet, a database, or a cloud BI product.

The intended end-user environment is a desktop browser. A phone can host the development tools through Termux, but Android browser behavior and touch interaction are not the primary release target. The existing narrow-screen layout remains a fallback.

The defining constraints are:

- no server and no network dependency;
- no installation required for end users;
- one self-contained release HTML file;
- sensitive source data stays in the browser;
- legacy `cli-table-data` inputs remain supported;
- parsing or migration ambiguity must be visible rather than silently destructive.

## 2. Complete inherited v18 requirements

### Import

- Paste plain text and capture HTML table clipboard content.
- Automatically detect or manually select CLI, CSV, TSV, semicolon, HTML, Markdown/pipe, ASCII, fixed-width, aligned fixed-width, or whitespace text.
- Support CSV quotes, escaped quotes, embedded delimiters, and embedded line breaks.
- Normalize BOM, CRLF, NBSP, literal/escaped `<br>`, blank lines, blank headers, and duplicate headers.
- Offer automatic header inference, forced first-row header, or generated headers.
- Keep CLI `validflag` header semantics independent of general header inference.
- Parse multiple CLI and HTML tables.
- Continue parsing mismatched rows and surface diagnostics.

### Source editing

- Resizable primary editor.
- Transactional full-source editor with find/replace and line jump; parse format and header controls remain in the source panel.
- Paste, clear, sample, and raw export actions.
- Persist each project's source cards and their UI state. Parsed table results are session data and are reconstructed from saved source text when needed.

### Workspace

- Create, close, activate, rename, and reorder analysis tabs.
- Maintain unique IDs and titles. Projects (tabs) and cards may all be deleted; reads, preview renders and reloads must preserve the empty state instead of creating replacement content.
- Reset automatic project numbering to `Analysis 1` only when all projects are gone. Clearing a project's cards does not remove the project, reset project numbering, or delete its views.
- Empty projects and empty workspaces remain valid for local persistence and backup/restore. The first visit still opens a default project with one card; after deletion, users explicitly add a project/card.
- Preserve theme and copy preferences. JOIN view definitions and enabled-view selections belong to each project, not to the whole workspace. `copyFormat` remains the existing global field and accepts `default`, `csv`, `markdown`, `ascii`, `json-inline`, `json-expanded`, `lua-inline`, or `lua-expanded`; the older `json` value retains the expanded layout.
- Backup/restore tabs and import/export configuration.

### Card browsing and recovery (2026-10-25)

- Distinguish the selected card with the classic brown accent and matching source heading, independently of keyboard focus, visibility and parse status.
- Offer temporary expansion from four cards; selecting a card returns to the compact list. Offer card-name search from eight cards, with matching counts, empty results, clear/Escape and keyboard navigation. Search affects only the list; analysis, JOIN and exports keep their existing scope and order. Clear search before changing concatenation order.
- Actionable confirmation/failure badges open that card's correct diagnostics directly, including other or hidden cards, with stale-source checks and focus restoration. Show the destination position during drag; cancellation keeps the existing order.
- Delete immediately and offer recovery of the most recently deleted card for 15 seconds in the current session. Recover its original position, raw, visibility, parse options and correction overlay into its existing project, selecting and reparsing it. A newer deletion replaces this slot; expiry, owning-project removal, clearing local data and successful workspace import discard it. Backups and saved schema 22 contain no recovery slot. Existing import fixtures and migration contracts remain unchanged.

### Analysis rules

- Select visible raw tables and enabled JOIN views.
- Select focus/visible columns per table.
- Global and table filters with exact, contains, not-equal, numeric comparisons, regex, AND, and OR.
- Per-column contains filters.
- Highlight and highlighted-only modes.
- Per-table collapse state and row/show/filter counters.

### JOIN

- Dock the quick editor on wide desktops while keeping the source visible and showing live samples. Retain the compact modal for smaller windows. Scroll the saved result to the top of the preview when space permits.
- A new header-based match can prefill a unique saved relationship for the same ordered pair of sources, including compound keys. Conflicting saved definitions require a manual choice. In the absence of saved keys, require a strong, distinct candidate with at least three common values, full sampled coverage and no sampled duplicates on the right. Show the basis of the prefill and require user confirmation. Never replace manual changes.

- Raw table or existing view as either source.
- Start a JOIN from the preview header by picking output fields. Keep the first source on the left and request matching keys only after a field from a second source is chosen. Default to LEFT, preserve the selected output order, and allow switching to the full editor. Cancelling the match step returns to the first source's draft. Only saved views persist.
- While editing a JOIN in the preview, activate column or row headers to toggle fields instead of filtering. Show the retained source by name. Confirming keys returns to an editable sample, where users can add and remove fields, double-click or press F2 to rename, and drag or press Alt+Left/Right to reorder. Save through the existing checks. Selecting a field from another source adds a match step in the same draft. Previously unselected fields may serve as keys. Each step uses the complete preceding result. Save all steps together and expose only the final view by default. Continue JOIN remains available for using a separately saved result.
- Allow undo and redo for up to 60 draft changes, including accepted match settings. Suspend drafts in memory by project when their sources change. Restore them when their source identities and headers match again. Warn before leaving the page or exporting saved results while drafts remain. For a saved workspace with source persistence enabled, allow a same-tab reload to recover the last confirmed selection and JOIN configuration when the catalog still matches. Do not checkpoint row data, undo history or pending dialog edits. Temporary mode remains memory-only. Closing the tab is not a save operation.
- Allow a multi-source draft to expand its path into ordered conditions with source-qualified keys. Provide direct sample links for unmatched records, duplicate matches and matches on empty keys when available. Show the source path and match conditions when reusing a saved view. Include managed steps in portable view exports and allow inspection through the view manager. Schema 22 accepts an optional boolean `joinStep` on an ordinary view. Only explicit true marks a managed step. Existing definitions remain visible.
- Inner and Left equality joins with multiple conditions.
- Column search and selection, aliases, and output ordering.
- Automatic same-name relation matching.
- Match and unmatched row estimates.
- View management, duplication, deletion, and JSON import/export.
- Cycle protection and unsaved-change confirmation.

### Preview and movement of results

- Size short columns to their content. The display menu can stretch tables or switch to compact rows. In column-header mode, drag the right edge or use Alt+Left/Right to adjust one column. Double-click the edge or use Alt+Home to restore automatic sizing. Width changes are local to the open page and card, with no effect on source values, copy or Excel.
- On multi-table previews, navigate between all results and individual tables by name. Search the navigation list and use Enter for the first match. The large-data path retains its existing single-table selector. Preview navigation does not restrict the export to one table. Show the all-pages export scope when isolated.
- On wide desktops, the data sidebar finds visible fields by column or qualified name. Activation uses the same filter or draft action as a table header. Where the viewed table has a rule target, offer a shortcut to that table's rules.

- Column-header and transposed row-header orientations per table.
- Visual rectangular selection in either orientation.
- Selection auto-scroll and table-wide Ctrl/Cmd+A.
- Cell editing.
- TSV/CSV/Markdown/ASCII/JSON inline/JSON expanded/Lua inline/Lua expanded text copy plus format-appropriate HTML clipboard content.
- Copying remains driven exclusively by the selected visual rectangle. Lua uses selected headers as string keys, selected records as child tables, continuous `[1]`-based indexes, and equivalent semantics in column-header and transposed row-header views.
- Raw, full, and filtered-preview Excel export.
- Multiline preservation appropriate to each output format.

## 3. Current release requirements

The [2026-10-24 sidebar baseline](../testing/sidebar-simplification-baseline.md) records the approved presentation simplification: eye-button card visibility with readable muted hidden cards, one success summary, conditional editor feedback, native source/workspace tool disclosures, shared help, and copy formula protection in copy settings. These use the existing `visible`, `persistRaw` and `spreadsheetSafe` fields and preserve workspace/backup compatibility. The original-saving control remains global even though its location changes.

### R1 — trustworthy persistence

- A stale window must report a save conflict and retain its in-memory edits for backup. Desktop browsers with Web Locks serialize settings publication, snapshot cleanup and local clearing across windows. Failed saves with raw persistence enabled retain the pending-changes close warning.
- A damaged workspace record and an unresolved raw snapshot must survive automatic saves and attempted merges. After a failed raw restore, exporting a partial workspace requires explicit selection and a distinct filename.

- Schema version `22`, application version `23.2.0`. Empty `projects`/`docs` and `activeProjectId`/`activeCardId: null` are valid existing schema-22 shapes; no new persisted fields or schema bump are needed. Schema 21 migrates each old document into one project/card; explicit empty legacy backups remain empty.
- Card labels and export naming are distinct: new default cards use unique `数据段 N` names while projects keep `Analysis N`; historical names are not rewritten. Optional schema-22 `exportTitleFromProject: true` explicitly preserves the new default main card's project-based download prefix. Missing/false keeps the old card-title policy; explicit card renaming and duplication use card names, reordering does not change the policy, and workspace backups preserve it. Old schema 20/21/22 fixtures without the field remain compatible; no result counts are persisted.
- Released 21.x–22.1.0 correction keys migrate from literal table names to `$` + table name; `cellEditKeyEncoding: dollar-v1` makes the migration idempotent. Backups without this release metadata retain the canonical source contract.
- Current schema-22 settings remain under the historically named key `ota_v21_workspace`; migrate schema 21, schema 20, `ota_v20_workspace`, and `v16_4_store` data, removing a legacy key only after a successful new write.
- Large raw snapshots commit in IndexedDB before the settings reference is published; unchanged raw reuses its snapshot. Recovery uses the latest settings and matching raw document IDs/revisions. Failed recovery blocks automatic overwrite.
- Raw snapshots retain exact UTF-16 strings, including BOM, CRLF and lone surrogates; released UTF-8 Blob snapshots remain readable without consuming their BOM. New snapshots contain only source identity/raw and commit metadata. Recovery ignores obsolete snapshot UI, so legitimate correction overlays exceeding 2000 edited rows cannot block original recovery. External import safety checks remain unchanged.
- A superseding save ends earlier saving/cleanup status even when rejected before I/O. Snapshot cleanup failures are visible and retried on the next save, without replacing the committed workspace or repeating successful cleanup for unchanged raw.
- Show saving/restoring/cleanup status. Background storage errors preserve memory and the previous committed workspace. Wait for a saved status before closing; pending save offers the browser close confirmation.
- Catch `QuotaExceededError` in `save()` and report the specific failure in the status bar; in-memory data remains usable.
- Show saved/failed state and estimated workspace size (settings JSON plus persisted raw-text UTF-16 estimate). The meter uses a fixed visual reference and is not the browser's available quota.
- Support temporary raw-data mode via the `persistRaw` flag: when false, raw source strings are serialized as empty to save space.
- The `loadFailed` flag prevents destructive overwrite of an unreadable workspace with an empty default.
- Clear local data removes current/legacy keys, `v16_4_inputHeight`, and IndexedDB raw snapshots. Temporary mode clears stored raw asynchronously while retaining the current in-memory text; cleanup failure is visible.

### R2 — zero silent truncation

- Rows shorter than the max column width are padded with empty strings rather than truncated.
- Overflow cells (longer than headers) are preserved and flagged via a `ROW_WIDTH_MISMATCH` diagnostic.
- The CLI parser expands headers when rows contain extra columns (the `validflag` line determines the header set).
- Parser diagnostics and format candidates (with heuristic ranking references, not calibrated confidence scores) are returned through the public `ImportEngine.parse()` result.
- `ImportEngine.detect()` validates bounded record-aware samples before parsing selected source regions. Sampling expands through 16,384/65,536/262,144 UTF-16 code units and 64/256/512 records, with at most six fingerprint candidates per round (bounded adapter fallback if none is usable). Sample-cut rows never distort separator consistency. A truncated sample whose confident winner is the plain-text fallback keeps expanding within the budget so a table region after a long prose prefix is not missed. A close or weak tie returns `ambiguous` only when the leading candidates produce materially different normalized tables; the preview shows bounded candidate samples and a direct choice. A weak but table-shaped single best candidate is displayed with a warning and a quick format switch; a weak prose fallback without stable table shape is reported as unrecognized. Irregular row widths are parsed automatically; overflow values remain intact and `ROW_WIDTH_MISMATCH` is visible. Low-confidence header inference keeps the inferred table visible with source-bound header/data actions in the preview. The last successful format cannot silently resolve a genuinely ambiguous input. Delimited and fixed-width regions retain source offsets.
- Complete diagnostics stay in Worker; Window displays at most 200 details and their full count. Source records and Excel rows are never capped by this diagnostic display limit.
- Diagnostics remain available from "Details"; material format ties and header alternatives are also actionable beside the preview, while non-blocking warnings do not interrupt analysis.

### R3 — safe imports and rendering

- A file read can replace only its initiating card at the original source revision and only while it remains the latest file selection for that card. Check both file size and decoded source size before replacing the original.
- Schema 22 backup projects must reference every supplied card exactly once. Schema 21 and earlier assign one project per legacy document and retain the raw for each occurrence of a missing or repeated document ID.

- Source file bytes and `raw.length * 2` UTF-16 estimate: 128 MiB (`MAX_IMPORT_BYTES`). Workspace file and total raw estimate: 256 MiB (`MAX_WORKSPACE_BYTES`), up to 100 documents. Limits apply before replacing the current workspace.
- Configuration imports: 5 MB limit (hardcoded in the file input handler).
- Workspace import validates `kind` (`ota-workspace` or `table-tool-tabs`), schema forward-compatibility, and doc count (≤100).
- Recursive safety check via `isSafePayload`: depth ≤12 levels, ≤2000 keys per object, ≤10000 array items, blocks `__proto__`, `prototype`, `constructor`.
- Imported IDs are deduplicated and titles are enforced unique across the workspace.
- User-derived names and headers are escaped or rendered via DOM text APIs; dangerous object-key names are blocked for table and view names.

### R4 — data-correct JOINs

- Compound keys use `JSON.stringify` of typed tuples `[typeof value, value ?? null]` for collision safety.
- Missing relation fields (columns not present in either table) are rejected by `parsePairs`.
- Numeric `0` and boolean `false` are preserved correctly in composite keys.
- Duplicate output headers are normalized via `TableUtils.ensureUniqueHeaders`.
- Dependency cycles are detected via DFS graph traversal before save.
- All six JOIN types implemented: Inner, Left, Right, Full, Semi, Anti.
- Key suggestions use field names and sampled values. Trying a key replaces draft conditions, while appending one retains them. The designer reports full-source coverage, multiple matches and matches on keys containing empty values. It projects up to five actual output rows using the selected fields, order and aliases.
- A contextual draft uses the current preview table as its left source and defaults to retaining its rows. Saving and enabling focuses the result. Starting from a saved result creates a chained view through the same designer.
- The enrichment preset keeps every right-side key for Right and Full JOINs so right-only records retain their identifiers. Manually chosen fields and order take precedence.
- A project view rename updates source references, enabled names and per-card JOIN settings atomically. Single and batch deletion disclose transitive dependents and retain their definitions disabled.
- Schema 22 JOIN definitions may carry typed source references. Bound JOINs retain their sources across display-name collisions. When a matching card extends a raw table pool, existing JOINs use the combined records while every bound card remains in that pool. Replacing a bound card or resolving a name with multiple candidates requires an explicit choice. Workspace imports and project copies remap raw card references. Portable configuration retains source kinds and names.
- Missing projection fields, keys or sources invalidate dependent JOINs. Upstream edits disclose newly broken dependents and require confirmation before deactivating enabled ones. Export reports unavailable views and supports explicitly confirmed partial output. Exporting an individual JOIN uses all filtered rows and displayed columns from that result.
- The designer supports source and key search, selective same-name matching, restoring a replaced key, bounded diagnostic samples, retry, and returning to a draft after adding a needed upstream field. It discloses JOIN input scope and gives early aggregate budget feedback.

### R5 — large-table protection

- Per-table pagination limits rendered DOM rows; page sizes: 50, 100, 250, 500 (enforced in `normalizeDoc`).
- Full filtered result is exported regardless of the current page.
- Source size is checked before parse: `sourceText.length * 2 > MAX_IMPORT_BYTES`.
- For slow parses (>800 ms elapsed), a Toast notification shows the parse time.
- Original text above 512 Ki characters uses at most 100 lines/10,000 characters of read-only preview; complete text remains the parse/save/export source. Ordinary-editor paste follows caret/selection semantics until the resulting source exceeds the threshold; paste into the read-only preview replaces the complete source.
- The full-source modal opens on explicit request, edits the complete source in a transaction, and provides find-next, replace-current, replace-all and line jump. Save commits once; Cancel/Escape makes no Store change. An unchanged save preserves the exact source and revision, including CRLF. Actual edits write using the source's dominant line ending. A matching one-step source undo is held in memory only when the previous raw source is at most 16 MiB; the application source limit remains 128 MiB.
- Large table-data/text parsing, querying, JOIN and XLSX run in cancellable embedded Workers; large HTML retains its DOMParser Window path. Error/cancel/stale source results cannot discard original text or overwrite a newer source.
- Non-table clipboard HTML does not force text onto Window. ImportEngine owns the DOMParser routing decision; a manual text parser remains authoritative even with an HTML table in the clipboard.
- At most 8 million cells in parsed datasets, combined selected/query/export tables; 1 million rows per JOIN; 256 MiB XLSX output. Budget failures are explicit, without silent truncation. These are implementation protection budgets, not universal capacity guarantees.
- The designer displays the current output size. Enabling views checks the full proposed preview selection against the same inclusive row and aggregate cell budgets in Window and Worker. Oversized definitions can be saved disabled.
- Pages reuse the same query and raw snapshot; only source/query/view/correction changes invalidate derived results. Worker full-query and Window page caches each have at most two entries. Complete parsed/filtered/JOIN tables stay in Worker; Window descriptors contain empty rows plus rowCount. Only current pages, at most the selected 50/100/250/500 rows per visible table, cross the boundary. Hidden large-mode tables send metadata only.
- All original raw text is retained, including CRLF for intercepted large paste/file input. XLSX exports full filtered results across pages.

### R6 — complete existing controls

- All Excel actions prepare the latest original source even when automatic parsing is disabled or skipped for large input. Reuse a matching completed parse (including corrections) or await the matching pending parse. Automatic format detection is the default; manual parser/header choices remain authoritative.
- Direct paste → Full Excel exports all rows/columns by default, subject to explicit table/column/JOIN export settings and existing resource budgets. Preview/page limits never truncate full export.
- The export lock covers parsing and serialization. Show each stage, preserve cancellation, and validate document/source/options again immediately before download. Failure, cancellation, changed source/options or tab switch cannot download an outdated result; keep original text recoverable.
- Export and card diagnostics share a matching pending extraction. Cancellation immediately releases both waiting operations and card busy feedback, even if the underlying parse responds late. A cancelled or superseded completion cannot publish tables/diagnostics or clear a newer extraction's busy state. Reported parse failures remain available to diagnostics; export may retry them.
- `QueryService.getExportTables` owns raw/full/preview table derivation in both Window and Worker. Raw ignores table selection, JOINs and filters; full uses its explicit checked-table/column options plus enabled views; preview exports all filtered/projected results regardless of page or collapse state. The selected raw tables and JOIN expansion share the existing pre-projection cell budget, and serialization retains its XLSX output budgets.
- "Export displayed columns": when `exportCols === 'shown'`, the shared export derivation projects focus columns during full export.
- Window and Worker share TableUtils column projection: preserve requested order, ignore missing columns, fall back to all columns when none are valid, and leave the original table unchanged.
- Export options (`exportOnlyChecked`, `exportCols`) are stored per-tab in the doc UI state and restored on tab changes.
- HTML clipboard state is scoped to the active source card via `docId` tracking in `lastPaste`; it is cleared when the active card/project changes or its plain text is edited.
- Large-source modal Cancel/Escape discards its draft. Save checks the opening card ID and source revision before one Store source transition; no pass-through synchronization function or second source owner is introduced.
- Cell corrections are persisted as a non-destructive overlay in `ui.cellEdits`, applied during `applyStoredCellEdits()`, and support session undo/redo.

### R7 — accessible responsive workbench

- Primary workflow: sidebar data tab → parse button → config tab/preview → export buttons (Import → Parse → Analyze → Export).
- Visible parse states via `parseStatus` element with ready/warning/error CSS classes.
- Status bar shows storage status, usage meter fill, and saved timestamp.
- Keyboard: tab activation (Enter/Space), rename (F2), close (Delete), arrow key navigation. Cards use ↑↓/Home/End for focus, Enter/Space for selection, F2/double-click for inline rename (Enter/blur saves, Esc cancels), Delete for removal and Alt+↑↓ or a drag handle for concatenation order; refreshes retain focus and do not interrupt a rename.
- Card lists are bounded and compact, with no duplicate source preview. Editing and participation are separate visible states. The source editor names its target and explains native caret/selection paste versus large-source whole-card replacement; new cards focus the source input.
- Card summaries show empty/pending/parsed/confirmation/error states with revision/strategy-matching counts. The project result header distinguishes participating/total cards and complete filtered preview counts from page counts. Excluded cards stay editable but do not contribute to preview/export. See the [interaction baseline](../testing/card-interaction-baseline.md).
- Shortcuts: Ctrl+Enter (parse), Ctrl+N (new tab), Ctrl+O (file import), Ctrl+S (save), Ctrl+Z/Ctrl+Y (undo/redo cell edits), Ctrl+A (select all), F2 (rename tab), ? (help).
- CSS rules for `prefers-reduced-motion: reduce` (animations/transitions set to 0.01 ms) and `forced-colors: active` (borders, selection outline).
- Mobile: below 760 px, the sidebar becomes a fixed drawer with a toggle button.

### R8 — open-source release quality

- Include README, license, privacy, security, contribution, conduct, changelog, architecture, user guide, roadmap, CI, and issue templates.
- One authoritative application file (`index.html`).
- Production test hooks and historical duplicate HTML files removed.
- Node's built-in test runner executes unit and integration files under `tests/`; `npm run test:e2e` runs the generated release in Chromium and reads exported XLSX files with a development-only reader. Release and architecture validation use their named npm scripts.
- CI runs Node tests on Node 20, 22, and 24, Chromium E2E on Node 22, LCOV coverage reporting on Node 24, and release plus architecture validation on Node 20.

## 4. v20 additions delivered

### Workbench and layout
- Redesigned workbench with a responsive layout, sidebar, and top navigation.
- Narrow-screen (<1100 px) and mobile (<760 px) breakpoints with a drawer sidebar and toggle button.
- Resizable source input editor with height persistence in `localStorage`.

### Import and parsing
- File selection via button and drag/drop import with automatic format detection from file extension.
- Thirteen parsers: CLI table-data, Data-Block, HTML, JSON, CLI multi-block, ASCII, Markdown/pipe, Excel-paste (TSV), CSV, semicolon-CSV, fixed-width, aligned fixed-width, plain text.
- Format candidates returned with heuristic ranking references; one-click format switching via the "Details" diagnostic dialog.
- Parse-time Toast notification when parsing exceeds 800 ms.
- `ROW_WIDTH_MISMATCH` diagnostics for mismatched rows (overflow preserved, short rows padded).
- CLI parser header expansion when rows have more columns than headers.
- Legacy `[PREFIX] table-data` markers supported.
- `rowspan` preservation in HTML tables and escaped Markdown pipe handling.

### v20.1.0 data correctness additions
- Added the aligned fixed-width parser for delimiter-free reports with `-` or `-`/`+` separator lines, multiple tables, separated header/data blocks, preserving `--` as cell text.
- Clear persisted cell-correction overlays and session history when source text, imported file, parser format, or header mode changes.
- Preserve HTML `rowspan` values across expanded rows, including combined `rowspan`/`colspan` cells.
- Emit long or unsafe numeric-looking strings as Excel text to preserve identifiers and precision.
- Treat a complete `/.../` filter token as one regular expression before processing pipe-based OR alternatives.

### Persistence and data safety
- Schema version 20 with single key `ota_v20_workspace` and legacy `v16_4_store` migration.
- `QuotaExceededError` detection with actionable error message in the status bar.
- `loadFailed` flag prevents destructive overwrite of corrupted workspaces.
- Temporary raw-data mode (`persistRaw`: false serializes empty raw strings, true persists full source).
- Storage bytes estimated as `json.length * 2` with a visual usage meter in the status bar.
- Clear local data removes all v20 and v16 legacy keys.
- Workspace import validates kind, schema forward-compatibility, doc count (≤100), and structural safety.
- Config import with title-based matching, automatic ID deduplication, and a prompt to create new docs for unmatched configs.
- Versioned workspace/configuration export in JSON format.

### JOIN engine
- All six JOIN types: Inner, Left, Right, Full, Semi, Anti.
- Compound keys via `JSON.stringify` of typed tuples; preserves `0` and `false`.
- Missing relation fields rejected; dependency cycle detection via DFS.
- Duplicate output headers normalized.
- JOIN editor enhancements: column search, "only selected" filter, drag-reorder output columns, auto-match relations, help panel.
- Match/unmatched row estimates and dependency chain visualization.
- View management with batch delete and batch JSON export.

### Table display and interaction
- Per-table pagination (50/100/250/500 rows per page) with page size persisted per tab.
- Column-header and row-header (transposed) preview orientation per table.
- Visual rectangular cell selection with auto-scroll, Ctrl+A for select-all.
- Cell inline editing with non-destructive overlay (`ui.cellEdits`), 100-step session undo/redo.
- Per-column contains filters with popover UI.
- Global, per-table, and highlight/only-highlighted filter modes with quoted filter values and regex support.
- Collapsible table cards with row/show/filter counters.

### Export and copy
- Raw, full, and filtered-preview export to Excel (.xlsx) with sanitized sheet names.
- "Export displayed columns" semantics: `exportCols === 'shown'` projects focus columns.
- Per-tab export options: `exportOnlyChecked` (visible tables only) and `exportCols`.
- Copy: eight selectable text formats (default/TSV, CSV, Markdown, ASCII, `json-inline`, `json-expanded`, `lua-inline`, `lua-expanded`) plus HTML clipboard content; legacy `json` is equivalent to `json-expanded`, and JSON/Lua HTML is a code block rather than a table.
- Spreadsheet formula-prefix protection (`spreadsheetSafe` toggle) applies to spreadsheet-oriented copy formats and not to Lua.
- Workspace and configuration JSON export.

### Accessibility and UX
- Keyboard shortcuts: Ctrl+Enter (parse), Ctrl+N (new tab), Ctrl+O (file import), Ctrl+S (save), Ctrl+Z/Ctrl+Y (undo/redo), Ctrl+A (select all), F2 (rename tab), ? (help).
- Tab activation (Enter/Space), rename (F2), close (Delete), arrow key navigation, drag-reorder.
- `prefers-reduced-motion: reduce` and `forced-colors: active` CSS media query support.
- Toast notifications for parse time, save status, copy count, and errors.
- Status bar with storage status, usage meter, and saved timestamp.
- Parse status indicator with ready/warning/error visual states.

### Repository and testing
- Unit and integration tests cover parser, copy/export, Store/dispatch/source/tab lifecycle, JOIN, QueryService, UI controllers, build determinism, bootstrap, and accessibility contracts.
- `validate-release.cjs` checks version, script count, network-free output, accessibility markers, and required files; `validate-architecture.cjs` checks the Store command boundary, offline/large-data boundaries, schema/version consistency, manifest completeness, and deterministic output.
- GitHub Actions runs tests on `ubuntu-latest` with Node 20, 22, and 24, plus a Node 20 release-validation job.
- Repository metadata: README, LICENSE, changelog, architecture, user guide, roadmap, security, privacy, contribution, conduct, issue templates, pull request template.

### Sample data
- Three built-in CLI sample tables: Inventory (products/stock), Orders (customer orders), SystemLogs (log entries).

### v22.0.0 architecture improvements
- Extracted `FilterEngine` (pure filtering/highlighting/column-projection) and `TableBuilder` (preview table DOM construction) as independent modules.
- `App.proc()` reduced from ~100 lines to 7-line delegation to `FilterEngine`.
- Added `Store.transition` revision/source lifecycle metadata, explicit schema migrations, and UI command-boundary validation.
- Added the pure `QueryService` pipeline so preview and preview export share JOIN/filter/focus results and bounded cache keys.
- Added status/chip visibility, format-candidate explanations, dialog focus trapping, and deterministic version injection.
- Build manifest contains 42 source modules; all tests, architecture validation, and release validation pass without regression.

## 5. Explicit non-goals

- XLSX import.
- Remote URLs, database connectors, accounts, sharing, or synchronization.
- Full spreadsheet formulas or cell formatting.
- SQL, pivot tables, charts, or dashboards.
- Guaranteed durable storage beyond browser storage behavior.
- Native-app packaging.
- Virtual scrolling, Arrow/SQL engines, external-memory queries, and streaming XLSX; the product remains a bounded single-file offline workbench. Local Workers and IndexedDB are included by the 22.1 ADR.

These remain deferred in the roadmap while schema 22 and its supported migration paths remain in place.

### 桌面预览与关联工作流

- 切换表时恢复页码、滚动位置、字段搜索和有效选区。可按字段名或表名搜索，按选择或筛选状态缩小范围。表头拖动沿用显示列顺序。冻结列和显示别名只影响本次预览。
- 单元格支持精确包含和排除，按显示文本区分大小写，空值可匹配。这类条件只在当前页面会话生效。清空筛选保留高亮规则和列顺序，重新设置筛选前可撤销。表内查找按当前排序和显示列跨页循环。
- 原表与关联结果可分别导出当前表的所有匹配行及显示列。单独查看某表不改变工作区导出范围。
- JOIN 使用完整来源，显示预览和来源行数。多表草稿可逐步核对匹配、修改条件、删除步骤和撤销。删除导致下游缺键时必须显式指定替代字段。保存后 15 秒内可撤销最近一次未被后续视图变化覆盖的保存。
- 2K 验收覆盖 2560 × 1440 与 125% 缩放对应的 2048 × 1152 CSS 像素，同时保留窄窗口回退。
