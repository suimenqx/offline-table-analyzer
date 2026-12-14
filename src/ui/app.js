OTA.define('app', ["runtime","exporter","store","joiner","join-editor","clipboard","selection","filter-engine","table-builder","source-controller","cell-edit-controller","filter-controller","modal-controller","tab-controller","export-controller","dispatch","table-registry","keyboard-controller","view-manager","query-service","background-service","table-utils","extraction-session","preview-workbench"], ({$, createEl, escapeHtml, formatBytes, Tooltip, Toast}, {Exporter}, {APP_VERSION, WORKSPACE_SCHEMA_VERSION, COPY_FORMATS, Store}, {Joiner}, {JoinEditor}, {ClipboardFormatter}, {Select}, {FilterEngine}, {TableBuilder}, {SourceController}, {CellEditController}, {FilterController}, {ModalController}, {TabController}, {ExportController}, {dispatch}, {TableRegistry}, {KeyboardController}, {ViewManager}, {QueryService}, {BackgroundService}, {TableUtils}, {ExtractionSession}, {Workbench}) => {
/* Main App */
const App = {
    raw: [], rendered: [],
    sourceParseState: 'ready',
    tabDrag: { sourceId:null },
    _renderQueued: false,
    _renderPending: false,
    _renderGeneration:0,
    _jobGeneration:0,
    _regionSelection:null,
    _headerModeConfirmation:null,
    _diagnosticsRequest:0,
    showJob(label) {
        const id=++this._jobGeneration;
        const status=$('backgroundJob');if(status)status.hidden=false;
        if($('backgroundJobText'))$('backgroundJobText').textContent=label;
        return id;
    },
    finishJob(id) {if(id===this._jobGeneration && $('backgroundJob'))$('backgroundJob').hidden=true;},
    requestRender() {
        this._renderPending = true;
        if(this._renderQueued) return;
        this._renderQueued = true;
        const flush = () => {
            this._renderQueued = false;
            if(!this._renderPending) return;
            this._renderPending = false;
            this.renderPreview();
        };
        if(typeof setTimeout === 'function') setTimeout(flush, 0);
        else flush();
    },
    // Shared utilities (imported from runtime)
    escapeHtml,
    formatBytes,
    createNewTab(e) {
        TabController.createNew(e);
    },
    activateTab(id, force=false) {
        if(!id) return false;
        if(!Store.state.projects.some(p => p.id === id)) return false;
        if(!force && Store.state.activeProjectId === id) return false;
        const input = $('rawInput');
        if(input) dispatch('source:replace', { text:SourceController.readText(input) });
        return dispatch('project:activate', { id, force });
    },
    /** 选中卡片（左侧面板显示其内容，解析作用于它） */
    activateCard(id, force=false) {
        if(!id) return false;
        const project = Store.state.projects.find(p => p.cardIds.includes(id));
        if(!project) return false;
        if(!force && project.activeCardId === id) return false;
        const input = $('rawInput');
        if(input) dispatch('source:replace', { text:SourceController.readText(input) });
        return dispatch('card:activate', { id });
    },
    /** 卡片显隐（范围控制）：表池成员随显隐变化 */
    toggleCardVisible(id) {
        const card = Store.getCard(id);
        if(!card) return false;
        return dispatch('card:visible', { id, visible: card.visible === false });
    },
    init() {
        document.title = `Offline Table Analyzer v${APP_VERSION}`;
        Store.init(); Select.init();

        // --- Register Store -> UI event subscribers ---
        Store.onChange((event, payload) => {
            switch (event) {
                case 'state:changed':
                    this.updateWorkspaceSummary();
                    this.updateStorageStatus();
                    break;
                case 'project:created':
                case 'project:duplicated':
                case 'project:activated':
                    this.renderTabs();
                    this.loadDoc();
                    break;
                case 'project:removed':
                    for(const id of payload?.cardIds || []) BackgroundService.removeCard(id).catch(error => Toast.show(`卡片数据释放失败：${error.message}`, true));
                    this.renderTabs();
                    if (payload && payload.activeChanged) {
                        this.loadDoc();
                        const tab = Array.from(document.querySelectorAll('.doc-tab')).find(el => el.dataset.id === Store.getState().activeProjectId);
                        (tab || $('addTabBtn'))?.focus();
                    }
                    break;
                case 'project:reordered':
                    this.renderTabs();
                    break;
                case 'project:renamed':
                    this.renderTabs();
                    SourceController.renderCards();
                    this.requestRender();
                    break;
                case 'card:created':
                case 'card:duplicated':
                    // 新卡自动选中，并把键盘粘贴落点移到它的原文框。
                    SourceController.renderCards();
                    this.loadDoc();
                    $('rawInput')?.focus();
                    this.requestRender();
                    break;
                case 'card:removed':
                    if(Store.getCard(payload.id)) break;
                    BackgroundService.removeCard(payload.id).catch(error => Toast.show(`卡片数据释放失败：${error.message}`, true));
                    QueryService.clearCache();
                    if(payload.activeChanged) {
                        this.loadDoc();
                        if(!SourceController.focusCard(Store.getDocument()?.id)) {
                            const search = $('cardSearchRow');
                            (search && !search.hidden ? $('cardSearchInput') : $('addCardBtn'))?.focus();
                        }
                    } else {
                        SourceController.renderCards();
                        this.requestRender();
                    }
                    break;
                case 'card:undoChanged':
                    SourceController.renderCards();
                    break;
                case 'card:restored':
                    this.renderTabs();
                    SourceController.renderCards();
                    QueryService.clearCache();
                    // Finish any queued release before rebuilding this restored source.
                    BackgroundService.removeCard(payload.id).then(() => {
                        if(Store.getDocument()?.id !== payload.id) return;
                        this.loadDoc();
                        SourceController.focusCard(payload.id);
                    }).catch(error => Toast.show(`恢复卡片解析失败：${error.message}；完整原文仍保留`, true));
                    break;
                case 'card:renamed':
                case 'card:reordered':
                    SourceController.renderCards();
                    this.requestRender();
                    break;
                case 'card:visibilityChanged':
                    // 表池成员变化：显隐既改卡片区，也改 view 引用可用性标记与查询结果
                    SourceController.renderCards();
                    this.updChips();
                    this.requestRender();
                    break;
                case 'card:activated':
                    SourceController.renderCards();
                    this.loadDoc();
                    break;
                case 'source:textChanged':
                    SourceController.renderCards();
                    if (!payload || payload.docId === Store.getDocument()?.id) {
                        if(payload && payload.sourceRevision!==Store.getDocument()?.sourceRevision)break;
                        // A queued notification may describe a source already parsed and confirmed.
                        const source=Store.getDocument();
                        for(const key of ['_regionSelection','_headerModeConfirmation']) {
                            const choice=this[key];
                            if(choice && (choice.docId!==source?.id || choice.sourceRevision!==source?.sourceRevision || choice.text!==source?.raw)) this[key]=null;
                        }
                        if(this._getExtractionSession().invalidate({ifChanged:true})) {
                            // 作业级取消 + 只作废该卡的数据集（其他卡的数据不受影响）
                            if(payload && payload.docId) BackgroundService.removeCard(payload.docId);
                            TableRegistry.setResult(null);this.requestRender();
                        }
                        CellEditController.reset();
                        // Paste lifetime follows the source text, not the transition that
                        // happened to deliver it. Option toggles do not emit this event;
                        // any source event keeps the snapshot only while text still matches.
                        const text = payload && typeof payload.text === 'string' ? payload.text : '';
                        const keepPaste = Boolean(SourceController.getCurrentPaste(text));
                        if(!keepPaste) SourceController.clearLastPaste();
                        this.updatePasteSourceButton();
                        this.updateWorkspaceSummary();
                    }
                    break;
                case 'parse:stale':
                    Toast.show('解析结果已过期，请重新解析当前数据源', true);
                    break;
                case 'ui:changed':
                    SourceController.renderCards();
                    if (!payload || payload.replaced || ['globalFilter','columnFilters','rules','displayTables','enabledViews','previewModes','pageSize','previewTable','tablePages'].includes(payload.key)) this.requestRender();
                    this.updateWorkspaceSummary();
                    break;
                case 'views:changed':
                    this.updSelects();
                    this.updChips();
                    this.requestRender();
                    break;
                case 'parse:completed':
                    SourceController.renderCards();
                    this.updSelects();
                    this.updChips();
                    this.requestRender();
                    if (payload && payload.format !== 'error' && payload.elapsed > 800) {
                        Toast.show(`\u89e3\u6790\u5b8c\u6210 \u00b7 ${payload.elapsed} ms`);
                    }
                    break;
                case 'filter:changed':
                    this.requestRender();
                    break;
                case 'preview:changed':
                case 'cell:edited':
                case 'preview:renderRequested':
                    this.requestRender();
                    break;
                case 'workspace:saved':
                    this.updateStorageStatus(payload || {});
                    break;
                case 'workspace:restored':
                    this.renderTabs();this.loadDoc();
                    break;
                case 'workspace:saveFailed':
                    this.updateStorageStatus({ ok: false, message: payload && payload.error });
                    break;
                case 'ui:copyFormatChanged':
                    this.syncCopyFormatControl();
                    this.syncCopyHeaderControl();
                    break;
                case 'ui:copyHeadersChanged':
                    this.syncCopyHeaderControl();
                    break;
            }
        });

        // Listen for SourceController and cross-controller events
        if (typeof document !== 'undefined' && document.addEventListener) {
            document.addEventListener('ota:sourceFileLoaded', () => { this.run(); });
            document.addEventListener('ota:sourceParseRequested', () => { this.run(); });
            document.addEventListener('ota:sourceAutoParse', () => { this.run(); });
            document.addEventListener('ota:cardDiagnosticsRequested', event => { this.showCardDiagnostics(event.detail?.id); });
            document.addEventListener('ota:sourceParseState', (e) => {
                this.updateSourceParseState(e.detail && e.detail.state);
            });
            document.addEventListener('ota:pasteSourceChanged', () => {
                this.updatePasteSourceButton();
            });
            document.addEventListener('ota:formatChanged', (e) => {
                if (e.detail && e.detail.format) this.setImportFormat(e.detail.format);
            });
            document.addEventListener('ota:headerModeChanged', (e) => {
                if (e.detail && e.detail.mode) this.setHeaderMode(e.detail.mode);
            });
            document.addEventListener('ota:tabsChanged', () => {
                this.renderTabs();
                this.loadDoc();
            });
            document.addEventListener('ota:joinChanged', event => {
                const focusView = event.detail?.focusView;
                if(focusView && Store.getDocument()) {
                    const name = `JOIN:${focusView}`;
                    if(this._joinOnly?.cardId === Store.getDocument().id) this._joinOnly.name = name;
                    this._joinFocus = {name,cardId:Store.getDocument().id};
                    dispatch('ui:set',{key:'previewTable',value:name});
                }
                this.updSelects();
                this.updChips();
                this.requestRender();
            });
            document.addEventListener('ota:joinParseRequested', () => {
                this.requestRender();
            });
            document.addEventListener('ota:backgroundJob',e=>{
                if(e.detail.busy)this._exportJob=this.showJob(e.detail.label);
                else this.finishJob(this._exportJob);
            });
        }

        // --- Init sub-controllers ---
        SourceController.init();
        CellEditController.init();
        FilterController.init();
        ModalController.init();
        TabController.init();
        ExportController.init({confirmDraft:()=>JoinEditor.confirmExport(),prepareSource:()=>this.prepareExport(),
            onUnavailable:(views,exportRemaining)=>this.showJoinExportIssue(views,exportRemaining)});

        this.bindSidebar(); this.bindAccordions();
        this.bind(); this.renderTabs(); this.loadDoc();
        const narrow = window.matchMedia?.('(max-width: 760px)');
        if(narrow?.matches) this.setSidebarExpanded(false);
        narrow?.addEventListener?.('change', event => {
            if(event.matches && !$('joinDraft').hidden) this.setSidebarExpanded(false);
        });

        // Picker Logic
        $('previewArea').addEventListener('click', e => {
            if(!document.body.classList.contains('picker-active')) return;
            const th = e.target.closest('th');
            if(th && JoinEditor.lastFocusedInput) {
                // ... logic for picker ...
            }
        });
    },

    getAvailableTables() {
        return TableRegistry.getAvailableTables();
    },
    
    getCols(tableName) {
        return TableRegistry.getCols(tableName);
    },

    getImportSummaryItems() {
        const res = TableRegistry.getLastResult();
        if(!res.format || res.format === 'empty') return [];
        const tables = res.tables || [];
        const hasGeneratedHeaders = tables.some(t => t.meta && t.meta.generatedHeaders);
        const isLegacyCli = res.format === 'cli-table-data';
        const isMultiBlockCli = res.format === 'cli-multi-block';
        const headerText = isLegacyCli ? 'validflag 行' : (isMultiBlockCli ? (hasGeneratedHeaders ? 'CLI 表头 · 自动生成列名' : 'CLI 表头') : (hasGeneratedHeaders ? '自动生成 Column1...' : '已识别'));
        return [
            `格式: ${res.label || res.format}`,
            `表头: ${headerText}`
        ];
    },

    getTablePreviewMode(tableName) {
        const ui = Store.getActiveUI();
        return (ui.previewModes && ui.previewModes[tableName]) === 'row-header' ? 'row-header' : 'column-header';
    },

    setTablePreviewMode(tableName, mode) {
        const ui = Store.getActiveUI();
        const previewModes = Object.assign({}, ui.previewModes || {});
        previewModes[tableName] = mode === 'row-header' ? 'row-header' : 'column-header';
        dispatch('ui:set', { key:'previewModes', value:previewModes });
    },

    appendPreviewModeToggle(meta, tableName, mode) {
        const wrap = createEl('span', 'table-view-toggle');
        wrap.setAttribute('role','group');
        wrap.setAttribute('aria-label','预览方向');
        for(const [value,label] of [['column-header','列表头'],['row-header','行表头']]) {
            const button = createEl('button');
            button.type = 'button';
            button.textContent = label;
            button.dataset.previewControl = value;
            button.setAttribute('aria-pressed',String(mode === value));
            button.onclick = () => this.setTablePreviewMode(tableName, value);
            wrap.appendChild(button);
        }
        meta.appendChild(wrap);
    },

    shouldUseSingleTableView(tables=[]) {
        return TableBuilder.shouldUseSingleTableView(tables);
    },

    syncPreviewTablePicker(tables=[], singleTableView=false) {
        const picker = $('previewTablePicker');
        const select = $('previewTableSelect');
        if(!picker || !select) return '';
        picker.classList.toggle('active', singleTableView && tables.length > 0);
        select.innerHTML = '';
        if(!singleTableView || !tables.length) return '';
        const ui = Store.getActiveUI();
        const selected = tables.some(table => table.name === ui.previewTable) ? ui.previewTable : tables[0].name;
        if(ui.previewTable !== selected) dispatch('ui:set', { key:'previewTable', value:selected });
        tables.forEach(table => {
            const option = document.createElement('option');
            const rowCount = TableUtils.rowCount(table);
            const colCount = (table.headers || []).length;
            option.value = table.name;
            option.textContent = `${table.name} · ${rowCount.toLocaleString()} 行 × ${colCount} 列`;
            select.appendChild(option);
        });
        select.value = selected;
        select.title = `大数据单表模式：当前查看 ${selected}`;
        return selected;
    },

    updateWorkspaceSummary() {
        const title = $('workspaceTitle');
        const summary = $('datasetSummary');
        const project = Store.getActiveProject();
        JoinEditor.syncDraft();
        if(title) title.textContent = project ? `${project.title} · 表池` : '工作区为空';
        const cards = (project?.cardIds || []).map(id => Store.getCard(id)).filter(Boolean);
        const visibleCount = cards.filter(card => card.visible !== false).length;
        const preview = TableRegistry.getPreviewSummary();
        if(summary) {
            summary.textContent = `显示 ${visibleCount}/${cards.length} 张卡片 · ` + (preview
                ? `${preview.tableCount} 表 · ${preview.rowCount.toLocaleString()} 行`
                : '等待解析或更新结果');
            summary.title = `${summary.textContent}。统计当前筛选结果的全部记录，包含启用的 JOIN 视图。`;
        }
        if($('exportPrevBtn')) $('exportPrevBtn').title = preview
            ? '导出全部匹配行，包含所有页和启用的关联结果 · '+preview.tableCount+' 表 · '+preview.rowCount.toLocaleString()+' 行'
            : '导出当前筛选后的全部匹配行，包含所有页';
        this.updateAnalysisState();
        this.renderActiveFilterChips();
    },

    updateAnalysisState() {
        const el = $('analysisState');
        if(!el) return;
        const ui = Store.getActiveUI();
        const filterCount = Object.values(ui.valueFilters || {}).reduce((n,cols)=>n+Object.keys(cols).length,0) + (ui.globalFilter ? 1 : 0)
            + Object.values(ui.rules || {}).reduce((sum, rules) => sum + ['filter','hl','focus'].filter(key => {
                const value = rules && rules[key];
                return Array.isArray(value) ? value.length > 0 : Boolean(String(value || '').trim());
            }).length, 0)
            + Object.values(ui.columnFilters || {}).reduce((sum, columns) => sum + Object.values(columns || {}).filter(value => String(value || '').trim()).length, 0);
        const joins = Array.isArray(Store.getEnabledViews()) ? Store.getEnabledViews().length : 0;
        const edits = Object.values(ui.cellEdits || {}).reduce((sum, rows) => sum + Object.values(rows || {}).reduce((rowSum, cols) => rowSum + Object.keys(cols || {}).length, 0), 0);
        const status = `过滤 ${filterCount} · JOIN ${joins} · 修订 ${edits}`;
        if(el.textContent !== status) el.textContent = status;
    },

    renderActiveFilterChips() {
        const container = $('activeFilterChips');
        if(!container) return;
        if(typeof container.replaceChildren === 'function') container.replaceChildren();
        else container.innerHTML = '';
        const ui = Store.getActiveUI();
        const sync=()=>{
            const next=Store.getActiveUI();
            $('globalFilter').value=next.globalFilter || '';
            $('checkOnlyHl').checked=!!next.onlyHighlighted;
            this.syncRules();
        };
        const add=(label,clear,edit)=>{
            const chip=createEl('span','filter-chip');
            const caption=createEl('button','filter-chip-label'),remove=createEl('button','filter-chip-remove');
            caption.type=remove.type='button';
            caption.textContent=label;
            caption.title='编辑 '+label;
            caption.onclick=()=>edit(caption);
            remove.title='移除 '+label;
            remove.setAttribute('aria-label',remove.title);
            remove.textContent='×';
            remove.onclick=()=>{clear();sync();};
            chip.appendChild(caption);
            chip.appendChild(remove);
            container.appendChild(chip);
        };
        const change=(title,value,apply)=>caption=>{
            const input=createEl('input');
            input.type='text';
            input.value=value;
            input.setAttribute('aria-label',title);
            caption.replaceWith(input);
            const finish=()=>{
                input.replaceWith(caption);
                caption.focus();
            };
            input.onkeydown=e=>{
                if(e.isComposing || !['Enter','Escape'].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                input.onblur=null;
                finish();
                if(e.key==='Enter') {apply(input.value);sync();}
            };
            input.onblur=()=>input.replaceWith(caption);
            input.focus();
            input.select();
        };
        let active=!!(ui.globalFilter || ui.onlyHighlighted);
        if(ui.globalFilter) {
            const set=value=>dispatch('filter:global',{value});
            add('全局: '+ui.globalFilter,()=>set(''),change('全局筛选',ui.globalFilter,set));
        }
        if(ui.onlyHighlighted) add('只看高亮',()=>dispatch('ui:set',{key:'onlyHighlighted',value:false}),()=>this.setSidebarTab('config'));
        for(const [table,rules] of Object.entries(ui.rules || {})) {
            for(const field of ['filter','hl','focus']) {
                const value=rules?.[field];
                if(!(Array.isArray(value)?value.length:String(value || '').trim())) continue;
                if(field==='filter') active=true;
                const title=table+' · '+({filter:'行筛选',hl:'高亮',focus:'显示列'})[field];
                const set=value=>dispatch('rule:set',{table,field,value});
                add(title+' · '+(Array.isArray(value)?value.join(', '):value),()=>set(field==='focus'?[]:''),()=>{
                    $('targetTableSelect').value=table;
                    this.openTableRules(table);
                    $({filter:'filterInput',hl:'hlInput',focus:'focusColsInput'}[field]).focus();
                });
            }
        }
        for(const [table,columns] of Object.entries(ui.columnFilters || {})) {
            for(const [column,value] of Object.entries(columns || {})) {
                if(!String(value || '').trim()) continue;
                active=true;
                const set=value=>dispatch('filter:column',{table,column,value});
                add(table+'.'+column+': '+value,()=>set(''),anchor=>FilterController.show(table,column,anchor));
            }
        }
        for(const [table,columns] of Object.entries(ui.valueFilters || {})) {
            for(const [column,{value,exclude}] of Object.entries(columns)) {
                active=true;
                const set=value=>dispatch('filter:value',{table,column,value,exclude});
                const label=table+'.'+column+(exclude?' ≠ ':' = ');
                add(label+(value || '（空值）'),()=>set(),change(label,value,set));
            }
        }
        for(const view of Store.getEnabledViews() || []) add('JOIN: '+view,()=>dispatch('view:setEnabled',
            {enabledViews:Store.getEnabledViews().filter(name=>name!==view)}),()=>JoinEditor.editResult(view));
        if(active || Store.canUndoFilters()) {
            const reset=createEl('button','sm ghost');
            reset.type='button';
            reset.textContent=active?'清空筛选':'撤销清空筛选';
            reset.onclick=()=>{
                dispatch(active?'filter:reset':'filter:undoReset');
                sync();
            };
            if(container.prepend) container.prepend(reset);
            else container.appendChild(reset);
        }
    },

    updateStorageStatus(detail={}) {
        const shell=document.querySelector('.app-shell');if(shell)shell.inert=Store.restoring;
        const el = $('storageStatus');
        if(!el) return;
        const ok = detail.ok !== false && !Store.lastSaveError;
        const bytes = Number(detail.bytes ?? Store.storageBytes) || 0;
        if(Store.restoring || Store.saving || Store.cleaning){el.textContent=Store.restoring?'正在恢复完整原文…':Store.cleaning?'正在清理旧原文…':'正在保存完整原文…';return;}
        const message = ok && Store.state.persistRaw === false ? '原文仅保留在当前页面 · 规则已保存' : detail.message || (ok
            ? `已保存 · ${this.formatBytes(bytes)}`
            : Store.lastSaveError || '保存失败');
        el.textContent = message;
        el.style.color = ok ? '' : 'var(--danger)';
        const fill = $('storageMeterFill');
        if(fill) {
            const ratio = Math.min(100, bytes / (5 * 1024 * 1024) * 100);
            fill.style.width = `${ratio}%`;
            fill.style.background = ratio > 85 ? 'var(--danger)' : ratio > 65 ? 'var(--warning)' : 'var(--accent)';
        }
    },

    updateImportSummary() {
        this.syncImportControls();
        const status = $('parseStatus');
        const text = $('parseStatusText');
        const details = $('diagnosticsBtn');
        const result = TableRegistry.getLastResult();
        this.sourceParseState = 'ready';
        const diagnostics = result.diagnostics || [];
        const issues = diagnostics.filter(item => (item.severity || item.level) !== 'info');
        const needsConfirmation = result.format === 'ambiguous';
        const failed = result.format === 'error';
        const unrecognized = Store.getDocument() && SourceController.readText().trim() && !result.tables?.length && !needsConfirmation && !failed;
        const attention = Boolean(Store.getDocument() && (needsConfirmation || failed || unrecognized || issues.length || result.diagnosticCount > diagnostics.length));
        if(status) {
            status.className = `parse-status ${needsConfirmation ? 'confirm' : failed ? 'error' : 'warning'}`;
            status.hidden = !attention;
        }
        if(text) {
            const headerReview=diagnostics.some(item=>item.code==='HEADER_AMBIGUOUS');
            const formatReview=diagnostics.some(item=>item.code==='FORMAT_REVIEW');
            const widthReview=diagnostics.some(item=>item.code==='ROW_WIDTH_MISMATCH');
            text.textContent = failed ? '解析失败' : needsConfirmation ? '请选择解析格式' : unrecognized ? '未识别表格，可手动选择格式'
                : headerReview ? '表格已显示，首行可切换' : widthReview ? '列数不一致，内容已保留'
                    : formatReview ? '已显示最匹配结果，请检查' : diagnostics.length ? `${result.diagnosticCount ?? diagnostics.length} 项解析提示` : '';
        }
        if(details) {
            const hasQuickChoice=diagnostics.some(item=>['FORMAT_AMBIGUOUS','HEADER_AMBIGUOUS','FORMAT_REVIEW'].includes(item.code));
            details.textContent = hasQuickChoice ? '调整解析' : failed ? '查看错误' : '查看详情';
            details.classList.toggle('hidden', !attention);
        }
        const sourceDetails = $('sourceDiagnosticsBtn');
        if(sourceDetails) sourceDetails.disabled = !Store.getDocument() || !result.format || result.format === 'empty';
        this.updatePasteSourceButton();
        this.updateWorkspaceSummary();
    },

    updatePasteSourceButton() {
        const button = $('pasteSourceBtn');
        if(!button) return;
        const text = $('rawInput') ? SourceController.readText() : '';
        const snapshot = SourceController.getCurrentPaste(text);
        if(snapshot) button.classList.remove('hidden');
        else button.classList.add('hidden');
        if(snapshot) {
            const count = (snapshot.types || []).length;
            button.title = `${snapshot.kind === 'file' ? '查看导入文件' : '查看粘贴源'} · ${count} 种剪贴板格式`;
        }
    },

    updateSourceParseState(state) {
        if (!state || state === 'ready') return;
        this.sourceParseState = state;
        const status = $('parseStatus');
        const text = $('parseStatusText');
        const details = $('diagnosticsBtn');
        if (status) {
            status.className = 'parse-status pending';
            status.hidden = state === 'manual' || !Store.getDocument() || !SourceController.readText().trim();
        }
        if (details) details.classList.add('hidden');
        if ($('sourceDiagnosticsBtn')) $('sourceDiagnosticsBtn').disabled = true;
        if (!text) return;
        text.textContent = state === 'pending' ? '等待解析' : state === 'large' ? '数据较大，请手动解析' : '';
    },

    syncImportControls() {
        const ui = Store.getActiveUI();
        const formatSelect = $('formatSelect');
        const headerSelect = $('headerModeSelect');
        if(formatSelect) formatSelect.value = ui.importFormat || 'auto';
        if(headerSelect) {
            headerSelect.value = ui.importHeaderMode || 'auto';
            const manualFormat = formatSelect ? formatSelect.value : 'auto';
            const parsedFormat = TableRegistry.getLastResult() && TableRegistry.getLastResult().format;
            const isCli = ['cli-table-data', 'cli-multi-block'].includes(manualFormat) || (manualFormat === 'auto' && ['cli-table-data', 'cli-multi-block'].includes(parsedFormat));
            headerSelect.disabled = !Store.getDocument() || isCli;
        }
        const autoParseToggle = $('autoParseToggle');
        if (autoParseToggle) autoParseToggle.checked = ui.autoParse !== false;
        if (SourceController._syncControls) SourceController._syncControls();
    },

    setHeaderMode(mode) {
        if(!Store.getDocument()) return false;
        this._headerModeConfirmation=null;
        const current = Store.getActiveUI().importHeaderMode || 'auto';
        if(current !== mode) this.invalidateCellEdits();
        dispatch('import:setHeaderMode', { mode });
        this.syncImportControls();
        this.run();
    },

    setImportFormat(format) {
        if(!Store.getDocument()) return false;
        this._regionSelection=null;
        this._headerModeConfirmation=null;
        const next = format || 'auto';
        const current = Store.curr().ui.importFormat || 'auto';
        if(current !== next) this.invalidateCellEdits();
        dispatch('import:setFormat', { format: next });
        this.syncImportControls();
        this.run();
    },

    applyParseCandidate(candidate) {
        if(!candidate || !Store.getDocument()) return false;
        if(candidate.kind==='header-mode' || candidate.kind==='region-set') {
            dispatch('preview:clearSorts');
            this.rememberRegionSelection(candidate.regionSelection);
            if(candidate.kind==='header-mode') {
                this.invalidateCellEdits();
                this.rememberHeaderMode(candidate.headerMode);
            }
            return this.run();
        }
        return this.setImportFormat(candidate.id);
    },

    focusFormatChoices() {
        const area=$('previewArea');
        const findNotice=node=>{
            if(node?.className?.split(/\s+/).includes('parse-feedback'))return node;
            for(const child of node?.children||[]) {const nested=findNotice(child);if(nested)return nested;}
            return null;
        };
        const find=node=>{
            for(const child of node?.children||[]) {
                if(child.tagName==='BUTTON' && !['解析详情','选中卡片'].includes(child.textContent))return child;
                const nested=find(child);if(nested)return nested;
            }
            return null;
        };
        const first=find(findNotice(area));
        if(!first)return false;
        first.focus?.({preventScroll:true});
        first.scrollIntoView?.({block:'center'});
        return true;
    },

    setCopyFormat(format='default') {
        dispatch('ui:copyFormat', { format });
        this.syncCopyFormatControl();
        this.syncCopyHeaderControl();
        Toast.show(`复制格式：${ClipboardFormatter.label(Store.state.copyFormat)}`);
    },

    syncCopyFormatControl() {
        const format = Store.state.copyFormat || 'default';
        const el = $('copyFormatSelect');
        if(el) el.value = format === 'json' ? 'json-expanded' : format;
        const label = $('copySettingsLabel');
        if(label) {
            const display = format === 'default' ? 'TSV' : ClipboardFormatter.label(format);
            label.textContent = `复制: ${display}`;
        }
    },

    syncCopyHeaderControl() {
        const el = $('copyHeadersToggle');
        if(!el) return;
        const { copyFormat, copyWithHeaders } = Store.getState();
        const needsHeaders = ClipboardFormatter.isRecordFormat(copyFormat);
        el.setAttribute('aria-checked', String(needsHeaders || copyWithHeaders !== false));
        el.disabled = needsHeaders;
        el.title = needsHeaders
            ? 'JSON 和 Lua 格式使用表头作为字段名，因此始终包含表头'
            : '复制选中区域时是否包含列名';
    },

    getParseOptions() {
        const d = Store.getDocument();
        const ui = Store.getActiveUI();
        const text = SourceController.readText();
        const last = SourceController.getCurrentPaste(text) || {};
        const html = last.html || '';
        const formatEl = $('formatSelect');
        const headerEl = $('headerModeSelect');
        const format = (formatEl && formatEl.value) || ui.importFormat || 'auto';
        const storedHeaderMode=(headerEl && headerEl.value) || ui.importHeaderMode || 'auto';
        const confirmation=this._headerModeConfirmation;
        const confirmationMatches=d && confirmation && confirmation.docId===d.id && confirmation.sourceRevision===d.sourceRevision && confirmation.text===text;
        const headerMode=confirmationMatches?confirmation.mode:storedHeaderMode;
        const selectedRegion=this._regionSelection;
        const regionSelection=d && selectedRegion && selectedRegion.docId===d.id && selectedRegion.sourceRevision===d.sourceRevision && selectedRegion.text===text
            ? selectedRegion.selection
            : null;
        return { html, format, headerMode, regionSelection };
    },

    getSourceContext(text=SourceController.readText()) {
        const doc=Store.getDocument();
        if(!doc) return null;
        return {docId:doc.id,sourceRevision:doc.sourceRevision,text,options:this.getParseOptions(),
            config:{format:doc.ui.importFormat || 'auto', headerMode:doc.ui.importHeaderMode || 'auto'}};
    },

    /** Resolve the current parse and return a validator for the eventual download. */
    async prepareExport() {
        const doc=Store.getDocument();
        if(!doc) { Toast.show('请先新增卡片并导入数据', true); return null; }
        const extraction=await this._extractSource({reuse:true});
        if(!extraction) return null;
        extraction.validate();
        const scope=TableRegistry.getProjectSources();
        const pooled=TableRegistry.isBackground();
        const otherSources=pooled && (!doc.raw || doc.visible === false) && scope.visible.some(card=>card.id!==doc.id);
        if(!extraction.ok && !(extraction.failed && otherSources)) return null;
        const noVisibleTables=pooled ? !scope.visible.length : !TableRegistry.getQueryTables().length;
        if(noVisibleTables || (!TableRegistry.getRaw().length && !otherSources)){
            if(TableRegistry.getFormat()==='ambiguous')Toast.show(`请先确认卡片“${doc.title}”的解析格式，再导出 Excel`,true);
            else Toast.show('无数据可导出',true);
            return null;
        }
        const sources=JSON.stringify(scope);
        return {validate() {
            extraction.validate();
            if(JSON.stringify(TableRegistry.getProjectSources()) !== sources) throw new Error('参与导出的卡片或解析设置已变化，请重试');
        }};
    },

    showPasteSource() {
        const text = $('rawInput') ? SourceController.readText() : '';
        const snapshot = SourceController.getCurrentPaste(text);
        if(!snapshot) {
            Toast.show('当前没有与输入内容对应的粘贴源', true);
            this.updatePasteSourceButton();
            return;
        }
        const result = TableRegistry.getLastResult() || {};
        const usesHtml = Boolean(snapshot.html && snapshot.hasHtmlTable && result.format === 'html-table');
        const selectedType = usesHtml ? 'text/html' : snapshot.plain ? 'text/plain' : '未确定';
        const selectedLabel = usesHtml ? 'HTML 表格' : selectedType === 'text/plain' ? '纯文本' : '未确定';
        const sourceLabel = snapshot.kind === 'file'
            ? `文件导入${snapshot.fileName ? `：${this.escapeHtml(snapshot.fileName)}` : ''}`
            : '用户粘贴';
        const typeRows = (snapshot.types || []).map(type => `<span class="clipboard-type">${this.escapeHtml(type)}</span>`).join('');
        const itemRows = (snapshot.items || []).map(item => `<div class="muted">项目：${this.escapeHtml(item.kind || '未知')} · ${this.escapeHtml(item.type || '未声明类型')}</div>`).join('');
        const fileRows = (snapshot.files || []).map(file => `<div class="muted">文件：${this.escapeHtml(file.name || '(未命名)')} · ${this.escapeHtml(file.type || '未知类型')} · ${Number(file.size || 0).toLocaleString()} 字节</div>`).join('');
        const formats = (snapshot.formats || []).map(format => {
            const label = format.type === 'text/plain' ? '纯文本' : format.type === 'text/html' ? 'HTML' : format.type === 'text/rtf' ? 'RTF' : format.type;
            const note = `${Number(format.length || 0).toLocaleString()} 字符${format.truncated ? ' · 仅显示前 200,000 字符' : ''}`;
            const preview = format.preview ? this.escapeHtml(format.preview) : '(空内容)';
            return `<section class="clipboard-format-block"><div class="clipboard-format-title"><strong>${this.escapeHtml(label)}</strong><span class="muted">${this.escapeHtml(format.type)} · ${note}</span></div><pre class="clipboard-source-preview">${preview}</pre></section>`;
        }).join('');
        const meta = `<div class="clipboard-source-meta"><div><strong>来源：</strong>${sourceLabel}</div><div><strong>实际解析：</strong>${this.escapeHtml(selectedLabel)} <span class="muted">(${this.escapeHtml(selectedType)})</span></div><div><strong>HTML 表格：</strong>${snapshot.hasHtmlTable ? '是' : '否'}</div><div><strong>可用格式：</strong>${typeRows || '<span class="muted">未声明</span>'}</div>${itemRows}${fileRows}</div>`;
        this.modal('粘贴源诊断', `${meta}<div class="clipboard-source-warning">原始内容仅以代码文本显示，不会执行其中的 HTML、脚本或其他格式。</div><div class="clipboard-source-formats">${formats || '<div class="muted">没有可显示的文本格式内容</div>'}</div>`);
    },


    getPreviewProcessedTables() {
        const doc = Store.curr();
        return QueryService.getPagePreview({
            rawTables: TableRegistry.getQueryTables(),
            globalViews: Store.getViews(),
            ui: Store.getActiveUI(),
            docId: doc?.id,
            sourceRevision: doc?.sourceRevision,
            stateRevision: Store.revision,
            viewRevision: Store.viewRevision,
            queryRevision: Store.queryRevision,
        }).tables;
    },

    invalidateCellEdits() {
        if(!Store.clearCellEdits()) return false;
        CellEditController.reset();
        Toast.show('源数据或解析方式已变化，旧单元格修订已清除');
        return true;
    },




    applySidebarTab(tabName='data', persist=true) {
        const next = tabName === 'config' ? 'config' : 'data';
        const tabBtns = document.querySelectorAll('[data-tab-btn]');
        const panes = document.querySelectorAll('.sidebar-pane');
        tabBtns.forEach(btn => {
            const active = btn.dataset.tabBtn === next;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
            btn.tabIndex = active ? 0 : -1;
        });
        panes.forEach(pane => {
            pane.classList.toggle('active', pane.dataset.tab === next);
        });
        if(persist) {
            dispatch('ui:set', { key:'sidebarTab', value:next });
        }
    },

    setSidebarTab(tabName='data') {
        this.applySidebarTab(tabName, true);
    },

    setSidebarExpanded(expanded) {
        const sidebar = $('sidebar');
        const toggle = $('sidebarToggle');
        const mobile = $('toggleSidebarMobileBtn');
        sidebar.classList.toggle('collapsed', !expanded);
        toggle.title = expanded ? '折叠控制面板' : '展开控制面板';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.setAttribute('aria-expanded', String(expanded));
        mobile?.setAttribute('aria-expanded', String(expanded));
        if(!expanded && mobile?.offsetWidth && sidebar.contains(document.activeElement)) mobile.focus();
    },

    bindSidebar() {
        const sidebar = $('sidebar');
        const toggle = $('sidebarToggle');
        const toggleSidebar = () => this.setSidebarExpanded(sidebar.classList.contains('collapsed'));
        const mobile = $('toggleSidebarMobileBtn');
        if(mobile) mobile.onclick = () => {
            toggleSidebar();
            if(!sidebar.classList.contains('collapsed')) sidebar.querySelector('[data-tab-btn][aria-selected="true"]')?.focus();
        };
        if($('persistRawToggle'))$('persistRawToggle').onchange=e=>dispatch('ui:persistRaw',{enabled:e.target.checked});
        if($('cancelJobBtn'))$('cancelJobBtn').onclick=()=>{
            this._getExtractionSession().cancel();this._renderGeneration++;
            if($('backgroundJob'))$('backgroundJob').hidden=true;
            if($('previewArea'))$('previewArea').setAttribute('aria-busy','false');
            Toast.show('操作已取消，完整原文仍保留');
        };
        if(toggle) {
            toggle.onclick = (e) => {
                if(e.detail > 1) return;
                toggleSidebar();
            };
            toggle.ondblclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
            };
        }
        const handleSidebarTabClick = e => {
            const btn = e.target.closest('[data-tab-btn]');
            if(!btn) return;
            e.preventDefault();
            e.stopPropagation();
            if(sidebar.classList.contains('collapsed')) this.setSidebarExpanded(true);
            this.applySidebarTab(btn.dataset.tabBtn, true);
        };
        const tabs = Array.from(document.querySelectorAll('[data-tab-btn]'));
        tabs.forEach((btn, index) => {
            btn.onclick = handleSidebarTabClick;
            btn.onkeydown = event => {
                const next = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:tabs.length-1}[event.key];
                if(next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                const target = tabs[(next + tabs.length) % tabs.length];
                target.click();
                target.focus();
            };
            btn.disabled = false;
            btn.removeAttribute('disabled');
            btn.setAttribute('type', 'button');
        });
        this.applySidebarTab(Store.getActiveUI().sidebarTab || 'data', false);
    },

    bindAccordions() {
        document.querySelectorAll('.acc-head').forEach(head => {
            head.onclick = () => {
                const item = head.parentElement;
                item.classList.toggle('open');
                head.setAttribute('aria-expanded', String(item.classList.contains('open')));
            };
        });
    },

    /** Native disclosures keep ordinary buttons and tab navigation; close before an
     * action runs so dialogs restore focus to a visible summary, not a hidden item. */
    bindToolMenus() {
        const menus = Array.from(document.querySelectorAll('details[data-menu]'));
        const close = (menu, restore=false) => {
            if(!menu.open) return;
            menu.open = false;
            if(restore) menu.querySelector('summary')?.focus();
        };
        for(const menu of menus) {
            menu.addEventListener('click', event => {
                if(event.target.closest('button')) close(menu, true);
            }, true);
            menu.addEventListener('keydown', event => {
                if(event.key === 'Escape' && menu.open) {
                    event.preventDefault(); event.stopPropagation(); close(menu, true);
                }
            });
            menu.addEventListener('toggle', () => {
                if(menu.open) for(const other of menus) if(other !== menu) close(other);
            });
        }
        document.addEventListener('click', event => {
            for(const menu of menus) if(!menu.contains(event.target)) close(menu);
        });
        document.addEventListener('focusin', event => {
            for(const menu of menus) if(!menu.contains(event.target)) close(menu);
        });
    },

    bind() {
        this.bindToolMenus();
        Workbench.init(name=>{
            const picker=$('previewTableSelect');
            if($('previewTablePicker').classList.contains('active')) {
                picker.value=name;
                picker.onchange({target:picker});
            } else this.navigateTable(name);
        },()=>this.requestRender());
        $('fieldScope').onchange=()=>this.renderFieldMatches();
        $('clearFieldSearch').onclick=()=>{
            $('fieldFinder').value=$('fieldScope').value='';
            this.renderFieldMatches();
            $('fieldFinder').focus();
        };
        $('fieldFinder').oninput = () => {this.fieldLimit=100;this.renderFieldMatches();};
        $('previewArea').addEventListener('ota:fieldsChanged',()=>this.renderFieldMatches());
        $('fieldFinder').onkeydown = event=>{
            if(event.key==='Enter' && !event.isComposing) $('fieldMatches').querySelector('button[data-field]')?.click();
        };
        $('fieldRules').onclick = () => this.openTableRules($('fieldRules').dataset.name);

        $('navAll').onclick = () => this.navigateTable('');
        $('tableNavSearch').oninput = () => this.filterTableLinks();
        $('tableNavSearch').onkeydown = event=>{
            if(event.isComposing) return;
            if(event.key==='Enter') {
                const first = $('tableLinks').querySelector('button:not([hidden])');
                if(first) first.click();
                else Toast.show('没有匹配的表，请换个关键词');
            }
        };
        $('resetWidths').onclick = () => {
            this.columnWidths = new WeakMap();
            this.requestRender();
        };
        const addTabBtn = $('addTabBtn');
        if(addTabBtn) {
            addTabBtn.type = 'button';
            addTabBtn.onclick = e => TabController.createNew(e);
        }
        const doParse = () => {
            SourceController.clearAutoParse();
            this.run();
        };
        const doClear = () => {
            SourceController.clearAutoParse();
            SourceController.displayText('');
            SourceController.clearLastPaste();
            dispatch('source:replace', { text:'' });
            this.run();
        };
        $('parseBtn').onclick = doParse;
        $('clearBtn').onclick = doClear;
        const pasteSourceBtn = $('pasteSourceBtn');
        if(pasteSourceBtn) pasteSourceBtn.onclick = () => this.showPasteSource();
        const diagnosticsBtn = $('diagnosticsBtn');
        if(diagnosticsBtn) diagnosticsBtn.onclick = () => { if(!this.focusFormatChoices())this.showDiagnostics(); };
        if($('sourceDiagnosticsBtn')) $('sourceDiagnosticsBtn').onclick = () => this.showDiagnostics();
        if($('ruleHelpBtn')) $('ruleHelpBtn').onclick = () => this.showRuleHelp();
        const formatSelect = $('formatSelect');
        if(formatSelect) formatSelect.onchange = e => this.setImportFormat(e.target.value);
        const headerModeSelect = $('headerModeSelect');
        if(headerModeSelect) headerModeSelect.onchange = e => this.setHeaderMode(e.target.value);
        const autoParseToggle = $('autoParseToggle');
        if (autoParseToggle) autoParseToggle.onchange = e => {
            const enabled = e.target.checked;
            dispatch('ui:autoParse', { enabled });
            SourceController.clearAutoParse();
            if (enabled) SourceController.scheduleAutoParse({ text: SourceController.readText() });
            else this.updateSourceParseState('manual');
        };
        
        const loadSample = () => {
            SourceController.clearAutoParse();
            this.invalidateCellEdits();
            SourceController.displayText(`table-data Inventory
validflag ID      Product       Category    Stock   Price
 1        1001    Widget_A      Hardware    50      10.50
 1        1002    Widget_B      Hardware    0       25.00
 1        1003    Gadget_X      Electronics 15      99.99
 1        1004    Gadget_Y      Electronics 5       150.00

table-data Orders
validflag OrderID CustID  ProdID  Qty   Status
 1        5001    C001    1001    5     Shipped
 1        5002    C002    1003    1     Pending
 1        5003    C001    1002    2     Backorder
 1        5004    C003    1001    10    Shipped

table-data SystemLogs
validflag Time      Level   Message                 Code
 1        10:00:01  INFO    System started          0x00
 1        10:05:23  WARN    High memory usage       0x04
 1        10:15:00  ERROR   Connection timeout      0x99
 1        10:15:01  INFO    Retry connection...     0x00`);
            this.run();
        };
        const sampleBtn = $('sampleBtn'); if(sampleBtn) sampleBtn.onclick = loadSample;
        const sampleLink = $('sampleLink'); if(sampleLink) sampleLink.onclick = loadSample;

        // Note: rawInput, file import, drag/drop, fullscreen editor are now handled by SourceController.init()
        const modalOverlay = $('modalOverlay');
        if(modalOverlay) modalOverlay.addEventListener('click', e => { if(e.target === modalOverlay) this.closeModal(); });
        // Tab events handled by TabController.init()

        const inputBind = (id, k, subK) => $(id).oninput = e => {
            const val = e.target.type==='checkbox'?e.target.checked:e.target.value;
            if(subK) {
                if(k==='rules') {
                    const tbl=$('targetTableSelect').value;
                    if(tbl) dispatch('rule:set', { table:tbl, field:subK, value:val });
                } else dispatch('ui:set', { key:k, value:val });
            } else dispatch('ui:set', { key:k, value:val });
        };
        inputBind('globalFilter', 'globalFilter');
        inputBind('checkHl', 'enableHighlight');
        inputBind('checkOnlyHl', 'onlyHighlighted');
        inputBind('checkExpSelected', 'exportOnlyChecked');
        inputBind('expColSelect', 'exportCols');

        $('targetTableSelect').onchange = () => this.syncRules();
        inputBind('hlInput', 'rules', 'hl');
        inputBind('filterInput', 'rules', 'filter');
        $('focusColsInput').onchange = e => {
            const t = $('targetTableSelect').value;
            if(t) dispatch('rule:set', { table:t, field:'focus', value:e.target.value.split(',').filter(s=>s.trim()) });
        };

        $('tablesTrigger').onclick = () => this.modTables();
        $('viewsTrigger').onclick = () => this.modViews();
        $('newJoinBtn').onclick = () => JoinEditor.open();
        $('manageViewsBtn').onclick = () => ViewManager.modManageViews();
        $('selectColsBtn').onclick = () => this.modCols();
        $('themeBtn').onclick = () => dispatch('ui:theme');
        if($('helpBtn')) $('helpBtn').onclick = () => this.showHelp();
        if($('undoEditBtn')) $('undoEditBtn').onclick = () => CellEditController.undo();
        if($('redoEditBtn')) $('redoEditBtn').onclick = () => CellEditController.redo();
        if($('pageSizeSelect')) $('pageSizeSelect').onchange = e => {
            const ui = Store.curr().ui;
            dispatch('ui:set', { key:'pageSize', value:Number(e.target.value) || 100 });
            dispatch('ui:set', { key:'tablePages', value:{} });
        };
        if($('previewTableSelect')) $('previewTableSelect').onchange = e => {
            dispatch('ui:set', {key:'previewTable',value:e.target.value || ''});
        };

        if($('clearLocalDataBtn')) $('clearLocalDataBtn').onclick = async () => {
            if(!confirm('确定清除本浏览器中保存的全部工作区数据？建议先备份工作区。')) return;
            if(await dispatch('workspace:clearLocal')) {
                Toast.show('本地数据已清除，刷新页面后生效');
                $('storageStatus').textContent = '本地数据已清除';
            } else Toast.show(Store.lastSaveError || '清除失败', true);
        };
        document.addEventListener('ota:storage', event => this.updateStorageStatus(event.detail || {}));

        // Export/copy/workspace/config handled by ExportController.init()

        
        JoinEditor.init(name => this.rendered.find(table => table.name === name));
        JoinEditor.resumeSession(performance.getEntriesByType('navigation')[0]?.type === 'reload');
        window.addEventListener('pagehide',event=>{
            if(!event.persisted) JoinEditor.leavePage();
        });

        // Keyboard shortcuts — delegated to KeyboardController
        KeyboardController.init(this);
        window.addEventListener('beforeunload',event=>{
            if(JoinEditor.hasDraft() || Store.cleaning || (Store.getState().persistRaw!==false && (Store.saveTimer || Store.saving || Store.unsavedChanges))) {
                event.preventDefault();event.returnValue='';
            }
        });



    },

    loadDoc() {
        const d = Store.getDocument();
        const ui = Store.getActiveUI();
        SourceController.resetPendingInput();
        SourceController.clearLastPaste();
        CellEditController.reset();
        SourceController.displayText(d?.raw || '');
        // 没有选中卡片时保留空状态，禁止编辑/解析旧内容；新增与备份恢复仍可用。
        for(const id of ['rawInput','parseBtn','clearBtn','importSourceBtn','sourceFileInput','formatSelect','headerModeSelect','autoParseToggle','exportSourceBtn','exportRawBtn','exportFullBtn','exportFullCompactBtn','exportPrevBtn','sampleLink','sampleBtn','globalFilter','hlInput','filterInput','focusColsInput','targetTableSelect','selectColsBtn','checkHl','checkOnlyHl','checkExpSelected','expColSelect','pageSizeSelect']) {
            const control = $(id);
            if(control) control.disabled = !d;
        }
        $('globalFilter').value = ui.globalFilter || '';
        const formatSelect = $('formatSelect'); if(formatSelect) formatSelect.value = ui.importFormat || 'auto';
        const headerModeSelect = $('headerModeSelect'); if(headerModeSelect) headerModeSelect.value = ui.importHeaderMode || 'auto';
        $('checkHl').checked = ui.enableHighlight !== false;
        $('checkOnlyHl').checked = ui.onlyHighlighted || false;
        $('checkExpSelected').checked = ui.exportOnlyChecked || false;
        $('expColSelect').value = ui.exportCols || 'all';
        if($('pageSizeSelect')) $('pageSizeSelect').value = String(ui.pageSize || 100);
        if($('persistRawToggle')) $('persistRawToggle').checked = Store.state.persistRaw !== false;
        if($('checkFormulaSafe')) $('checkFormulaSafe').checked = Store.state.spreadsheetSafe !== false;
        if($('sidebar')) this.applySidebarTab(ui.sidebarTab || 'data',false);
        this.syncCopyFormatControl();
        this.syncCopyHeaderControl();
        this.updatePasteSourceButton();
        SourceController.renderCards();
        if(!d) {
            this._getExtractionSession().invalidate();
            this._regionSelection=null;this._headerModeConfirmation=null;
            TableRegistry.setResult(null);
            if($('backgroundJob')) $('backgroundJob').hidden=true;
            this.updSelects();this.updChips();this.updateImportSummary();
            this.renderPreview();this.updateStorageStatus();
            return;
        }
        if(Store.restoring) {
            if($('previewArea'))$('previewArea').textContent='正在恢复完整原文…';
            this.updateStorageStatus();return;
        }
        this.run(false);
        this.renderPreview();
        this.updateStorageStatus();
    },

    async showCardDiagnostics(id) {
        const card = Store.getCard(id);
        if(!card || Store.getDocument()?.id !== id) return false;
        const request = ++this._diagnosticsRequest;
        const revision = card.sourceRevision;
        // Activation is delivered through Store's existing batched events.
        await new Promise(resolve => setTimeout(resolve, 0));
        if(Store.getDocument()?.id !== id || Store.getCard(id)?.sourceRevision !== revision) return false;
        try {
            const extraction=await this._extractSource({reuse:true,retryFailed:false,render:false});
            if(!extraction || request !== this._diagnosticsRequest) return false;
            extraction.validate();
            if(TableRegistry.getFormat() === 'empty') return false;
            SourceController.focusCard(id, 'statusAction');
            this.showDiagnostics();
            return true;
        } catch(error) {
            if(!['AbortError','SourceChangedError'].includes(error.name)) Toast.show(`无法打开解析详情：${error.message || error}`, true);
            return false;
        }
    },

    showDiagnostics() {
        const result = TableRegistry.getLastResult();
        const fromPreview = Boolean(document.activeElement?.closest?.('.parse-feedback'));
        const candidates = (result.candidates || []).map((item,index) => {
            const score = Number.isFinite(item.score) ? `候选排序参考 ${item.score.toFixed(2)}` : '';
            const reason = item.reason || item.explanation || '依据解析器特征进行判断';
            const ambiguous = item.ambiguous || (item.risk && item.risk !== 'low');
            const requiresAction=item.kind==='region-set'||item.kind==='header-mode'||item.id!==result.format;
            const action=item.kind==='region-set'?'使用这些区域':item.kind==='header-mode'?'按此表头方式解析':'切换格式';
            const preview=item.preview?`<pre class="diagnostic-preview">${this.escapeHtml(item.preview)}</pre>`:'';
            return `<div class="diagnostic-item" style="display:flex;align-items:center;gap:10px;"><div style="flex:1;min-width:0;"><strong>${this.escapeHtml(item.label)}</strong><span class="muted" title="启发式排序参考值，不是正确概率">${item.manual ? '用户指定' : score}${ambiguous ? ' · 需确认' : ''}</span><div class="muted">${this.escapeHtml(reason)}</div>${preview}</div>${requiresAction ? `<button class="sm diagnostic-candidate-btn" type="button" data-candidate-index="${index}">${action}</button>` : '<span class="meta-tag">当前</span>'}</div>`;
        }).join('');
        const diagnostics = (result.diagnostics || []).map(item => `<div class="diagnostic-item"><strong>${this.escapeHtml(item.code || item.severity || item.level || '提示')}</strong><span>${this.escapeHtml(item.message || '')}</span></div>`).join('');
        const summary=result.diagnosticCount>result.diagnostics.length?`<p class="muted">共 ${result.diagnosticCount.toLocaleString()} 项提示，显示前 ${result.diagnostics.length} 项。完整原文仍保留。</p>`:'';
        this.modal('解析详情', `${summary}<div class="diagnostic-list">${candidates || '<div class="muted">没有格式候选信息</div>'}${diagnostics || '<div class="muted">未发现需要处理的数据问题</div>'}</div>`);
        document.querySelectorAll('.diagnostic-candidate-btn').forEach(button => {
            button.onclick = () => {
                const candidate=(result.candidates||[])[Number(button.dataset.candidateIndex)];
                if(!candidate)return;
                this.closeModal();
                if(fromPreview) $('parseBtn')?.focus({preventScroll:true});
                this.applyParseCandidate(candidate);
            };
        });
    },

    rememberRegionSelection(selection) {
        if(!selection){this._regionSelection=null;return;}
        const doc=Store.getDocument();
        if(!doc) return;
        this._regionSelection={docId:doc.id,sourceRevision:doc.sourceRevision,text:SourceController.readText(),selection};
    },

    rememberHeaderMode(mode) {
        const doc=Store.getDocument();
        if(!doc) return;
        this._headerModeConfirmation={docId:doc.id,sourceRevision:doc.sourceRevision,text:SourceController.readText(),mode};
    },

    showHelp() {
        this.modal('帮助与快捷键', `<div class="shortcut-grid">
            <span>解析当前数据源</span><kbd>Ctrl/⌘ Enter</kbd>
            <span>新建分析工程</span><kbd>Ctrl/⌘ N</kbd>
            <span>选择本地数据文件</span><kbd>Ctrl/⌘ O</kbd>
            <span>保存当前工作区</span><kbd>Ctrl/⌘ S</kbd>
            <span>撤销 / 重做单元格编辑</span><span><kbd>Ctrl/⌘ Z</kbd> <kbd>Ctrl/⌘ Y</kbd></span>
            <span>重命名当前工程</span><kbd>F2</kbd>
            <span>在当前表跨页查找</span><kbd>Ctrl/⌘ F</kbd>
            <span>上一表 / 下一表</span><kbd>Ctrl PageUp / PageDown</kbd>
            <span>返回最近查看的表</span><kbd>Alt + 反引号</kbd>
            <span>全选当前预览表</span><kbd>Ctrl/⌘ A</kbd>
            <span>聚焦上一张 / 下一张卡片</span><span><kbd>↑</kbd> <kbd>↓</kbd></span>
            <span>聚焦首张 / 末张卡片</span><span><kbd>Home</kbd> <kbd>End</kbd></span>
            <span>选中聚焦的卡片编辑</span><span><kbd>Enter</kbd> <kbd>Space</kbd></span>
            <span>卡片改名 / 删除</span><span><kbd>F2</kbd> <kbd>Delete</kbd></span>
            <span>调整卡片拼接顺序</span><kbd>Alt ↑ / ↓</kbd>
        </div><p>右键单元格可精确筛选或排除该值。右键表头可排序、冻结或隐藏列，拖动表头调整显示顺序。双击表名设置临时别名。精确筛选、冻结、别名和选区只在本次页面会话中保留。</p><p>卡片可双击改名，拖动手柄调整拼接顺序。眼睛按钮决定数据是否进入分析结果；隐藏的卡片仍可选中编辑。删除后 15 秒内可撤销最近一张卡片。</p>
        <p>卡片较多时可展开列表，选中卡片后自动收起；八张起可搜索卡片名称。搜索只影响左侧列表，清除后可调整拼接顺序。点击卡片的待确认或失败状态可直接打开解析详情。</p>
        <p>在原文框粘贴会插入到光标处或替换选区。点击原文标题旁的铅笔图标可带着当前选区全屏编辑。左侧显示原文行号，长行可开启“自动换行”。在原文框或完整编辑器中，Ctrl/⌘+F 查找，Ctrl/⌘+H 替换，Ctrl/⌘+G 跳到指定行。完整编辑器中按 Ctrl/⌘+S 保存，按 Esc 放弃草稿。超过 512 Ki 字符时，原文框显示只读预览，在预览中粘贴会替换整份原文。</p>
        <p>“工作区”菜单提供备份、恢复和本地保存设置。关闭“本地保存原文”后，原文只保留在当前页面，刷新后不会恢复；规则和界面偏好仍会保存。</p>
        <p class="muted">支持 JSON、CSV、TSV、HTML、Markdown、ASCII、固定宽度文本、CLI table-data 与 Data-Block。数据不会发送到网络。</p>`);
    },

    showRuleHelp() {
        this.modal('规则语法', `<p>高亮规则和行过滤作用于目标表；全局过滤作用于所有表。三者使用相同语法。</p>
        <div class="shortcut-grid">
            <span>包含文字</span><code>error</code>
            <span>字段等于 / 不等于</span><code>Status=OK / Status!=OK</code>
            <span>数值比较</span><code>CPU&gt;90</code>
            <span>字段包含</span><code>Msg:Error</code>
            <span>正则表达式</span><code>/err[0-9]+/</code>
            <span>排除匹配</span><code>!Status=OK</code>
            <span>满足任意条件（OR）</span><code>error|warn</code>
            <span>同时满足（AND）</span><code>Status=OK Qty&gt;0</code>
        </div>`);
    },

    _getExtractionSession() {
        if(!this._extractionSession) this._extractionSession=ExtractionSession.create({
            readContext:()=>this.getSourceContext(),
            onStart:({context,background})=>{
                if($('parseStatus')) $('parseStatus').hidden=true;
                if($('sourceDiagnosticsBtn')) $('sourceDiagnosticsBtn').disabled=true;
                if(!background) return;
                const job=this.showJob('正在后台解析完整原文…');
                SourceController.setCardParsing(context,true);
                if($('previewArea')) $('previewArea').setAttribute('aria-busy','true');
                return ()=>{
                    SourceController.setCardParsing(context,false);
                    this.finishJob(job);
                    if($('previewArea')) $('previewArea').setAttribute('aria-busy','false');
                };
            },
            onResult:({background,ok,error,render,elapsed})=>{
                SourceController.renderCards();
                this.updateImportSummary();
                if(ok) {
                    if(render) {
                        if(!background) {this.updSelects();this.updChips();}
                        this.requestRender();
                    }
                    if(!background && TableRegistry.getRaw().length && elapsed>800) Toast.show(`解析完成 · ${elapsed} ms`);
                    return;
                }
                if(background) this.requestRender();
                else {this.updSelects();this.updChips();this.renderPreview();}
                const msg=error.message || String(error);
                const friendly=
                    /超过.*128.*MiB|MAX_IMPORT/i.test(msg) ? '数据过大，请将输入控制在 128 MiB 以内' :
                    /quota|storage.*full/i.test(msg) ? '浏览器存储空间不足；当前数据仍在内存中，请立即备份工作区' :
                    /Unexpected.*token|JSON.*parse/i.test(msg) ? '数据格式无法识别，请尝试手动选择格式' :
                    /URI.*malformed/i.test(msg) ? '文件名包含不支持字符' : '';
                Toast.show(friendly || `解析失败：${msg}`,true);
            },
        });
        return this._extractionSession;
    },

    _extractSource(options={}) {
        if(!Store.getDocument()) return null;
        SourceController.clearAutoParse();
        const text=SourceController.readText();
        if(Store.getDocument().raw!==text) dispatch('source:replace',{text});
        return this._getExtractionSession().run(options);
    },

    run(render=true) {
        const extraction=this._extractSource({render});
        return extraction?.then?extraction.then(result=>!!result?.ok):!!extraction?.ok;
    },

    updSelects() {
        const s = $('targetTableSelect');
        const old = s.value; s.innerHTML = '';
        TableRegistry.getRaw().forEach(t => s.add(new Option(t.name, t.name)));
        Store.getViews().filter(v=>!Store.isManagedStep(v)).forEach(v => s.add(new Option(`JOIN:${v.view}`, `JOIN:${v.view}`)));
        if(old && Array.from(s.options).some(o=>o.value===old)) s.value=old;
        else if(s.options.length>0) s.selectedIndex=0;
        this.syncRules();
    },

    syncRules() {
        const t = $('targetTableSelect').value;
        const r = Store.getActiveUI().rules[t] || {};
        $('hlInput').value = r.hl || '';
        $('filterInput').value = r.filter || '';
        $('focusColsInput').value = (r.focus || []).join(', ');
    },

    updChips() {
        const ui = Store.getActiveUI();
        // 只显示表/视图名称，过滤掉误保存的字段名
        const tableNames = TableRegistry.getRaw().map(t => t.name);
        const tsRaw = ui.displayTables;
        const ts = (tsRaw===null || tsRaw===undefined) ? null : (tsRaw || []).filter(n => tableNames.includes(n));
        $('tablesTrigger').innerHTML = (ts===null) ? `<span class="chip" style="background:var(--bg-hover); color:var(--text-secondary); border-color:transparent;">默认全显</span>` : (ts.length ? ts.map(n=>`<span class="chip">${this.escapeHtml(n)}</span>`).join('') : `<span class="placeholder">无</span>`);
        const viewNames = Store.getViews().map(v => v.view);
        const vsRaw = Store.getEnabledViews();
        const vs = vsRaw.filter(v => viewNames.includes(v));
        if(vs.length !== vsRaw.length) dispatch('view:setEnabled', { enabledViews:vs });
        const catalog = vs.length ? TableRegistry.getAvailableRawTables() : [];
        const warnings = new Set();
        $('viewsTrigger').innerHTML = vs.length ? vs.map(n=>{
            const cfg = Store.getViews().find(v => v.view === n);
            const status = Joiner.describeView(catalog, cfg, Store.getViews());
            const reason = this.escapeHtml(status.error || '');
            if (status.error) warnings.add(`${n} · ${status.error}`);
            const label = status.error ? ' · 不可用' : '';
            return `<span class="chip${status.error ? ' view-unavailable' : ''}" title="${reason}">${this.escapeHtml(n)}${label}</span>`;
        }).join('') : `<span class="placeholder">${viewNames.length ? '选择要启用的视图' : '创建第一个 JOIN 视图'}</span>`;
        const notice = $('joinWarning');
        if (notice) {
            const message = warnings.size ? [...warnings, '请恢复来源或字段，也可在管理中停用受影响的视图。'].join('\n') : '';
            if (notice.textContent !== message) notice.textContent = message;
            notice.hidden = !message;
        }
    },

    showJoinExportIssue(views,exportRemaining) {
        const names = new Set(views.map(view=>view.name));
        const rows = views.map(view=>`<li><strong>${escapeHtml(view.name)}</strong> · ${escapeHtml(view.error)}</li>`).join('');
        ModalController.show('有 JOIN 视图无法导出',`
            <ul class="join-export-issues">${rows}</ul>
            <div class="join-export-actions">
                <button type="button" id="repairJoinExport">修复视图</button>
                <button type="button" id="disableJoinExport">停用这些视图</button>
                ${exportRemaining ? '<button type="button" id="exportRemainingJoin">只导出其余表</button>' : ''}
            </div>`);
        $('repairJoinExport').onclick = () => {
            const index = Store.getViews().findIndex(view=>view.view === (views[0].repairView || views[0].name));
            ModalController.close();
            if(index >= 0) JoinEditor.open(index);
        };
        $('disableJoinExport').onclick = () => {
            dispatch('view:setEnabled',{enabledViews:Store.getEnabledViews().filter(name=>!names.has(name))});
            ModalController.close();
        };
        if(exportRemaining) $('exportRemainingJoin').onclick = () => {ModalController.close();exportRemaining();};
    },

    openTableRules(table) {
        $('targetTableSelect').value=table;
        this.syncRules();
        this.setSidebarTab('config');
        const trigger=document.querySelector('[aria-controls="ruleSettingsBody"]');
        if(trigger.getAttribute('aria-expanded')!=='true') trigger.click();
        $('filterInput').focus();
    },
    renderFieldMatches() {
        const list = $('fieldMatches');
        const query = $('fieldFinder').value.trim().toLowerCase();
        list.innerHTML = '';
        let count = 0;
        const tables=new Set();
        const ui=Store.getActiveUI(), scope=$('fieldScope').value, groups=new Map(), matches=[];
        for(const header of this.fieldHeaders || []) {
            const name = header.closest('table').dataset.tableName;
            const field = header.dataset.filterColumn;
            if(query && !(name+'.'+field).toLowerCase().includes(query)) continue;
            const filtered=!!(ui.columnFilters?.[name]?.[field] || ui.valueFilters?.[name]?.[field]);
            const picked=header.dataset.pick ? header.getAttribute('aria-pressed')==='true' : ui.rules[name]?.focus?.includes(field);
            if(scope==='filtered' && !filtered || scope==='picked' && !picked) continue;
            tables.add(name);
            matches.push(field);
            if(++count > (this.fieldLimit || 100)) continue;
            if(!groups.has(name)) {
                const group=createEl('details'), summary=createEl('summary');
                group.open=true;
                summary.textContent=name;
                group.appendChild(summary);
                groups.set(name,group);
                list.appendChild(group);
            }
            const button = createEl('button','sm ghost');
            button.type = 'button';
            button.dataset.field=field;
            button.title = name+'.'+field;
            if(Workbench.panel?.last===button.title) button.setAttribute('aria-current','true');
            const label = createEl('span'), source = createEl('small');
            label.textContent = field;
            const sample=header.closest('table').querySelector('td[data-c="'+(header.dataset.vc ?? header.parentElement.rowIndex)+'"]')?.textContent;
            const type=!sample ? '' : /^-?\d+(?:\.\d+)?$/.test(sample) ? '数字' : /^\d{4}-\d{2}-\d{2}/.test(sample) ? '日期' : '文本';
            source.textContent=(picked?'✓ ':'')+(filtered?'● ':'')+type;
            source.title='按当前页首行推测 · ✓ 已选 · ● 已筛选';
            button.appendChild(label);
            button.appendChild(source);
            button.onclick = event=>{
                event.stopPropagation();
                if(Workbench.panel) Workbench.panel.last=button.title;
                list.querySelector('[aria-current]')?.removeAttribute('aria-current');
                button.setAttribute('aria-current','true');
                header.scrollIntoView({block:'nearest',inline:'nearest'});
                header.focus({preventScroll:true});
                // Let the navigation scroll finish before the filter's scroll-dismiss listener runs.
                if(header.dataset.pick) header.click();
                else requestAnimationFrame(()=>{
                    if(header.isConnected && document.activeElement===header) header.click();
                });
            };
            groups.get(name).appendChild(button);
        }
        const use=$('useFieldMatches');
        use.hidden=tables.size!==1 || !matches.length || !(query || scope) || matches.length===this.fieldHeaders?.length;
        use.onclick=()=>dispatch('filter:focus',{table:groups.keys().next().value,columns:matches});
        $('clearFieldSearch').hidden=!(query || scope);
        const limit=this.fieldLimit || 100;
        if(count>limit) {
            const more=createEl('button','sm ghost');
            more.type='button';
            more.textContent='再显示 '+Math.min(100,count-limit)+' 个字段';
            more.onclick=()=>{this.fieldLimit=limit+100;this.renderFieldMatches();};
            list.appendChild(more);
        }
        $('fieldCount').textContent = !count ? '没有匹配字段' : count>limit ? '显示前 '+limit+' 个，共 '+count+' 个字段' : count+' 个字段';
    },
    syncFieldPanel(div,tables) {
        const panel = $('fieldPanel');
        if(!panel || !div.querySelectorAll) return;

        this.fieldLimit=100;
        this.fieldHeaders = div.querySelectorAll('[data-filter-column]');
        panel.hidden = !this.fieldHeaders.length;
        const target = tables.length===1 ? tables[0].table.name : '';
        const rules = $('fieldRules');
        rules.dataset.name = target;
        rules.hidden = !target || !Array.from($('targetTableSelect').children).some(o=>o.value===target);
        this.renderFieldMatches();
    },
    filterTableLinks() {
        const search = $('tableNavSearch');
        const query = search.value.trim().toLowerCase();
        let matches = 0;
        for(const button of $('tableLinks').children) {
            button.hidden = !button.dataset.name.toLowerCase().includes(query);
            if(!button.hidden) matches++;
        }
        search.setAttribute('aria-invalid',String(!matches && !!query));
        search.title = matches ? '回车查看首个匹配表' : '没有匹配的表';
    },
    navigateTable(name) {
        $('tableNavSearch').value = '';
        this.filterTableLinks();
        const doc = Store.getDocument();
        this._joinOnly = name ? {name,cardId:doc.id,navigation:true} : null;
        this._navTarget = name;
        if(name && Store.getActiveUI().collapsedTables?.[name]) this.toggleTableCollapse(name);
        this.requestRender();
    },
    renderTableNav(tables,selected) {
        const nav = $('tableNav');
        if(!nav) return;
        nav.hidden = tables.length < 2;
        if(nav.hidden) return;
        const links = $('tableLinks');
        const focused = document.activeElement?.parentElement === links ? document.activeElement.dataset.name : undefined;
        const current = Store.getDocument().id;
        if(this._navCard !== current) $('tableNavSearch').value = '';
        this._navCard = current;
        $('navScope').hidden = !selected;
        $('navScope').textContent = selected ? '仅切换查看 · 导出预览含全部 '+tables.length+' 表' : '';
        $('navAll').setAttribute('aria-pressed',String(!selected));
        links.innerHTML = '';
        for(const {table,res} of tables) {
            const button = createEl('button','sm');
            button.type = 'button';
            button.dataset.name = table.name;
            button.textContent = table.name+' · '+(res.totalRows ?? res.rows.length).toLocaleString('zh-CN');
            button.title = table.name+' · 仅切换查看范围，不改变导出';
            button.setAttribute('aria-pressed',String(selected===table.name));
            button.onclick = ()=>this.navigateTable(table.name);
            links.appendChild(button);
        }
        this.filterTableLinks();
        const target = this._navTarget ?? focused;
        if(target!==undefined) {
            const button = [...links.children].find(b=>b.dataset.name===target) || $('navAll');
            button.focus({preventScroll:true});
            button.scrollIntoView({block:'nearest',inline:'nearest'});
        }
    },
    showOnlyJoin(name) {
        const cardId = Store.getDocument()?.id;
        const previous = this._joinOnly;
        this._joinOnly = name ? {name,cardId} : null;
        const target = name || previous?.name;
        if(target) {
            this._joinFocus = {name:target,cardId};
            dispatch('ui:set',{key:'previewTable',value:target});
        }
        this.requestRender();
    },

    renderTabs() { TabController.render(); },

    startTabRename(id) { TabController.startRename(id); },

    markTabDrop(tab, place) { TabController._markDrop(tab, place); },

    clearTabDragMarkers(tab) { TabController._clearMarkers(tab); },

    clearAllTabDragMarkers() { TabController._clearAllMarkers(); },

    activateHeader(table, field, anchor) {
        if(!JoinEditor.pickHeader(table.name,table.isView,field)) FilterController.show(table.name,field,anchor);
    },

    buildColumnHeaderTable(t, res, tIdx, colFilters={}) {
        this.columnWidths ??= new WeakMap();
        const doc = Store.getDocument();
        if(!this.columnWidths.has(doc)) this.columnWidths.set(doc,new Map());
        const widths = this.columnWidths.get(doc);
        if(!widths.has(t.name)) widths.set(t.name,new Map());
        return TableBuilder.buildColumnHeaderTable(t, res, tIdx, colFilters,
            (tableName, colName, anchorEl) => this.activateHeader(t, colName, anchorEl),
            (tableName, colName) => FilterController.clearColumn(tableName, colName), widths.get(t.name)
        );
    },

    buildRowHeaderTable(t, res, tIdx, colFilters={}) {
        return TableBuilder.buildRowHeaderTable(t, res, tIdx, colFilters,
            (tableName, colName, anchorEl) => this.activateHeader(t, colName, anchorEl)
        );
    },

    appendParseConfirmation(container) {
        const active = Store.getDocument();
        const result = TableRegistry.getLastResult();
        const current = result.format === 'ambiguous';
        const diagnostics=result.diagnostics||[];
        const currentHasGuidance=!current && diagnostics.some(item=>['HEADER_AMBIGUOUS','ROW_WIDTH_MISMATCH','FORMAT_REVIEW','TABLE_REGION_BUDGET'].includes(item.code));
        const unresolved = TableRegistry.getProjectSources().visible.filter(source =>
            TableRegistry.getCardSummary(source.id)?.format === 'ambiguous');
        const otherSource = unresolved.find(source => source.id !== active?.id);
        const otherUnresolved=otherSource && Store.getCard(otherSource.id);
        const card = current ? active : otherUnresolved || (currentHasGuidance ? active : null);
        if(!card) return null;
        const isCurrent=current || card.id===active?.id;
        const currentDiagnostics=isCurrent?diagnostics:[];
        const candidates=isCurrent?(result.candidates||[]):[];
        const formatTie=current && currentDiagnostics.some(item=>item.code==='FORMAT_AMBIGUOUS')
            ? candidates.filter(item=>item.id && item.kind!=='header-mode' && item.kind!=='region-set').filter((item,index,array)=>array.findIndex(other=>other.id===item.id)===index).slice(0,2)
            : [];
        const headerChoices=currentDiagnostics.some(item=>item.code==='HEADER_AMBIGUOUS')
            ? candidates.filter(item=>item.kind==='header-mode').slice(0,2)
            : [];
        const widthWarnings=currentDiagnostics.filter(item=>item.code==='ROW_WIDTH_MISMATCH');
        const formatReview=currentDiagnostics.some(item=>item.code==='FORMAT_REVIEW');
        const regionBudget=currentDiagnostics.some(item=>item.code==='TABLE_REGION_BUDGET');
        const hasCurrentGuidance=isCurrent && (current || headerChoices.length || widthWarnings.length || formatReview || regionBudget);
        if(isCurrent && !hasCurrentGuidance) return null;
        const notice = createEl('section', `parse-feedback${current ? ' is-empty' : ''}`);
        notice.setAttribute('aria-labelledby', 'parseFeedbackTitle');
        const icon = createEl('span', 'parse-feedback-icon');
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16h.01"/></svg>';
        const body = createEl('div', 'parse-feedback-body');
        const title = createEl('h2', 'parse-feedback-title');
        title.id = 'parseFeedbackTitle';
        title.textContent = !isCurrent ? '有候选结果待确认'
            : regionBudget ? '这份输入包含太多表格区域'
                : formatTie.length ? '请选择更符合原文的解析结果'
                    : current ? '解析方式需要指定'
                        : headerChoices.length ? '已显示表格，可调整首行解释'
                            : widthWarnings.length ? '列数不一致的内容已保留'
                                : '已先显示最匹配的结果';
        const source = createEl('p', 'parse-feedback-source');
        const others = unresolved.filter(item => item.id !== card.id).length;
        source.textContent = `${isCurrent ? '当前卡片' : '待确认卡片'}：${card.title}${others ? ` · 另有 ${others} 张卡片待确认` : ''}`;
        const description = createEl('p', 'parse-feedback-description');
        if(!isCurrent) description.textContent='选中这张卡片后，可在预览区直接选择格式。原文已保留。';
        else if(regionBudget) description.textContent='为保持响应速度，请减少输入中的独立表格区域后再解析。原文已保留。';
        else if(formatTie.length) description.textContent='不同格式会产生不同列或单元格。选择一个结果后即可继续分析。';
        else if(current) description.textContent='请手动选择左侧格式后再解析，原文已保留。';
        else {
            const notes=[];
            if(card.visible===false)notes.push('当前卡片未参与结果合并。');
            if(headerChoices.length)notes.push('当前表格已可用；首行解释不合适时可直接切换，选择只作用于当前输入。');
            if(widthWarnings.length)notes.push('部分记录的列数不同，溢出单元格已保留，请检查有提示的行。');
            if(formatReview)notes.push('识别依据较弱，已先显示最匹配的结果；如果列结构不对，可切换格式。');
            description.textContent=notes.join(' ');
        }

        const actions=createEl('div','parse-feedback-actions');
        const addAction=(label,handler,primary=false)=>{
            const button=createEl('button',`${primary?'primary':'tonal'} parse-feedback-action`);
            button.type='button';button.textContent=label;button.onclick=handler;actions.appendChild(button);
            return button;
        };
        body.appendChild(title); body.appendChild(source); body.appendChild(description);
        if(!isCurrent) addAction('选中卡片',()=>{if(this.activateCard(card.id))SourceController.focusCard(card.id);},true);
        else if(formatTie.length) {
            const choices=createEl('div','parse-feedback-candidates');
            formatTie.forEach((candidate,index)=>{
                const option=createEl('div','parse-feedback-candidate');
                const label=createEl('strong');label.textContent=candidate.label;option.appendChild(label);
                if(candidate.preview) {const preview=createEl('pre','parse-feedback-preview');preview.textContent=candidate.preview;option.appendChild(preview);}
                const button=createEl('button',`${index===0?'primary':'tonal'} parse-feedback-action`);
                button.type='button';button.textContent=`使用${candidate.label}`;
                button.onclick=()=>this.applyParseCandidate(candidate);
                option.appendChild(button);choices.appendChild(option);
            });
            body.appendChild(choices);
        }
        if(headerChoices.length) {
            headerChoices.forEach(candidate=>addAction(candidate.headerMode==='first-row'?'首行作为表头':'首行作为数据',()=>this.applyParseCandidate(candidate)));
        }
        if(formatReview) {
            const alternative=candidates.find(item=>item.id && item.id!==result.format);
            if(alternative)addAction(`切换为${alternative.label}`,()=>this.applyParseCandidate(alternative));
        }
        if(isCurrent && (current || formatReview || headerChoices.length || widthWarnings.length || regionBudget)) {
            addAction('解析详情',()=>this.showDiagnostics());
        }
        if(actions.children.length)body.appendChild(actions);
        notice.appendChild(icon); notice.appendChild(body); container.appendChild(notice);
        return notice;
    },

    renderPreview(processedOverride=null) {
        const generation=++this._renderGeneration;
        if(!Store.getDocument()) TableRegistry.setResult(null);
        if(TableRegistry.isBackground() && !processedOverride) {
            const doc=Store.getDocument();const revision=Store.revision;
            TableRegistry.setPreview(null);this.updateWorkspaceSummary();
            const job=this.showJob('正在后台更新预览…');
            if($('previewArea'))$('previewArea').setAttribute('aria-busy','true');
            let input;
            try {input=TableRegistry.getBackgroundInput();} catch(error) {this.finishJob(job);Toast.show(error.message,true);return;}
            QueryService.getPreviewAsync(input,BackgroundService).then(result=>{
                if(generation!==this._renderGeneration || Store.getDocument()?.id!==doc.id || Store.getDocument()?.sourceRevision!==input.sourceRevision)return;
                if(revision!==Store.revision){this.requestRender();return;}
                for(const parsed of result.parsed || []) TableRegistry.recordParse(parsed.context, parsed.result);
                SourceController.renderCards();
                this.renderPreview(result.tables);
                this.updChips();
            }).catch(error=>{if(generation===this._renderGeneration && error.name!=='AbortError')Toast.show(error.message,true);}).finally(()=>{
                this.finishJob(job);
                if(generation===this._renderGeneration && $('previewArea'))$('previewArea').setAttribute('aria-busy','false');
            });
            return;
        }
        if($('previewArea'))$('previewArea').setAttribute('aria-busy','false');
        if(CellEditController.activeEditor) CellEditController.finish(true);
        const div = $('previewArea');
        const focused = document.activeElement;
        const focusedHeader = focused?.closest?.('[data-filter-column]');
        const control = focused?.dataset?.previewControl;
        const controlTable = control && focused.closest('.table-meta')?.dataset.tableName;
        this.renderPreviewContent(div, processedOverride);
        FilterController.syncPreview(div, focusedHeader);
        if(control && document.activeElement === document.body) {
            const meta = Array.from(div.querySelectorAll('.table-meta')).find(el => el.dataset.tableName === controlTable);
            meta?.querySelector(`[data-preview-control="${control}"]`)?.focus({preventScroll:true});
        }
    },

    renderPreviewContent(div, processedOverride) {
        const focusedJoin = document.activeElement?.dataset?.joinFocus;
        const pendingJoin = this._joinFocus?.cardId === Store.getDocument()?.id ? this._joinFocus : null;
        this._joinFocus = pendingJoin;
        Workbench.capture(div);
        div.innerHTML = '';
        this.rendered = []; Select.clear();
        TableRegistry.setPreview([]);this.updateWorkspaceSummary();
        this.syncPreviewTablePicker([], false);
        if($('tableNav')) $('tableNav').hidden = true;
        if($('fieldPanel')) $('fieldPanel').hidden = true;
        this.fieldHeaders = null;
        if($('fieldMatches')) $('fieldMatches').innerHTML = '';
        if($('layoutMenu')) $('layoutMenu').hidden = true;
        const doc = Store.getDocument();
        if(!doc) {
            const hasProject = !!Store.getActiveProject();
            div.innerHTML = `<div class="empty">
                <div style="font-weight:700; color:var(--text-strong);">${hasProject ? '当前工程没有卡片' : '工作区为空'}</div>
                <div class="muted">${hasProject ? '新增卡片后，再粘贴或导入数据。' : '新建页签后开始；页签编号从 1 开始。'}</div>
            </div>`;
            const button = createEl('button', 'tonal');
            button.type = 'button';
            button.textContent = hasProject ? '新增卡片' : '新建页签';
            button.onclick = () => hasProject ? dispatch('card:create', {}) : TabController.createNew();
            div.querySelector('.empty')?.appendChild(button);
            return;
        }
        const confirmation = this.appendParseConfirmation(div);
        if(!TableRegistry.getRaw().length && !processedOverride) {
            if(confirmation) return;
            div.innerHTML = `<div class="empty">
                <div class="empty-visual" aria-hidden="true">${'<span></span>'.repeat(9)}</div>
                <div class="preview-empty-title">从表格数据开始</div>
                <div class="preview-empty-hint">在原文框粘贴数据，按 Ctrl / ⌘ + Enter 立即解析。</div>
                <div class="preview-start-actions">
                    <button class="primary" type="button" data-start="source">定位到原文</button>
                    <button type="button" data-start="file">导入文件</button>
                    <button class="text-button" type="button" data-start="sample">加载示例数据</button>
                </div>
            </div>`;
            const start = div.querySelector('.preview-start-actions');
            if(start) start.onclick = event => {
                const action = event.target.dataset.start;
                if(!action) return;
                this.setSidebarExpanded(true);
                this.setSidebarTab('data');
                if(action === 'source') $('rawInput').focus();
                if(action === 'file') $('importSourceBtn').click();
                if(action === 'sample') $('sampleLink').click();
            };
            return;
        }
        
        const ui = Store.getActiveUI();
        const sourceRevision = doc.sourceRevision;
        const processedTables = processedOverride || this.getPreviewProcessedTables();
        TableRegistry.setPreview(processedTables);
        this.updateWorkspaceSummary();
        if($('previewArea'))$('previewArea').setAttribute('aria-busy','false');
        const combined = processedTables.map(({ table }) => table);
        if(!combined.length) {
            if(confirmation) return;
            div.innerHTML = `<div class="empty">
                <div class="empty-visual" aria-hidden="true">${'<span></span>'.repeat(9)}</div>
                <div style="font-weight:700;">当前筛选下无可见表</div>
                <div class="muted">检查“显示原始表 / JOIN 视图”的选择</div>
            </div>`;
            return;
        }

        if(confirmation) confirmation.className = 'parse-feedback';

        // Retain displayed columns for the column picker. QueryService owns full export results.
        this.rendered = processedTables.map(({table, res}) => ({name:table.name, ...res}));
        const singleTableView = this.shouldUseSingleTableView(combined);
        const isolated = (!singleTableView || !this._joinOnly?.navigation) && this._joinOnly?.cardId === Store.getDocument()?.id &&
            combined.some(table=>table.name === this._joinOnly.name) ? this._joinOnly : null;
        this._joinOnly = isolated;
        const activeTableName = this.syncPreviewTablePicker(combined,singleTableView && !isolated);
        if($('layoutMenu')) $('layoutMenu').hidden = false;
        this.renderTableNav(singleTableView ? [] : processedTables,isolated?.name);
        if(this._navTarget!==undefined) {
            div.scrollTop = 0;
            delete this._navTarget;
        }
        const visibleTable = isolated?.name || activeTableName;
        const tablesToRender = isolated || singleTableView
            ? processedTables.filter(({table}) => table.name === visibleTable).slice(0, 1)
            : processedTables;
        const joinSources = new Set(TableRegistry.getAvailableTables());
        let joinHeader;

        tablesToRender.forEach(({table:t, res, tIdx}) => {
            const colFilters = (ui.columnFilters && ui.columnFilters[t.name]) || {};
            const filterCount = Object.keys(ui.valueFilters?.[t.name] || {}).length + Object.values(colFilters).filter(v => (v ?? '').toString().trim()).length;
            const isCollapsed = ui.collapsedTables && ui.collapsedTables[t.name] && t.name !== pendingJoin?.name;

            const card = createEl('div', 'table-container');
            const meta = createEl('div', 'table-meta');
            meta.dataset.tableName = t.name;
            if(t.isView && t.name === (pendingJoin?.name || focusedJoin)) {
                meta.tabIndex = -1;
                meta.dataset.joinFocus = t.name;
                joinHeader = meta;
            }
            meta.ondblclick = event => {
                if(!event.target.closest('button, select, .table-sort')) this.toggleTableCollapse(t.name);
            };
            const metaBody = createEl('div','table-meta-body');
            const summary = createEl('div','table-meta-summary');
            const identity = createEl('span','table-meta-identity');
            const nameSpan = createEl('span', 'table-title');
            nameSpan.textContent = t.name;
            Workbench.title(nameSpan,t.name);
            identity.appendChild(nameSpan);
            if(t.isView) {
                const badge = createEl('span','meta-tag table-view-badge');
                badge.textContent = '关联视图';
                identity.appendChild(badge);
            } else if(t.editSource === null) {
                const badge = createEl('span','meta-tag');
                badge.textContent = '拼接 · 只读';
                identity.appendChild(badge);
            }
            summary.appendChild(identity);
            const counts = createEl('span','table-meta-counts');
            const shown=res.totalRows ?? res.rows.length, total=TableUtils.rowCount(t);
            if(total!==shown) {
                const rowTag=createEl('span','meta-tag');
                rowTag.textContent='共 '+total+' 行';
                counts.appendChild(rowTag);
            }
            const showTag=createEl('span','meta-tag');
            showTag.textContent='显示 '+shown+' 行';
            counts.appendChild(showTag);
            summary.appendChild(counts);
            if(singleTableView) {
                const modeTag = createEl('span', 'meta-tag');
                modeTag.textContent = `单表查看 · 共 ${combined.length} 表`;
                summary.appendChild(modeTag);
            }
            metaBody.appendChild(summary);
            const commands = createEl('div','table-meta-commands');
            if(filterCount > 0) {
                const clear = createEl('button', 'sm ghost');
                clear.type = 'button';
                clear.textContent = `清除本表列筛选（${filterCount}）`;
                clear.onclick = () => {
                    card.querySelector('[data-filter-column]')?.focus({ preventScroll:true });
                    FilterController.clearTableFilters(t.name);
                };
                commands.appendChild(clear);
            }
            const mode = this.getTablePreviewMode(t.name);
            const joinSource = t.isView ? t.name.slice('JOIN:'.length) : t.name;
            if(joinSources.size > 1 && joinSources.has(joinSource)) {
                const button = createEl('button', 'sm ghost table-join-action');
                button.type = 'button';
                button.textContent = t.isView ? '继续关联' : '关联其他表';
                button.onclick = event => { event.stopPropagation(); JoinEditor.openFrom(joinSource,t.isView); };
                commands.appendChild(button);
            }
            if(t.isView) {
                const actions = [
                    ['＋ 添加字段',()=>JoinEditor.editColumns(joinSource)],
                    ['编辑条件',()=>JoinEditor.editResult(joinSource)],
                    [isolated ? '返回全部表' : '只看此结果',()=>this.showOnlyJoin(isolated ? '' : t.name)],
                    ['导出此结果',()=>ExportController.exportExcel('preview',{table:t.name})]
                ];
                for(const [label,perform] of actions) {
                    const button = createEl('button','sm ghost');
                    button.type = 'button';
                    button.textContent = label;
                    if(label === '＋ 添加字段' || label === '编辑条件') button.classList.add('table-join-action');
                    if(label === '＋ 添加字段') button.setAttribute('aria-label','添加字段');
                    if(label === '导出此结果') button.title = '仅导出此视图的全部筛选行与显示列';
                    button.onclick = event => {event.stopPropagation();perform();};
                    commands.appendChild(button);
                }
            }
            if(!t.isView) {
                const single=createEl('button','sm ghost');
                single.type='button';
                single.textContent='导出当前表';
                single.title='仅导出 '+t.name+' · 全部页的 '+shown+' 行、'+res.headers.length+' 个显示列';
                single.onclick=()=>ExportController.exportExcel('preview',{rawTable:t.name});
                commands.appendChild(single);
            }
            const viewControls = createEl('div','table-meta-view-controls');
            if(!isCollapsed && t.headers.length) {
                viewControls.appendChild(TableBuilder.buildSortControls(t,ui.tableSorts[t.name],sort => {
                    if(Store.getDocument() !== doc || doc.sourceRevision !== sourceRevision) return;
                    dispatch('preview:tableSort',{table:t.name,...sort});
                }));
            }
            this.appendPreviewModeToggle(viewControls, t.name, mode);
            metaBody.appendChild(viewControls);
            if(commands.children.length) metaBody.appendChild(commands);
            if(!isCollapsed && res.invalidSortValues) {
                const warning = createEl('p','table-sort-warning');
                warning.textContent = `${res.invalidSortValues.toLocaleString('zh-CN')} 个值无法转换为数值，排在有效数值之后`;
                metaBody.appendChild(warning);
            }
            meta.appendChild(metaBody);

            const collapseBtn = createEl('button','icon-btn sm table-collapse-toggle');
            collapseBtn.type = 'button';
            collapseBtn.dataset.previewControl = 'collapse';
            collapseBtn.setAttribute('aria-expanded', String(!isCollapsed));
            collapseBtn.setAttribute('aria-label', isCollapsed ? '展开表格' : '折叠表格');
            collapseBtn.title = isCollapsed ? '展开表格' : '折叠表格';
            collapseBtn.appendChild(createEl('span','collapse-chevron'));
            collapseBtn.onclick = () => this.toggleTableCollapse(t.name);
            meta.appendChild(collapseBtn);
            card.appendChild(meta);
            if(isCollapsed) {
                div.appendChild(card);
                return;
            }

            const pageSize = Number(ui.pageSize) || 100;
            const totalRows=res.totalRows ?? res.rows.length;
            const totalPages = res.pageCount ?? Math.max(1, Math.ceil(totalRows / pageSize));
            const requestedPage = Number(ui.tablePages && ui.tablePages[t.name]) || 1;
            const page = res.page ?? Math.min(totalPages, Math.max(1, requestedPage));
            const tablePages = Object.assign({}, ui.tablePages || {});
            if(tablePages[t.name] !== page) {
                tablePages[t.name] = page;
                dispatch('ui:set', { key:'tablePages', value:tablePages });
            }
            const pageRes = { headers:res.headers, rows:res.paged?res.rows:res.rows.slice((page - 1) * pageSize, page * pageSize) };
            const tbl = mode === 'row-header' ? this.buildRowHeaderTable(t, pageRes, tIdx, colFilters) : this.buildColumnHeaderTable(t, pageRes, tIdx, colFilters);
            const tableScroll = createEl('div', 'table-scroll');
            tableScroll.appendChild(tbl);
            card.appendChild(tableScroll);
            if(totalRows === 0) {
                const empty = createEl('p', 'table-empty-rows');
                empty.textContent = TableUtils.rowCount(t) > 0 ? '没有符合筛选条件的行' : '此表没有数据行';
                card.appendChild(empty);
            }
            if(totalPages > 1) {
                const pager = createEl('div', 'table-pagination');
                const info = createEl('span');
                const from = (page - 1) * pageSize + 1;
                const to = Math.min(totalRows, page * pageSize);
                info.textContent = `${from.toLocaleString()}–${to.toLocaleString()} / ${totalRows.toLocaleString()} 行 · 第 ${page}/${totalPages} 页`;
                const prev = createEl('button'); prev.type = 'button'; prev.textContent = '上一页'; prev.disabled = page <= 1; prev.onclick = () => this.setTablePage(t.name, page - 1);
                const next = createEl('button'); next.type = 'button'; next.textContent = '下一页'; next.disabled = page >= totalPages; next.onclick = () => this.setTablePage(t.name, page + 1);
                pager.appendChild(info); pager.appendChild(prev); pager.appendChild(next); card.appendChild(pager);
            }
            div.appendChild(card);
        });
        JoinEditor.syncHeaders();
        Workbench.restore(div,tablesToRender,combined.map(t=>t.name));
        this.syncFieldPanel(div,tablesToRender);
        if(Workbench.panel) $('fieldMatches').scrollTop=Workbench.panel.fieldTop || 0;
        if(joinHeader && !ModalController.activeContainer) {
            joinHeader.focus({preventScroll:true});
            if(joinHeader.dataset.joinFocus === pendingJoin?.name) {
                this._joinFocus = null;
                joinHeader.scrollIntoView({block:'start',behavior:'instant'});
            }
        }
    },




    clearTableFilters(tableName) {
        FilterController.clearTableFilters(tableName);
    },

    toggleTableCollapse(tableName) { dispatch('preview:tableCollapse', { table: tableName }); },

    setCellEdit(a,b,c,d) { return CellEditController.apply(a,b,c,d); },

    undoCellEdit() { CellEditController.undo(); },

    redoCellEdit() { CellEditController.redo(); },

    updateUndoButtons() { CellEditController._updateButtons(); },

    setTablePage(tableName, page) { dispatch('preview:tablePage', { table: tableName, page: page }); },

    startCellEdit(td) { CellEditController.begin(td); },

    finishCellEdit(commit) { CellEditController.finish(commit); },

    proc(t, ui) {
        const r = ui.rules[t.name] || {};
        return FilterEngine.processTable(t, r, ui,
            ui.globalFilter || '',
            ui.enableHighlight !== false,
            ui.onlyHighlighted || false
        );
    },

    closeModal() { ModalController.close(); },
    modal(title, html) { ModalController.show(title, html); },

    modTables() { ModalController.showTableSelector(TableRegistry.getRaw().map(t => t.name), Store.getActiveUI().displayTables); },
    modViews() {
        const views = Store.getViews().filter(v=>!Store.isManagedStep(v));
        if(views.length) ModalController.showViewSelector(views, Store.getEnabledViews());
        else JoinEditor.open();
    },
    
    modCols() {
        const tName = $('targetTableSelect').value;
        if (!tName) return;
        let all = [];
        const rawTable = TableRegistry.getRaw().find(x => x.name === tName);
        if (rawTable) { all = rawTable.headers; }
        else if (tName.startsWith('JOIN:')) {
            const vName = tName.replace('JOIN:', '');
            const vCfg = Store.getViews().find(v => v.view === vName);
            if (vCfg) all=Joiner.getHeaders(TableRegistry.getRaw(),vCfg,Store.getViews());
        }
        if (!all || !all.length) { const rt = this.rendered.find(x => x.name === tName); if (rt) all = rt.headers; }
        if (!all || !all.length) { if (typeof alert === 'function') alert('无法获取列信息'); return; }
        ModalController.showColumnSelector(tName, all, Store.getActiveUI().rules[tName] || {});
    }

};


    Tooltip.init();
    App.init();
    return { App };
});
