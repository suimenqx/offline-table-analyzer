OTA.define('join-editor', ["runtime","store","joiner","exporter","table-registry","modal-controller","view-manager","dispatch","table-builder"], ({$, escapeHtml, formatBytes, Toast}, {Store}, {Joiner}, {Exporter}, {TableRegistry}, {ModalController}, {ViewManager}, {dispatch}, {TableBuilder}) => {
/* Project-scoped JOIN designer. */
// Keep a saved reference visible until the user chooses a replacement.
function selectSavedValue(select, value, missingLabel) {
    select.value = value;
    if(!value || select.value === value) return;
    const missing = new Option(`${value}（${missingLabel}）`, value);
    missing.disabled = true;
    select.add(missing);
    select.value = value;
}

function aliasIssue(alias) {
    return alias?.includes(',') ? '别名中不能使用英文逗号，可改用中文逗号（，）。' : '';
}

function formatOutput(field) {
    const base = `${field.side === 'r' ? 'right' : 'left'}.${field.col}`;
    const alias = (field.alias || '').trim();
    return alias ? `${base} as ${alias}` : base;
}

function canRepresentOutput(field) {
    const tokens = Joiner.buildSelectTokens(formatOutput(field));
    return tokens.length === 1 && tokens[0].col === field.col;
}

function relationSyntaxIssue(rels) {
    for(const [index, rel] of rels.entries()) {
        for(const col of [rel.l,rel.r]) {
            if(/[,=]/.test(col)) return `条件 ${index+1} 的字段“${col}”含有关联分隔符，请改用其他字段或修改来源表头。`;
        }
    }
    return '';
}

const JoinEditor = {
    state: { editIdx: -1, rels: [], lSel: [], rSel: [], order: [], dirty: false, lOnlySel: false, rOnlySel: false, showL: true, showR: true, prevLeft: null, prevRight: null, selectedOrderIdx: -1, sourceRefs: {} },
    columnMeta: new Map(),
    sourceErrors: {l:'', r:''},
    dragIdx: null,
    escapeHtml,
    formatBytes,

    init(previewByName) {
        this.previewByName = previewByName;
        this.parked = new Map();
        $('draftUndo').onclick = () => this.travelDraft(false);
        $('draftRedo').onclick = () => this.travelDraft(true);
        $('retryDraft').onclick = () => {
            this.syncDraft();
            if(!$('draftRecovery').hidden) Toast.show('来源还未恢复。请检查表名、字段和参与关联的卡片。',true);
        };
        $('discardDraft').onclick = () => {
            if(confirm('确定丢弃本工程暂存的关联草稿？')) {
                this.parked.delete(Store.getActiveProject()?.id);
                this.syncDraft();
            }
        };
        $('jeAccept').onclick = () => {
            const previous = this.draft.pending;
            if(previous && (!previous.config || previous.enabled !== $('jeEnabled').checked ||
                JSON.stringify(previous.config) !== JSON.stringify(this.getCurrentConfig()))) this.rememberDraft(previous);
            this.draft.pending = null;
            this.showDraft();
        };
        $('draftSettings').onclick = () => { this.draft.pending = this.draftSnapshot(); this.showSettings(); };
        $('draftDone').onclick = async () => {
            if(!this.draft?.linked || this._saveRequest || this._committing) return;
            const draft = this.draft;
            $('joinDraft').inert = true;
            try {
                await this.save();
                if(this.draft === draft && draft.inline) this.showSettings();
            } finally { $('joinDraft').inert = false; }
        };
        $('jeExpandDraft').onclick = () => this.expandDraft('jeFields');
        $('startJoinDraft').onclick = () => this.startDraft();
        $('cancelJoinDraft').onclick = () => {
            if(this.draft.linked) this.close();
            else this.endDraft();
        };
        $('draftAdd').onclick = () => this.togglePicker($('draftPicker').hidden);
        $('draftSource').onchange = () => {
            $('draftSearch').value = '';
            this.renderDraftFields();
        };
        $('draftSearch').oninput = () => this.renderDraftFields();
        $('joinDraft').onkeydown = event => {
            if(event.key === 'Escape' && !$('draftPicker').hidden && !$('draftSearch').value) {
                event.preventDefault();
                this.togglePicker(false);
            }
        };
        ViewManager.setEditCallback(idx => this.open(idx));
        for(const button of $('joinModal').querySelectorAll('[data-jump]')) {
            button.onclick = () => {
                const heading = $(button.dataset.jump);
                heading.focus({preventScroll:true});
                heading.scrollIntoView({block:'start',inline:'nearest'});
            };
        }
        $('draftChecks').onclick = event => {
            const button = event.target.closest('[data-diagnostic]');
            if(!button) return;
            this.draft.pending = this.draftSnapshot();
            this.draft.returnCheck = button.dataset.diagnostic;
            this.showSettings($('jeDiagnosticKind'));
            this.inspectKeys(button.dataset.diagnostic);
        };
        $('jePreview').onclick = event => {
            const button = event.target.closest('[data-diagnostic]');
            if(!button) return;
            this.inspectKeys(button.dataset.diagnostic);
        };
        $('jeCancel').onclick = () => this.close();
        $('jeSave').onclick = () => this.save();
        $('jeEnabled').onchange = () => { this.markDirty(); this.updateSaveState(); };
        $('jeAddRel').onclick = () => this.addRel();
        $('jeAutoRel').onclick = () => this.autoMatchRels();
        $('jePresetEnrich').onclick = () => this.applyPreset('enrich');
        $('jePresetLeft').onclick = () => this.applyPreset('left');
        $('jePresetRight').onclick = () => this.applyPreset('right');
        $('jeOrderRebuild').onclick = () => this.rebuildOrder();
        $('jeOrderClear').onclick = () => this.clearOrder();
        $('jeOrderLeftOnly').onclick = () => this.keepOnly('l');
        $('jeOrderRightOnly').onclick = () => this.keepOnly('r');
        $('jeOrderMoveTop').onclick = () => this.moveOrderToEdge('top');
        $('jeOrderMoveBottom').onclick = () => this.moveOrderToEdge('bottom');
        $('jeLeftTable').onchange = () => this.handleTableChange('l');
        $('jeRightTable').onchange = () => this.handleTableChange('r');
        $('jeSourceSearch').oninput = () => this.renderSourceOptions();
        for(const side of ['L','R']) $('jeKeySearch'+side).oninput = () => this.renderRels();
        $('jeRetry').onclick = () => { this.resetInspection(); this.updateAll(); };
        $('jeResetPreset').onclick = () => this.applyPreset('quick');
        $('jeUndoKey').onclick = () => this.undoKeyChoice();
        $('jeDiagnosticKind').onchange = () => this.renderDiagnostics();
        $('jeReduceColumns').onclick = () => this.expandDraft('jeLSearch');
        $('jeSaveDisabled').onclick = () => {
            $('jeEnabled').checked = false;
            this.markDirty();
            this.updateSaveState();
            if(!$('jeSave').disabled) $('jeSave').focus();
        };
        $('jeConfirmImpact').onchange = () => {this.markDirty();this.updateSaveState();};
        $('jeType').onchange = () => { this.markDirty(); this.updateAll(); };
        $('jeName').oninput = () => { this.markDirty(); this.updateSaveState(); };
        for(const side of ['l','r']) {
            const letter = side.toUpperCase();
            $(`je${letter}Search`).oninput = () => this.renderSide(side);
            $(`je${letter}All`).onclick = () => this.toggleAll(side);
            $(`je${letter}OnlySel`).onchange = e => {
                this.state[`${side}OnlySel`] = e.target.checked;
                this.renderSide(side);
            };
            $(`jeOrderShow${letter}`).onchange = e => {
                this.state[`show${letter}`] = e.target.checked;
                this.renderSelectedOrder();
            };
        }
        $('joinModal').addEventListener('click', e => { if(e.target === $('joinModal')) this.close(); });
    },

    handleKeydown(e) {
        if(e.isComposing || e.keyCode === 229) return;
        const target = e.target;
        const typing = target.matches('input,textarea,select');
        if(e.key === 'Escape') {
            e.preventDefault();
            this.close();
        } else if(e.key === 'Enter' && ((e.ctrlKey || e.metaKey) || (!e.shiftKey && !target.closest('button,summary,input,textarea,select')))) {
            e.preventDefault();
            if(!$('jeSave').disabled) this.save();
        } else if(e.key === '/' && !typing) {
            e.preventDefault();
            this.expandDraft('jeLSearch');
        } else if(e.altKey && !typing && ['ArrowUp','ArrowDown'].includes(e.key)) {
            e.preventDefault();
            const row = target.closest('.join-chip');
            const idx = row ? Number(row.dataset.idx) : this.state.selectedOrderIdx;
            if(idx >= 0) this.moveOrder(idx, e.key === 'ArrowUp' ? -1 : 1);
        } else if(e.key === ' ' && target.matches('.join-chip')) {
            e.preventDefault();
            target.click();
        }
    },

    renderSide(side) {
        const cols = this.getSource($(side === 'l' ? 'jeLeftTable' : 'jeRightTable').value).headers;
        this.renderColList(`je${side.toUpperCase()}List`, cols, this.state[`${side}Sel`], side);
    },
    getSource(value) {
        return this.sources?.get(value) || TableRegistry.describeSource(value);
    },
    renderSourceOptions(saved={}) {
        const query = $('jeSourceSearch').value.trim().toLowerCase();
        for(const side of ['left','right']) {
            const select = $(side === 'left' ? 'jeLeftTable' : 'jeRightTable');
            const active = saved[side] ?? select.value;
            select.replaceChildren();
            const placeholder = new Option('选择来源','');
            placeholder.disabled = true;
            select.add(placeholder);
            for(const kind of ['table','view','missing']) {
                const group = document.createElement('optgroup');
                group.label = {table:'原始表',view:'已保存视图',missing:'待修复'}[kind];
                for(const item of this.sources.values()) {
                    if((item.missing ? 'missing' : item.ref.kind) !== kind) continue;
                    if(item.value!==active && item.source===Store.getViews()[this.state.editIdx]) continue;
                    if(Store.isManagedStep(item.source) && item.value !== active) continue;
                    let label = item.error ? `${item.name} · ${item.error}` : item.rows == null
                        ? item.name : `${item.name} · ${item.rows.toLocaleString('zh-CN')} 行`;
                    if(Store.isManagedStep(item.source) && !item.error) label = '已关联结果';
                    if(item.origin) label += ` · ${item.origin}`;
                    if(item.value !== active && query && !label.toLowerCase().includes(query)) continue;
                    const option = new Option(label,item.value);
                    option.disabled = !!item.missing;
                    group.append(option);
                }
                if(group.children.length) select.append(group);
            }
            selectSavedValue(select,active,'来源不可用');
        }
    },
    savedSource(name,ref,side) {
        if(!name) return '';
        const items = [...this.sources.values()].filter(item => !item.missing);
        const raw = items.filter(item => item.ref.kind === 'table').map(item => item.source);
        const views = items.filter(item => item.ref.kind === 'view').map(item => item.source);
        const {table,view,error} = Joiner.findSource(raw,views,name,ref);
        const match = (table || view) && items.find(item => item.source === (table || view));
        if(match) {
            this.state.sourceRefs[side] = ref?.kind === 'table' && Array.isArray(ref.cardIds) ? ref : undefined;
            return match.value;
        }
        let value = name;
        while(this.sources.has(value)) value = `待修复:${value}`;
        this.sources.set(value,{value,name,ref:ref || {kind:side},missing:true,headers:[],error});
        return value;
    },

    formatTime(ts) {
        if(!ts) return '';
        const d = new Date(ts);
        if(Number.isNaN(d.getTime())) return '';
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    /* ── Column type helpers ── */
    inferType(val) {
        if(val === null || val === undefined) return 'empty';
        const s = String(val).trim();
        if(!s) return 'empty';
        if(/^[-+]?\d+(\.\d+)?$/.test(s)) return 'numeric';
        if(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) return 'date';
        if(!Number.isNaN(Date.parse(s)) && /[-/]/.test(s)) return 'date';
        return 'text';
    },
    typeIcon(type) {
        const map = { numeric: ['#','col-num'], text: ['T','col-txt'], date: ['D','col-date'], empty: ['-','col-empty'] };
        const [letter, cls] = map[type] || ['?','col-txt'];
        return `<span aria-hidden="true" class="col-type-icon ${cls}">${letter}</span>`;
    },
    getColMeta(tableName, col) {
        if(!tableName || !col) return { type: 'empty', sample: '-' };
        if(this.columnMetaRevision !== Store.revision) {
            this.columnMeta.clear();
            this.columnMetaRevision = Store.revision;
        }
        if(!this.columnMeta.has(tableName)) {
            const table = this.getTableData(tableName);
            this.columnMeta.set(tableName, {table, indices:new Map(table?.headers.map((header,i)=>[header,i])), samples:new Map()});
        }
        const {table,indices,samples} = this.columnMeta.get(tableName);
        if(samples.has(col)) return samples.get(col);
        const idx = indices.get(col);
        if(idx == null) return { type: 'empty', sample: '-' };
        let sample = table.columnSamples?.[idx]?.value ?? '';
        for(let i = 0; i < Math.min(table.rows.length, 1000); i++) {
            const v = table.rows[i][idx];
            if(v !== undefined && v !== null && String(v).trim() !== '') { sample = v; break; }
        }
        const type = table.columnSamples?.[idx]?.truncated || (sample==='' && (table.isView || table.remote || table.rows.length>1000))?'unknown':this.inferType(sample);
        const sText = sample === '' ? '-' : String(sample);
        const short = sText.length > 20 ? `${sText.slice(0, 20)}…` : sText;
        const res = { type, sample: short };
        samples.set(col,res);
        return res;
    },
    getTableData(name) {
        const entry = this.sources?.get(name);
        if(!entry || entry.error) return null;
        if(entry.ref.kind === 'table') {
            const {table,cardIds} = entry.ref;
            const active = cardIds?.length === 1 && cardIds[0] === Store.getDocument()?.id;
            return (active && TableRegistry.getTable(table)) || entry.source;
        }
        const view = entry.source;
        const table = {headers:entry.headers,rows:[],isView:true};
        if(!TableRegistry.isBackground()) {
            try {
                const sample = TableRegistry.getJoinStats(view,{samples:true,steps:this.state.steps})?.sample;
                if(sample) table.rows = Joiner.projectSample(sample,view.select).rows.map(row => row.cells);
            } catch { /* The live preview reports unavailable or oversized sources. */ }
        }
        return table;
    },

    /* ── Column list rendering ── */
    getFilteredCols(side, cols) {
        const searchEl = $(side === 'l' ? 'jeLSearch' : 'jeRSearch');
        const search = (searchEl && searchEl.value || '').toLowerCase();
        const onlySelected = side === 'l' ? this.state.lOnlySel : this.state.rOnlySel;
        const selected = side === 'l' ? this.state.lSel : this.state.rSel;
        let list = (cols || []).slice();
        if(onlySelected) list = list.filter(c => selected.includes(c));
        if(search) list = list.filter(c => c.toLowerCase().includes(search));
        return list;
    },
    renderColList(id, cols, selected, side) {
        const tableName = $(side === 'l' ? 'jeLeftTable' : 'jeRightTable').value;
        const list = this.getFilteredCols(side, cols);
        const letter = side.toUpperCase();
        const bulk = $(`je${letter}All`);
        bulk.disabled = !list.length;
        const available = new Set(cols);
        const refreshCounts = () => {
            const checked = new Set(selected.filter(col => available.has(col)));
            $(`je${letter}Count`).textContent = `${checked.size}/${cols.length}`;
            bulk.textContent = list.length && list.every(c => selected.includes(c)) ? '取消全选' : '全选';
        };
        refreshCounts();
        bulk.title = '作用于当前显示的字段';
        const box = $(id);
        const focused = box.contains(document.activeElement) ? document.activeElement.value : null;
        let anchor = null;
        if(!list.length) {
            box.innerHTML = '<div class="join-empty">没有符合条件的字段</div>';
            if(focused !== null) $(`je${letter}Search`).focus();
            return;
        }
        box.innerHTML = list.map(col => {
            const {type} = this.getColMeta(tableName, col);
            const safe = escapeHtml(col);
            return `<label class="checkbox-row"><input type="checkbox" value="${safe}" ${selected.includes(col) ? 'checked' : ''}>
                ${this.typeIcon(type)}<span>${safe}</span></label>`;
        }).join('');
        const checks = Array.from(box.querySelectorAll('input'));
        if(focused !== null) (checks.find(input => input.value === focused) || checks[0]).focus();
        checks.forEach((input, index) => {
            input.onclick = event => {
                const range = event.shiftKey && anchor !== null
                    ? list.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)
                    : [input.value];
                anchor = index;
                this.selectColumns(side, range, input.checked);
                if(this.state[`${side}OnlySel`] && !input.checked) {
                    this.renderSide(side);
                } else {
                    if(range.length > 1) checks.forEach(check => { check.checked = selected.includes(check.value); });
                    refreshCounts();
                }
            };
        });
    },

    selectColumns(side, cols, checked) {
        this.state.autoPreset = '';
        const selected = this.state[`${side}Sel`];
        for(const col of cols) {
            const idx = selected.indexOf(col);
            if(checked && idx < 0) selected.push(col);
            if(!checked && idx >= 0) selected.splice(idx, 1);
        }
        this.syncOrderFromSelections();
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },
    toggleAll(side) {
        const table = $(side === 'l' ? 'jeLeftTable' : 'jeRightTable').value;
        const cols = this.getFilteredCols(side, this.getSource(table).headers);
        this.selectColumns(side, cols, !cols.every(col => this.state[`${side}Sel`].includes(col)));
        this.renderSide(side);
    },

    /* ── Order sync ── */
    applyPreset(preset) {
        this.state.autoPreset = ['enrich','quick'].includes(preset) ? preset : '';
        this.setPresetColumns(preset);
        this.markDirty();
        this.updateAll();
    },
    setPresetColumns(preset, fallbackOrder=[]) {
        const leftName = $('jeLeftTable').value;
        const left = this.getSource(leftName).headers;
        const right = this.getSource($('jeRightTable').value).headers;
        const relations = this.state.rels.filter(rel => rel.l && rel.r);
        const rightKeys = new Set(relations.map(rel => rel.r));
        const type = $('jeType').value;
        const keepRightKeys = ['right','full'].includes(type);
        if(preset === 'quick') {
            const lKeys = left.filter(col => relations.some(rel => rel.l === col) && canRepresentOutput({side:'l',col}));
            const rKeys = keepRightKeys ? right.filter(col => rightKeys.has(col) && canRepresentOutput({side:'r',col})) : [];
            const extras = (cols, side, exclude) => cols.filter(col => !exclude(col) && canRepresentOutput({side,col})).slice(0,3);
            const leftNames = new Set(left);
            this.state.lSel = leftName === this.state.continuedSource
                ? left.filter(col => canRepresentOutput({side:'l',col}))
                : [...lKeys,...extras(left,'l',col => lKeys.includes(col))];
            this.state.rSel = ['anti','semi'].includes(type) ? [] :
                [...rKeys,...extras(right,'r',col => rightKeys.has(col) || leftNames.has(col))];
        } else {
            this.state.lSel = preset === 'right' ? [] : left.slice();
            this.state.rSel = preset === 'left' ? [] :
                right.filter(col=>preset === 'right' || keepRightKeys || !rightKeys.has(col));
        }
        this._presetKeys = this.presetKeySignature();
        const previous = new Map([...fallbackOrder,...this.state.order].map(o => [`${o.side}:${o.col}`,o]));
        this.state.order = ['l','r'].flatMap(side => this.state[`${side}Sel`].map(col =>
            previous.get(`${side}:${col}`) || {side,col,alias:''}));
        this.state.selectedOrderIdx = -1;
        this.renderSide('l');
        this.renderSide('r');
        this.renderSelectedOrder();
    },
    presetKeySignature() {
        const type = $('jeType').value;
        return JSON.stringify([['right','full'].includes(type), this.state.autoPreset === 'quick' && ['anti','semi'].includes(type),
            $('jeLeftTable').value,$('jeRightTable').value,this.buildOnString(this.state.rels)]);
    },
    syncOrderFromSelections() {
        const current = this.state.order[this.state.selectedOrderIdx];
        this.state.order = this.state.order.filter(o => this.state[`${o.side}Sel`].includes(o.col));
        const seen = new Set(this.state.order.map(o => `${o.side}:${o.col}`));
        for(const side of ['l','r']) {
            for(const col of this.state[`${side}Sel`]) {
                if(!seen.has(`${side}:${col}`)) this.state.order.push({side, col, alias:''});
            }
        }
        this.state.selectedOrderIdx = this.state.order.indexOf(current);
    },

    /* ── Order rendering ── */
    renderSelectedOrder() {
        const box = $('jeOrderList'); if(!box) return;
        const visible = this.state.order.filter(o => (o.side === 'l' ? this.state.showL : this.state.showR));
        if(!visible.length) {
            box.innerHTML = this.state.order.length ? '<div class="join-empty">当前筛选下没有输出列</div>' : '<div class="join-empty">勾选来源字段后，可在此调整顺序与列名。</div>';
            return;
        }
        const leftSel = $('jeLeftTable');
        const rightSel = $('jeRightTable');
        const leftName = (leftSel && leftSel.value) ? leftSel.value : '左表';
        const rightName = (rightSel && rightSel.value) ? rightSel.value : '右表';
        const cols = {l:new Set(this.getSource(leftName).headers), r:new Set(this.getSource(rightName).headers)};
        box.innerHTML = visible.map(o => {
            const idx = this.state.order.indexOf(o);
            const tableName = o.side === 'l' ? leftName : rightName;
            const labelRaw = `${tableName}.${o.col}`;
            const label = this.escapeHtml(labelRaw);
            const alias = this.escapeHtml(o.alias || '');
            const missing = this.sourceErrors[o.side] ? '来源不可用' : !cols[o.side].has(o.col) ? '字段缺失' : '';
            const selectedClass = (this.state.selectedOrderIdx === idx) ? ' selected' : '';
            return `
            <div class="join-chip${selectedClass}" data-idx="${idx}" draggable="true" tabindex="0">
                <div class="join-chip-main">
                    <span class="join-chip-label" title="${label}">${this.escapeHtml(o.col)}<small>${missing ? `<strong class="join-field-error">${missing}</strong> · ` : ''}${o.side === 'l' ? '左表' : '右表'} · ${this.escapeHtml(tableName)}</small></span>
                    <input class="join-alias" data-idx="${idx}" aria-label="${label} 的输出别名" placeholder="别名" value="${alias}">
                    <small class="join-alias-error join-field-error" id="jeAliasError_${idx}" hidden></small>
                </div>
                <div class="join-chip-actions">
                    <button class="icon-btn sm" data-move="-1" aria-label="上移 ${label}" title="上移 (Alt+↑)" ${idx === 0 ? 'disabled' : ''}>↑</button>
                    <button class="icon-btn sm" data-move="1" aria-label="下移 ${label}" title="下移 (Alt+↓)" ${idx === this.state.order.length - 1 ? 'disabled' : ''}>↓</button>
                    <button class="icon-btn sm danger" data-remove="1" aria-label="移除 ${label}" title="移除">×</button>
                </div>
            </div>`;
        }).join('');

        // Move buttons
        box.querySelectorAll('button[data-move]').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const idx = +btn.closest('[data-idx]').dataset.idx;
                this.moveOrder(idx, +btn.dataset.move);
            };
        });
        // Remove buttons
        box.querySelectorAll('button[data-remove]').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const idx = +btn.closest('[data-idx]').dataset.idx;
                this.removeOrder(idx);
            };
        });
        // Alias inputs
        box.querySelectorAll('.join-alias').forEach(inp => {
            const idx = Number(inp.dataset.idx);
            const hint = $(`jeAliasError_${idx}`);
            const showIssue = () => {
                const issue = aliasIssue(inp.value);
                hint.textContent = issue;
                hint.hidden = !issue;
                inp.setAttribute('aria-invalid',String(!!issue));
                if(issue) inp.setAttribute('aria-describedby',hint.id);
                else inp.removeAttribute('aria-describedby');
            };
            showIssue();
            inp.oninput = () => {
                this.state.order[idx].alias = inp.value.trim();
                showIssue();
                this.markDirty();
                this.updateAll();
            };
            inp.onclick = (e) => e.stopPropagation();
        });

        // Chip click to select
        box.querySelectorAll('.join-chip').forEach(chip => {
            chip.onclick = () => {
                const idx = +chip.dataset.idx;
                this.state.selectedOrderIdx = (this.state.selectedOrderIdx === idx) ? -1 : idx;
                box.querySelectorAll('.join-chip').forEach(row => row.classList.toggle('selected', +row.dataset.idx === this.state.selectedOrderIdx));
            };
            // DnD
            chip.addEventListener('dragstart', e => {
                this.dragIdx = +chip.dataset.idx;
                chip.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
            });
            chip.addEventListener('dragend', () => {
                chip.classList.remove('dragging');
                this.dragIdx = null;
                // Clear all drop indicators
                box.querySelectorAll('.join-chip').forEach(c => c.classList.remove('drop-before','drop-after'));
            });
            chip.addEventListener('dragover', e => {
                e.preventDefault();
                const rect = chip.getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                // Clear all indicators first
                box.querySelectorAll('.join-chip').forEach(c => c.classList.remove('drop-before','drop-after'));
                if(e.clientY < mid) {
                    chip.classList.add('drop-before');
                } else {
                    chip.classList.add('drop-after');
                }
            });
            chip.addEventListener('dragleave', () => {
                chip.classList.remove('drop-before','drop-after');
            });
            chip.addEventListener('drop', e => {
                e.preventDefault();
                chip.classList.remove('drop-before','drop-after');
                const to = +chip.dataset.idx;
                if(this.dragIdx === null || this.dragIdx === to) return;
                // Determine if dropping before or after
                const rect = chip.getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                const effectiveTo = e.clientY < mid ? to : to + 1;
                this.moveOrderTo(this.dragIdx, effectiveTo);
            });
        });
    },

    moveOrder(idx, delta) {
        const target = idx + delta;
        if(target < 0 || target >= this.state.order.length) return;
        this.state.autoPreset = '';
        const [item] = this.state.order.splice(idx, 1);
        this.state.order.splice(target, 0, item);
        this.state.selectedOrderIdx = target;
        this.renderSelectedOrder();
        $('jeOrderList').querySelector(`.join-chip[data-idx="${target}"]`)?.focus();
        this.updateAll();
        this.markDirty();
    },
    moveOrderTo(from, to) {
        if(from < 0 || to < 0 || from === to) return;
        this.state.autoPreset = '';
        const [item] = this.state.order.splice(from, 1);
        const adjustTo = to > from ? to - 1 : to;
        this.state.order.splice(adjustTo, 0, item);
        this.state.selectedOrderIdx = adjustTo;
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },
    moveOrderToEdge(pos) {
        const idx = this.state.selectedOrderIdx;
        if(idx < 0 || idx >= this.state.order.length) {
            Toast.show('请先在输出列表中点击选中一列');
            return;
        }
        this.state.autoPreset = '';
        const [item] = this.state.order.splice(idx, 1);
        if(pos === 'top') {
            this.state.order.unshift(item);
            this.state.selectedOrderIdx = 0;
        } else {
            this.state.order.push(item);
            this.state.selectedOrderIdx = this.state.order.length - 1;
        }
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },
    removeOrder(idx) {
        const item = this.state.order[idx];
        if(!item) return;
        this.state.autoPreset = '';
        this.state.order.splice(idx, 1);
        const arr = item.side === 'l' ? this.state.lSel : this.state.rSel;
        const sIdx = arr.indexOf(item.col);
        if(sIdx > -1) arr.splice(sIdx, 1);
        this.state.selectedOrderIdx = -1;
        this.renderColList('jeLList', this.getSource($('jeLeftTable').value).headers, this.state.lSel, 'l');
        this.renderColList('jeRList', this.getSource($('jeRightTable').value).headers, this.state.rSel, 'r');
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },
    rebuildOrder() {
        const aliasMap = new Map(this.state.order.map(o => [`${o.side}:${o.col}`, o.alias]));
        this.state.order = [];
        this.state.lSel.forEach(c => this.state.order.push({ side:'l', col:c, alias: aliasMap.get(`l:${c}`) || '' }));
        this.state.rSel.forEach(c => this.state.order.push({ side:'r', col:c, alias: aliasMap.get(`r:${c}`) || '' }));
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
        Toast.show('输出顺序已按 左→右 重建');
    },
    clearOrder() {
        if(this.state.order.length === 0) return;
        if(!confirm(`清空全部 ${this.state.order.length} 个输出列及其别名？`)) return;
        this.state.autoPreset = '';
        this.state.lSel = [];
        this.state.rSel = [];
        this.state.order = [];
        this.state.selectedOrderIdx = -1;
        this.renderColList('jeLList', this.getSource($('jeLeftTable').value).headers, this.state.lSel, 'l');
        this.renderColList('jeRList', this.getSource($('jeRightTable').value).headers, this.state.rSel, 'r');
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },
    keepOnly(side) {
        const removeCount = side === 'l' ? this.state.rSel.length : this.state.lSel.length;
        if(removeCount === 0) return;
        const sideName = side === 'l' ? '右表' : '左表';
        if(!confirm(`确定移除全部 ${sideName} 输出列（${removeCount} 列）吗？`)) return;
        this.state.autoPreset = '';
        if(side === 'l') this.state.rSel = [];
        if(side === 'r') this.state.lSel = [];
        this.state.order = this.state.order.filter(o => o.side === side);
        this.state.selectedOrderIdx = -1;
        this.renderColList('jeLList', this.getSource($('jeLeftTable').value).headers, this.state.lSel, 'l');
        this.renderColList('jeRList', this.getSource($('jeRightTable').value).headers, this.state.rSel, 'r');
        this.renderSelectedOrder();
        this.updateAll();
        this.markDirty();
    },

    /* ── ON conditions (rels) ── */
    renderRels() {
        $('jeKeyOrigin').hidden = true;
        const opts = (name,side) => {
            const search = $('jeKeySearch'+side.toUpperCase()).value.trim().toLowerCase();
            const selected = new Set(this.state.rels.map(rel => rel[side]));
            const item = this.getSource(name);
            const origins = Store.isManagedStep(item.source) ? this.sourceOrigins().origins(item) : null;
            const label = col => {
                const origin = origins?.get(col);
                return origin ? col+' · '+this.getSource(origin.value).name+'.'+origin.field : col;
            };
            return item.headers
                .filter(col => !search || label(col).toLowerCase().includes(search) || selected.has(col))
                .map(col => {
                    const safe = escapeHtml(col);
                    return `<option value="${safe}">${escapeHtml(label(col))}</option>`;
                }).join('');
        };
        const left = opts($('jeLeftTable').value,'l');
        const right = opts($('jeRightTable').value,'r');
        const box = $('jeRelContainer');

        box.innerHTML = this.state.rels.map((rel, i) => `
            <div class="join-rel-card" data-idx="${i}">
                ${i ? '<span class="join-and">且</span>' : ''}
                <div class="je-row">
                    <label><select class="je-rel-l" aria-label="条件 ${i+1} 左表字段" aria-describedby="jeRelMetaL_${i}"><option value="">选择左表字段</option>${left}</select>
                        <span class="rel-meta" id="jeRelMetaL_${i}"></span></label>
                    <span class="rel-equals" aria-hidden="true">=</span>
                    <label><select class="je-rel-r" aria-label="条件 ${i+1} 右表字段" aria-describedby="jeRelMetaR_${i}"><option value="">选择右表字段</option>${right}</select>
                        <span class="rel-meta" id="jeRelMetaR_${i}"></span></label>
                    <button class="icon-btn sm" data-swap title="交换左右字段" aria-label="交换条件 ${i+1} 的左右字段">⇄</button>
                    <button class="icon-btn sm" data-del title="删除条件" aria-label="删除条件 ${i+1}">×</button>
                </div>
            </div>`).join('');
        box.querySelectorAll('.join-rel-card').forEach((card, i) => {
            const relation = this.state.rels[i];
            for(const side of ['l','r']) {
                const select = card.querySelector(`.je-rel-${side}`);
                selectSavedValue(select, relation[side], this.sourceErrors[side] ? '来源不可用' : '字段缺失');
                select.onchange = () => {
                    this.rememberKeyChoice();
                    $('jeKeyOrigin').hidden = true;
                    relation[side] = select.value;
                    this.markDirty();
                    this.updateRelMeta();
                    this.updateAll();
                };
            }
            card.querySelector('[data-swap]').onclick = () => this.swapRel(i);
            card.querySelector('[data-del]').onclick = () => this.delRel(i);
        });
        this.updateRelMeta();
    },

    focusRel(index) {
        $('jeRelContainer').querySelectorAll('.je-rel-l')[index]?.focus();
    },
    addRel() {
        this.state.rels.push({l:'', r:''});
        this.markDirty();
        this.renderRels();
        this.updateAll();
        this.focusRel(this.state.rels.length - 1);
    },
    delRel(i) {
        if(this.state.rels[i].l || this.state.rels[i].r) this.rememberKeyChoice();
        this.state.rels.splice(i, 1);
        if(this.state.rels.length === 0) this.state.rels.push({l:'', r:''});
        this.markDirty();
        this.renderRels();
        this.updateAll();
        this.focusRel(Math.min(i, this.state.rels.length - 1));
    },
    swapRel(i) {
        const r = this.state.rels[i];
        if(!r) return;
        this.rememberKeyChoice();
        const tmp = r.l; r.l = r.r; r.r = tmp;
        this.markDirty();
        this.renderRels();
        this.updateAll();
        this.focusRel(i);
    },
    autoMatchRels() {
        const left = this.getSource($('jeLeftTable').value).headers;
        const right = this.getSource($('jeRightTable').value).headers;
        const fold = name => name.normalize('NFKC').toLowerCase().replace(/[ _.-]+/g,'');
        const byName = new Set(left);
        const byFold = new Map();
        for(const col of left) {
            const key = fold(col);
            if(!byFold.has(key)) byFold.set(key,[]);
            byFold.get(key).push(col);
        }
        const pairs = [];
        for(const r of right) {
            const choices = byName.has(r) ? [r] : byFold.get(fold(r)) || [];
            if(choices.length === 1 && !relationSyntaxIssue([{l:choices[0],r}])) pairs.push({l:choices[0],r});
        }
        if(!pairs.length) return Toast.show('没有可用的同名匹配字段',true);
        const existing = this.state.rels.filter(rel=>rel.l || rel.r);
        const accept = chosen => {
            if(!chosen.length) return Toast.show('请勾选要匹配的字段',true);
            if(existing.length) this.rememberKeyChoice();
            this.state.rels = chosen;
            $('jeSameNames').hidden = true;
            this.markDirty();
            this.renderRels();
            this.updateAll();
            this.focusRel(0);
        };
        if(pairs.length === 1 && !existing.length) return accept(pairs);
        const box = $('jeSameNames');
        const list = $('jeSameNameFields');
        list.replaceChildren();
        for(const pair of pairs) {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = existing.some(rel=>rel.l===pair.l && rel.r===pair.r);
            label.append(input, ' '+pair.l+' = '+pair.r);
            list.append(label);
        }
        $('jeUseSameNames').onclick = () => accept(pairs.filter((_,i)=>list.querySelectorAll('input')[i].checked));
        box.hidden = false;
        list.querySelector('input')?.focus();
    },

    // Restrict automatic matches to a single unambiguous choice. Never submit it.
    prefillKeys(suggestions) {
        if(!$('joinModal').classList.contains('from-headers') || this.state.dirty ||
            this.state.rels.length!==1 || this.state.rels.some(rel=>rel.l || rel.r)) return;
        const cfg = this.getCurrentConfig();
        const raw = [...this.sources.values()].filter(source=>source.ref.kind==='table').map(source=>source.source);
        const views = Store.getViews();
        const matches = new Set();
        for(const view of views) {
            if(typeof view.on!=='string' || !view.on || view.left!==cfg.left || view.right!==cfg.right) continue;
            if(['left','right'].every(side=>{
                const {table,view:source} = Joiner.findSource(raw,views,view[side],view[side+'Ref']);
                return (table || source) === this.getSource($(side==='left'?'jeLeftTable':'jeRightTable').value).source;
            })) matches.add(view.on);
        }
        let rels, message;
        if(matches.size===1) {
            rels = [...matches][0].split(',').map(pair=>{
                const [l,r] = pair.split('=').map(x=>x.trim());
                return {l,r};
            });
            message = '已沿用已保存视图的匹配条件，请核对';
        } else if(!matches.size && suggestions.length) {
            const [best,next] = suggestions;
            if(best.common<3 || best.leftMatches!==best.leftSampled || best.rightDuplicates ||
                best.score<12 || (next && best.score-next.score<3)) return;
            rels = [{l:best.l,r:best.r}];
            message = '已按样本推荐匹配字段，请核对';
        }
        if(!rels || relationSyntaxIssue(rels) || rels.some(({l,r})=>
            !this.getSource($('jeLeftTable').value).headers.includes(l) ||
            !this.getSource($('jeRightTable').value).headers.includes(r))) return;
        const focus = $('jeRelContainer').contains(document.activeElement);
        this.state.rels = rels;
        this.renderRels();
        $('jeKeyOrigin').textContent = message;
        $('jeKeyOrigin').hidden = false;
        this.updateAll();
        if(focus) this.focusRel(0);
    },
    async loadSuggestions(left, right) {
        const box = $('jeKeySuggestions');
        $('jeTrialHint').hidden = true;
        this._suggestionRequest?.abort();
        const request = new AbortController();
        this._suggestionRequest = request;
        if(this.hasMissingSource()) {
            box.textContent = '恢复或替换来源后可查看推荐。';
            return;
        }
        box.textContent = left && right ? '正在比较字段样本…' : '选定两张来源表后可查看推荐。';
        if(!left || !right) return;
        try {
            const suggestions = await TableRegistry.getJoinSuggestions(this.getCurrentConfig(),request.signal,this.state.steps);
            if(this._suggestionRequest !== request) return;
            this.prefillKeys(suggestions);
            if(!suggestions.length) {
                box.textContent = '样本中没有明确的候选，请手动选择匹配字段。';
                return;
            }
            box.replaceChildren();
            for(const item of suggestions) {
                const row = document.createElement('div');
                row.className = 'join-suggestion';
                for(const action of ['use','append']) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = action === 'use' ? 'sm tonal' : 'sm text-button';
                    btn.dataset.keyAction = action;
                    btn.dataset.left = item.l;
                    btn.dataset.right = item.r;
                    btn.onclick = () => this.applySuggestion(item,action === 'append');
                    row.appendChild(btn);
                }
                const reason = document.createElement('span');
                const shared = item.shared?.length ? ` · 共同值示例 ${item.shared.join('、')}` : '';
                reason.textContent = `样本 · ${item.nameReason} · 左侧有效值匹配 ${item.leftMatches}/${item.leftSampled} 行 · 右侧重复 ${item.rightDuplicates}/${item.rightSampled} 行${shared}`;
                row.appendChild(reason);
                box.appendChild(row);
            }
            this.updateSuggestionButtons();
            if(!$('jeKeyOrigin').hidden && suggestions.length===1) box.closest('details').open = false;
        } catch(error) {
            if(this._suggestionRequest === request && error.name !== 'AbortError') {
                box.textContent = `无法推荐关联键：${error.message} `;
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.textContent = '重试推荐';
                retry.onclick = () => this.loadSuggestions(left,right);
                box.append(retry);
            }
        }
    },
    updateSuggestionButtons() {
        const existing = this.state.rels.filter(rel => rel.l || rel.r);
        const buttons = $('jeKeySuggestions').querySelectorAll('button[data-key-action]');
        $('jeTrialHint').hidden = !buttons.length || !existing.some(rel => rel.l && rel.r);
        for(const button of buttons) {
            const match = existing.some(rel => rel.l === button.dataset.left && rel.r === button.dataset.right);
            const pair = `${button.dataset.left} = ${button.dataset.right}`;
            if(button.dataset.keyAction === 'append') {
                button.textContent = '追加条件';
                button.setAttribute('aria-label',`追加条件 ${pair}`);
                button.hidden = !existing.some(rel => rel.l && rel.r);
                button.disabled = match;
            } else {
                const action = existing.length === 1 && match ? '已采用' : existing.length ? '试用' : '采用';
                button.textContent = `${action} ${pair}`;
                button.title = action === '试用' ? '用这一对字段替换当前条件' : '';
                button.disabled = existing.length === 1 && match;
            }
        }
    },
    applySuggestion({l,r}, append) {
        const rels = this.state.rels;
        let index = 0;
        if(append) {
            if(rels.some(rel => rel.l === l && rel.r === r)) return;
            this.rememberKeyChoice();
            index = rels.findIndex(rel => (!rel.l || rel.l === l) && (!rel.r || rel.r === r));
            if(index < 0) index = rels.length;
            rels[index] = {l,r};
        } else {
            if(rels.some(rel=>rel.l || rel.r)) this.rememberKeyChoice();
            this.state.rels = [{l,r}];
        }
        this.markDirty();
        this.renderRels();
        this.updateAll();
        this.focusRel(index);
    },
    rememberKeyChoice() {
        this.keyUndo = {
            rels:this.state.rels.map(rel => ({...rel})),
            order:this.state.order.slice()
        };
    },
    undoKeyChoice() {
        if(!this.keyUndo) return;
        const {rels,order} = this.keyUndo;
        this.keyUndo = null;
        this.state.rels = rels;
        // Keep manual selections. Presets may need aliases for columns hidden by the trial key.
        if(this.state.autoPreset && rels.some(rel => rel.l && rel.r)) {
            this.setPresetColumns(this.state.autoPreset, order);
        }
        this.renderRels();
        this.updateAll();
        this.markDirty();
        this.focusRel(0);
    },

    updateRelMeta() {
        const left = $('jeLeftTable').value;
        const right = $('jeRightTable').value;
        const leftCols = this.getSource(left).headers;
        const rightCols = this.getSource(right).headers;
        const complete = this.state.rels.filter(rel => rel.l && rel.r).length;
        $('jeRelHint').textContent = complete > 1 ? `${complete} 组 · 须同时满足` : '';
        this.state.rels.forEach((rel, i) => {
            for(const [side, table] of [['l', left], ['r', right]]) {
                const el = $(`jeRelMeta${side.toUpperCase()}_${i}`);
                const meta = this.getColMeta(table, rel[side]);
                el.textContent = rel[side] && meta.type !== 'empty' && meta.sample !== '-' ? `示例 · ${meta.sample}` : '';
            }
            const swap = $('jeRelContainer').children[i].querySelector('[data-swap]');
            swap.disabled = !rel.l || !rel.r || rel.l === rel.r || !leftCols.includes(rel.r) || !rightCols.includes(rel.l);
        });
    },

    /* ── Validation ── */
    buildOnString(rels) {
        return rels.filter(r => r.l && r.r).map(r => `${r.l}=${r.r}`).join(',');
    },
    buildSelectString() {
        return this.state.order.map(formatOutput).join(',');
    },
    getCurrentConfig() {
        const left = this.getSource($('jeLeftTable').value);
        const right = this.getSource($('jeRightTable').value);
        const leftRef = this.state.sourceRefs.left || left.ref;
        const rightRef = this.state.sourceRefs.right || right.ref;
        return {
            view: $('jeName').value.trim(),
            left: left.name || $('jeLeftTable').value,
            right: right.name || $('jeRightTable').value,
            ...(leftRef ? {leftRef} : {}),
            ...(rightRef ? {rightRef} : {}),
            type: $('jeType').value,
            on: this.buildOnString(this.state.rels),
            select: this.buildSelectString()
        };
    },

    validate() {
        const errors = [];
        const warnings = [];
        const name = $('jeName').value.trim();
        const leftVal = $('jeLeftTable').value;
        const rightVal = $('jeRightTable').value;

        if(!name) errors.push('请填写视图名称');
        if(['__proto__','prototype','constructor'].includes(name)) errors.push('该视图名称不可使用');
        if(name && this.isNameConflict(name, this.state.editIdx)) errors.push('视图名称与已有表/视图冲突');
        if(!leftVal || !rightVal) errors.unshift(leftVal && this.state.contextual ? '请选择要关联的右表' : '请先解析数据，再选择左右表');
        const left = this.getSource(leftVal), right = this.getSource(rightVal);
        for(const [side, source] of [['左表',left],['右表',right]]) {
            if(source.error) errors.push(`${side}不可用：${source.error}。请恢复来源或选择替代表。`);
        }

        // Validate rels with specific indices
        const incompleteIdxs = [];
        const validRels = [];
        this.state.rels.forEach((r, i) => {
            if(r.l && r.r) validRels.push(i);
            else if(r.l || r.r) incompleteIdxs.push(i + 1);
        });
        if(incompleteIdxs.length) errors.push(`关联条件 #${incompleteIdxs.join(', #')} 字段不完整`);
        if(!validRels.length && !incompleteIdxs.length) errors.push('请选择至少一对匹配字段');

        const leftCols = left.headers, rightCols = right.headers;
        const staleRels = [];
        this.state.rels.forEach((r, i) => {
            if(r.l && !leftCols.includes(r.l)) staleRels.push(`#${i+1} 左:${r.l}`);
            if(r.r && !rightCols.includes(r.r)) staleRels.push(`#${i+1} 右:${r.r}`);
        });
        if(staleRels.length) errors.push(`关联字段不存在: ${staleRels.join(', ')}`);
        const relationIssue = relationSyntaxIssue(this.state.rels);
        if(relationIssue) errors.push(relationIssue);

        if(this.state.order.length === 0) errors.push('至少选择一个输出列');
        const outputIssue = this.outputIssue(leftCols,rightCols);
        if(outputIssue) errors.push(outputIssue);

        const cfg = this.getCurrentConfig();
        const rawNames = TableRegistry.getAvailableRawTables().map(t => t.name);
        const previous = Store.getViews()[this.state.editIdx]?.view;
        const renaming = previous && name && previous !== name;
        const planned = renaming ? Store.planViewUpsert({index:this.state.editIdx,view:cfg,steps:this.state.steps,rawNames})?.views : null;
        const views = planned || Store.getViews().concat(this.state.steps || []);
        const proposed = planned?.[this.state.editIdx] || cfg;
        if(name && leftVal && rightVal && Joiner.hasDependencyCycle(proposed, views, rawNames)) {
            errors.push('视图依赖会形成循环引用');
        }
        const affected = renaming ? Store.getDependentViews([previous],rawNames) : [];

        // Dedup warnings
        const headers = this.state.order.map(o => (o.alias || o.col || '').trim()).filter(Boolean);
        const dupeSet = new Set();
        const dupes = headers.filter(h => {
            if(dupeSet.has(h)) return true;
            dupeSet.add(h);
            return false;
        });
        if(dupes.length) {
            const uniqueDupes = Array.from(new Set(dupes));
            warnings.push(`输出列将自动去重: ${uniqueDupes.join(', ')}`);
        }

        return { ok: errors.length === 0, errors, warnings, affected };
    },

    outputIssue(leftCols, rightCols) {
        const cols = {l:new Set(leftCols), r:new Set(rightCols)};
        const tables = {l:$('jeLeftTable').value, r:$('jeRightTable').value};
        for(const field of this.state.order) {
            const name = `${tables[field.side]}.${field.col}`;
            if(!cols[field.side].has(field.col)) return `输出字段 ${name} 缺失，请恢复字段或从输出列中移除。`;
            if(aliasIssue(field.alias)) return `请修正 ${name} 的输出别名（含英文逗号）。`;
            if(!canRepresentOutput(field)) {
                return `输出字段“${name}”与选列语法冲突，请修改来源表头或移除此列。`;
            }
        }
        return '';
    },

    enabledDependents() {
        const original = Store.getViews()[this.state.editIdx];
        if(!original) return [];
        const rawNames = TableRegistry.getAvailableRawTables().map(t => t.name);
        return Store.getDependentViews([original.view],rawNames).filter(name => Store.getEnabledViews().includes(name));
    },
    activationState() {
        const request = this._statsRequest;
        const rows = request?.outRows, columns = this.state.order.length;
        const enabled = $('jeEnabled').checked;
        const issue = request?.error || (rows != null ? Joiner.sizeWarning(rows,columns) : '');
        const dependents = enabled ? [] : this.enabledDependents();
        const active = enabled || (dependents.length > 0 && !issue);
        const pending = active && rows == null && !issue;
        return {rows,columns,enabled,issue,dependents,active,pending,blocked:pending || (enabled && !!issue)};
    },
    updateSaveState() {
        const {ok, errors, warnings, affected} = this.validate();
        const context = ok ? this.planCurrentView() : null;
        const impact = context?.impact || [];
        const impactText = impact.map(item=>`${item.name} · ${item.error}`).join('\n');
        if(this.impactText !== impactText) $('jeConfirmImpact').checked = false;
        this.impactText = impactText;
        const activeImpact = impact.some(item=>Store.getEnabledViews().includes(item.name));
        $('jeRenameImpact').textContent = [
            affected.length ? `改名后将同步更新来源引用，涉及 ${affected.join('、')}。` : '', impactText
        ].filter(Boolean).join('\n');
        $('jeImpactChoice').hidden = !activeImpact;
        const {rows,columns,enabled,issue,dependents,active,pending,blocked} = this.activationState();
        $('jeSize').textContent = rows != null && columns ? `预计 ${rows.toLocaleString('zh-CN')} 行 × ${columns} 列 · ${(rows*columns).toLocaleString('zh-CN')} 个单元格` : '';
        let advice = '';
        if(issue) {
            advice = enabled ? '。可取消启用，先保存配置。' : '。将保存为未启用。';
            if(dependents.length) advice += `保存时也将停用依赖此来源的 ${dependents.join('、')}。`;
        }
        const warn = $('jeWarn');
        warn.textContent = errors[0] || this._saveError || (this._saveRequest && '正在核对启用后的合计规模…')
            || issue + advice || (pending && '正在核对结果规模…') || warnings[0] || '可以保存';
        warn.title = [...errors, ...warnings].join('\n');
        warn.className = ok ? (issue || this._saveError || warnings.length ? 'warning' : 'ok') : '';
        $('jeSave').disabled = !ok || blocked || !!this._saveRequest || (activeImpact && !$('jeConfirmImpact').checked);
        $('jeAccept').disabled = !ok || blocked || !!this._saveRequest;
        $('jeSave').title=$('jeSave').disabled ? activeImpact && !$('jeConfirmImpact').checked ? '请确认受影响的视图' : warn.textContent : '';
        $('jeAccept').title=$('jeAccept').disabled ? warn.textContent : '';
        if(this.draft?.inline) {
            $('draftDone').title=$('jeSave').title;
            $('draftDone').disabled = $('jeSave').disabled;
            this.renderDraftRows();
        }
        $('jeSave').textContent = this.state.fromHeaders && enabled ? '直接保存并查看' : (this.state.contextual || this.state.editingResult) && enabled ? '保存并查看' : '保存视图';
        this.scheduleBudgetCheck(context,active,rows);
    },
    planCurrentView(view=this.getCurrentConfig()) {
        const rawNames = TableRegistry.getAvailableRawTables().map(t=>t.name);
        const {enabled,issue} = this.activationState();
        const disableViews = [...this.budgetDisabled || []];
        const payload = {index:this.state.editIdx,view,steps:this.state.steps,enabled,rawNames,disableViews,disableDependents:!enabled && !!issue};
        const original = Store.getViews()[this.state.editIdx];
        const names = original ? Store.getDependentViews([original.view],rawNames) : [];
        if(payload.steps?.length) {
            const needed = new Set(Store.withJoinSteps([view],payload.steps));
            payload.steps = payload.steps.filter(step=>needed.has(step));
        }
        const proposed = Store.planViewUpsert(payload);
        const impact = proposed && names.length ? TableRegistry.getViewImpact(proposed.views,names) : [];
        if($('jeConfirmImpact').checked) payload.disableViews = [...new Set([...disableViews,...impact.map(item=>item.name)])];
        return {payload,impact,plan:payload.disableViews === disableViews ? proposed : Store.planViewUpsert(payload)};
    },
    cancelBudgetCheck() {
        const check = this.budgetCheck;
        this.budgetCheck = null;
        clearTimeout(check?.timer);
        check?.controller?.abort();
        $('jeBudgetNotice').hidden = true;
    },
    prepareBudgetCheck(context,active,rows,retryFailed=false) {
        const {plan,payload} = context || {};
        // Saving adds timestamps, which do not affect the proposed query.
        const {createdAt,updatedAt,...view} = payload?.view || {};
        const key = plan && active && rows != null ? JSON.stringify([
            Store.revision,this._statsRequest?.key,rows,payload.index,view,payload.rawNames,plan.enabledViews
        ]) : '';
        const previous = this.budgetCheck;
        if(previous?.key === key && !(retryFailed && previous.failed)) return previous;
        if(previous) this.cancelBudgetCheck();
        if(!key) return null;
        this.budgetCheck = {key,plan,view:view.view,rows};
        return this.budgetCheck;
    },
    runBudgetCheck(check) {
        if(check.promise) return check.promise;
        clearTimeout(check.timer);
        const controller = new AbortController();
        check.controller = controller;
        check.promise = Promise.resolve().then(() => {
            if(controller.signal.aborted) return;
            return TableRegistry.checkViewBudget(check.plan.enabledViews,check.plan.views,{view:check.view,rows:check.rows},controller.signal);
        });
        check.promise.catch(error => {
            check.failed = true;
            if(this.budgetCheck !== check || controller.signal.aborted) return;
            $('jeBudgetMessage').textContent = error.message;
            $('jeBudgetNotice').hidden = false;
        });
        return check.promise;
    },
    scheduleBudgetCheck(context,active,rows) {
        if($('joinModal').classList.contains('hidden') && !this.draft?.inline) return;
        const previous = this.budgetCheck;
        const check = this.prepareBudgetCheck(context,active,rows);
        if(check && check !== previous) check.timer = setTimeout(() => this.runBudgetCheck(check),180);
    },
    renderBudgetChoices() {
        const box = $('jeBudgetViewList');
        box.replaceChildren();
        const current = Store.getViews()[this.state.editIdx]?.view;
        for(const name of Store.getEnabledViews().filter(name=>name !== current)) {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = !this.budgetDisabled.has(name);
            checkbox.onchange = () => {
                if(checkbox.checked) this.budgetDisabled.delete(name); else this.budgetDisabled.add(name);
                this.markDirty();
                this.updateSaveState();
            };
            label.append(checkbox,` ${name}`);
            box.append(label);
        }
        $('jeBudgetViews').hidden = !box.children.length;
    },
    hasMissingSource() {
        return !!(this.sourceErrors.l || this.sourceErrors.r);
    },
    updateStatus() {
        $('jeStatus').textContent = `${this.state.order.length} 列`;
        const missingSource = this.hasMissingSource();
        $('jeAutoRel').disabled = missingSource || !$('jeLeftTable').value || !$('jeRightTable').value;
        $('jePresetEnrich').disabled = missingSource || !this.state.rels.some(rel => rel.l && rel.r);
        $('jePresetEnrich').title = ['right','full'].includes($('jeType').value)
            ? '保留右表匹配字段，便于识别仅右表的行' : '略过右表匹配字段，保留已选字段的别名';
        $('jePresetLeft').disabled = missingSource || !$('jeLeftTable').value;
        $('jePresetRight').disabled = missingSource || !$('jeRightTable').value;
        this.updateSuggestionButtons();
        $('jeUndoKey').hidden = !this.keyUndo;
        $('jeResetPreset').hidden = !this.state.contextual;
        $('jeResetPreset').disabled = $('jePresetEnrich').disabled;
        $('jeQuickHint').textContent = this.state.autoPreset === 'quick'
            ? '自动选列随匹配字段和连接方式调整。' : '当前使用已选字段，可恢复快捷选列。';
        $('jeJoinShape').dataset.mode = $('jeType').value;
        const type = $('jeType').value;
        const left = $('jeLeftTable').value, right = $('jeRightTable').value;
        const l = Store.isManagedStep(this.sources?.get(left)?.source) ? '已关联结果' : left ? '“'+left+'”' : '左表', r = right ? '“'+right+'”' : '右表';
        $('jeTypeHint').textContent = {
            inner:'只保留两表匹配的记录', left:'保留'+l+'全部记录', right:'保留'+r+'全部记录',
            full:'保留'+l+'和'+r+'全部记录', semi:l+'的匹配记录只保留一次，'+r+'取第一条命中',
            anti:'只保留'+l+'中未匹配的记录'
        }[type] || '';
    },
    renderSample(request, select) {
        if(!request.sample) return;
        const issue = this.outputIssue(request.sample.leftHeaders, request.sample.rightHeaders);
        if(request.select === select && request.outputIssue === issue) return;
        request.select = select;
        request.outputIssue = issue;
        this.renderDiagnostics();
        const box = $('jeSample');
        if(issue) {
            $('jeSampleCount').textContent = '';
            box.textContent = '修正输出列后可查看样例。';
            return;
        }
        const projected = Joiner.projectSample(request.sample, select);
        request.projected = projected;
        $('jeSampleCount').textContent = projected.headers.length ? `${projected.rows.length} 行` : '';
        if(!projected.headers.length) box.textContent = '勾选输出字段或套用选列组合即可查看样例。';
        else if(!projected.rows.length) box.textContent = '当前关联条件和连接方式没有输出行。';
        else box.replaceChildren(TableBuilder.buildJoinSample(projected));
    },
    renderInspection(request, {type,select}) {
        if(!request.inspection) return;
        if(request.type !== type) {
            const stats = Joiner.summarizeInspection(request.inspection,type);
            const scope=(id,total)=>{
                const item=this.getSource($(id).value);
                const name=Store.isManagedStep(item?.source) ? '已关联结果' : item?.name;
                const preview=this.previewByName?.(item?.ref.kind==='view'?'JOIN:'+name:name);
                const visible=preview?.totalRows ?? preview?.rows?.length;
                return name+' '+(visible!=null ? visible+'/' : '')+total+' 行';
            };
            $('jeScopeCounts').textContent='按全部来源行关联（预览 / 全量） · '+scope('jeLeftTable',stats.leftRows)+' · '+scope('jeRightTable',stats.rightRows);
            const n = value => value.toLocaleString('zh-CN');
            const pairs = `${n(stats.matched)} 对匹配`;
            const left = `${n(stats.leftOnly)} 行左表未匹配`;
            const right = `${n(stats.rightOnly)} 行右表未匹配`;
            const breakdown = ({
                left:[pairs,left], right:[pairs,right], full:[pairs,left,right], inner:[pairs],
                semi:[`${n(stats.leftMatched)} 行左表记录，每行只保留一次`],
                anti:[`仅保留 ${left}记录`]
            }[type] || [pairs]).join(' ＋ ');
            const ratio = stats.leftMatched / stats.leftRows;
            const coverage = !stats.leftRows ? '—'
                : ratio > 0 && ratio < 0.001 ? '&lt;0.1%'
                : ratio < 1 && ratio > 0.999 ? '&gt;99.9%'
                : ratio.toLocaleString('zh-CN',{style:'percent',maximumFractionDigits:1});
            const checks = [
                ['leftOnly','左表未匹配',stats.leftOnly],['rightOnly','右表未匹配',stats.rightOnly],
                ['duplicate','重复匹配',stats.leftMultiple],['blank','空键命中',stats.blankMatched]
            ];
            request.checks = request.inspection.examples ? checks.filter(([, ,count])=>count) : [];
            const inspect = (kind,label,count) => request.inspection.examples && count
                ? `<button type="button" class="join-inspect" data-diagnostic="${kind}" aria-label="查看${label}样例">${label} ${n(count)} ›</button>`
                : `<span>${label} ${n(count)}</span>`;
            const notes = [];
            request.expansion = stats.leftMultiple && !['semi','anti'].includes(type) ? n(stats.leftMultiple)+' 条记录将展开为多行 · ' : '';
            if(stats.leftMultiple) {
                const effect = ['semi','anti'].includes(type) ? '。' : '，在结果中展开为多行。';
                notes.push(`${n(stats.leftMultiple)} 条左表记录匹配多条右表记录${effect}`);
            }
            if(stats.blankMatched) notes.push(`${n(stats.blankMatched)} 条左表记录通过含空值的键匹配。有效键匹配 ${n(stats.leftMatched-stats.blankMatched)} 条。`);
            if(!stats.matched && stats.leftRows && stats.rightRows) notes.push('两表没有匹配记录。可换一个候选键或检查对应字段的值。');
            $('jePreview').innerHTML = `<dl class="join-metrics">
                <div><dt>输出行数</dt><dd>${n(stats.outRows)}</dd><dd class="join-breakdown">${breakdown}</dd></div>
                <div><dt>左表已匹配</dt><dd>${n(stats.leftMatched)}/${n(stats.leftRows)} · ${coverage}</dd></div>
                <div><dt>匹配对数</dt><dd>${n(stats.matched)}</dd></div>
                </dl><div class="join-checks">
                ${checks.filter(([, ,count],i)=>i<2 || count).map(args=>inspect(...args)).join('')}
                </div>`
                + notes.map(note => `<p class="join-match-note">${note}</p>`).join('');
            Object.assign(request,{type,sample:stats.sample,outRows:stats.outRows,select:null});
            $('jeDiagnosticControls').hidden = !request.inspection.examples;
        }
        this.renderSample(request,select);
    },
    inspectKeys(kind) {
        const picker = $('jeDiagnosticKind');
        picker.value = kind;
        this.renderDiagnostics();
        picker.focus({preventScroll:true});
        $('jeDiagnosticControls').scrollIntoView({block:'nearest'});
    },
    renderDiagnostics() {
        const inspection = this._statsRequest?.inspection;
        const kind = $('jeDiagnosticKind').value;
        const box = $('jeDiagnosticSample');
        if(!inspection?.examples || !kind) {
            box.replaceChildren?.();
            return;
        }
        const data = Joiner.diagnosticSample(inspection,kind,this.getCurrentConfig());
        if(data.rows.length) box.replaceChildren(TableBuilder.buildJoinSample({...data,label:'JOIN 异常键样例'}));
        else box.textContent = '没有此类记录。';
    },
    async updatePreview() {
        const el = $('jePreview');
        const cfg = this.getCurrentConfig();
        const relationIssue = relationSyntaxIssue(this.state.rels);
        if(this.hasMissingSource() || relationIssue) {
            this.resetInspection();
            el.textContent = relationIssue || '恢复或替换缺失的来源后可预览。';
            $('jeSampleCount').textContent = '';
            $('jeSample').textContent = relationIssue ? '修正关联条件后可查看样例。' : '等待来源恢复。';
            return;
        }
        if(!cfg.left || !cfg.right || !cfg.on || this.state.rels.some(r => !!r.l !== !!r.r)) {
            this.resetInspection();
            $('jeSampleCount').textContent = '';
            $('jeSample').textContent = '请先选好两侧的匹配字段。';
            el.textContent = cfg.left && cfg.right ? '选好两侧的匹配字段后，将显示输出行数。'
                : this.state.contextual ? '选择要关联的表，即可查看推荐关联键。' : '请先解析数据，再选择参与关联的表。';
            return;
        }
        // This scan depends on the data and equality keys. The connection type selects the result from it.
        const key = JSON.stringify([Store.revision,TableRegistry.isBackground(),cfg.left,cfg.right,cfg.leftRef,cfg.rightRef,cfg.on]);
        if(this._statsRequest?.key === key) {
            this.renderInspection(this._statsRequest,cfg);
            return;
        }
        this.resetInspection();
        const request = {key,revision:Store.revision,controller:new AbortController()};
        this._statsRequest = request;
        $('jeSampleCount').textContent = '';
        $('jeSample').textContent = '正在生成样例…';
        try {
            if(TableRegistry.isBackground()) el.textContent = '正在计算匹配行数…';
            const inspection = await TableRegistry.inspectJoin(cfg,request.controller.signal,this.state.steps);
            if(this._statsRequest !== request) return;
            if(!inspection) { request.error = '无法核对来源表与关联条件'; el.textContent = request.error; $('jeSample').textContent = ''; return; }
            request.inspection = inspection;
            this.renderInspection(request,this.getCurrentConfig());
        } catch(error) {
            if(this._statsRequest === request) {
                request.error = `无法核对结果规模：${error.message}`;
                el.textContent = `预览失败：${error.message}`;
                $('jeRetry').hidden = false;
                $('jeSample').textContent = '';
            }
        } finally {
            if(this._statsRequest === request) this.updateSaveState();
        }
    },
    resetInspection() {
        $('jeScopeCounts').textContent='';
        this._statsRequest?.controller?.abort();
        this._statsRequest = null;
        $('jeRetry').hidden = true;
        $('jeDiagnosticControls').hidden = true;
        $('jeDiagnosticKind').value = '';
        $('jeDiagnosticSample').replaceChildren?.();
    },
    updateDependencyInfo() {
        const lName = $('jeLeftTable').value;
        const rName = $('jeRightTable').value;
        const el = $('jeDependency');
        if(!el) return;
        const raw = TableRegistry.getAvailableRawTables();
        const parts = [];
        for(const [side, name] of [['左表',lName],['右表',rName]]) {
            if(!name) continue;
            const source = this.getSource(name);
            const {view,table} = Joiner.findSource(raw,Store.getViews().concat(this.state.steps || []),source.name || name,source.ref);
            const stamp = view && this.formatTime(view.updatedAt || view.createdAt);
            const detail = table ? `原始表 · ${table.headers.length} 列`
                : view ? this.buildDependencyChain(view.view,raw,source.ref) + (stamp ? ` · ${stamp}` : '') : '来源不可用';
            parts.push(`<div class="dep-chain"><strong>${side} ${this.escapeHtml(source.name || name)}</strong> · ${detail}</div>`);
        }
        el.innerHTML = parts.length ? parts.join('') : '<span class="muted">选择左右表查看结构</span>';
    },
    buildDependencyChain(name, raw, ref, seen=new Set(), depth=0) {
        const {view:v,table} = Joiner.findSource(raw,Store.getViews().concat(this.state.steps || []),name,ref);
        if(table) return `<span style="color:var(--success)">${this.escapeHtml(table.name)}</span>`;
        if(!v) return `<span class="join-field-error">${this.escapeHtml(name)}（来源不可用）</span>`;
        if(seen.has(v.view) || depth >= 10) return `<span>${this.escapeHtml(v.view)} …</span>`;
        const next = new Set(seen); next.add(v.view);
        const indent = '&nbsp;&nbsp;'.repeat(depth);
        const left = this.buildDependencyChain(v.left,raw,v.leftRef,next,depth + 1);
        const right = this.buildDependencyChain(v.right,raw,v.rightRef,next,depth + 1);
        return `<b>${this.escapeHtml(v.view)}</b><br>${indent}├左: ${left}<br>${indent}└右: ${right}`;
    },

    renderUpstreamRepair() {
        const box = $('jeUpstreamRepair');
        box.replaceChildren();
        const cfg = this.getCurrentConfig();
        const views = Store.getViews();
        const raw = TableRegistry.getAvailableRawTables();
        const {view} = Joiner.findSource(raw,views,cfg.left,cfg.leftRef);
        box.hidden = !view || !this.state.continuedSource || !!this.repairDraft || !cfg.right;
        if(box.hidden) return;
        const appendButton = (label,side,col) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'sm';
            button.textContent = label;
            button.onclick = () => this.editUpstream(views.indexOf(view),side,col);
            box.append(button);
        };
        const current = this.getSource($('jeLeftTable').value).headers;
        const right = this.getSource($('jeRightTable').value).headers;
        const fold = name => name.normalize('NFKC').toLowerCase().replace(/[ _.-]+/g,'');
        const wanted = new Set(right.filter(col=>!current.some(name=>fold(name)===fold(col))).map(fold));
        const selected = Joiner.buildSelectTokens(view.select);
        let remaining = 4;
        for(const [side,key] of [['l','left'],['r','right']]) {
            const source = Joiner.describeSource(raw,views,view[key],view[`${key}Ref`]);
            for(const col of source.headers) {
                if(!remaining || !wanted.has(fold(col)) || !canRepresentOutput({side,col}) ||
                    selected.some(t=>t.col===col && (['r','right'].includes(t.side) ? 'r' : 'l')===side)) continue;
                appendButton(`补入上游字段 ${view[key]}.${col}`,side,col);
                remaining--;
            }
        }
        appendButton(`编辑上游视图 ${view.view}`);
    },
    editUpstream(index,side,col) {
        if(index < 0) return;
        this.repairDraft = {
            config:this.getCurrentConfig(),state:structuredClone(this.state),
            enabled:$('jeEnabled').checked,budgetDisabled:[...this.budgetDisabled]
        };
        this.open(index);
        if(col) {
            this.selectColumns(side,[col],true);
            this.renderSide(side);
        }
    },
    restoreRepairDraft() {
        const draft = this.repairDraft;
        this.repairDraft = null;
        this.open(-1,draft.state.prevLeft,true);
        const {config,state} = draft;
        Object.assign(this.state,state);
        const left = this.savedSource(config.left,config.leftRef,'left');
        const right = this.savedSource(config.right,config.rightRef,'right');
        this.state.prevLeft = this.state.continuedSource = left;
        this.state.prevRight = right;
        this.renderSourceOptions({left,right});
        $('jeType').value = config.type;
        $('jeName').value = config.view;
        $('jeEnabled').checked = draft.enabled;
        this.budgetDisabled = new Set(draft.budgetDisabled);
        this.renderBudgetChoices();
        this.setDirty(state.dirty);
        this.refreshColumns();
    },

    updateAll() {
        const preset = this.state.autoPreset;
        if(preset && !this.hasMissingSource() && this.state.rels.some(rel => rel.l && rel.r)
            && this._presetKeys !== this.presetKeySignature()) this.setPresetColumns(preset);
        this.updateStatus();
        this.updatePreview();
        this.updateSaveState();
    },

    /* ── Table changes ── */
    handleTableChange(side) {
        const sel = side === 'l' ? $('jeLeftTable') : $('jeRightTable');
        const next = sel.value;
        const prev = side === 'l' ? this.state.prevLeft : this.state.prevRight;
        if(next === prev) return;
        const source = this.getSource(next);
        if(!source.error) {
            const cols = new Set(source.headers);
            const selected = this.state[`${side}Sel`];
            const removedCols = selected.filter(c => !cols.has(c));
            const removedRels = this.state.rels.filter(r => r[side] && !cols.has(r[side]));
            if(removedCols.length || removedRels.length) {
                const impact = [];
                if(removedCols.length) impact.push(`移除 ${removedCols.length} 个输出列：${removedCols.join('、')}`);
                if(removedRels.length) impact.push(`清除以下条件的${side === 'l' ? '左' : '右'}侧字段：${removedRels.map(r => `${r.l || '?'}=${r.r || '?'}`).join('、')}`);
                if(!confirm(`${impact.join('\n')}\n\n确定切换到“${next}”吗？`)) { sel.value = prev; return; }
                this.state[`${side}Sel`] = selected.filter(c => cols.has(c));
                for(const rel of removedRels) rel[side] = '';
                this.syncOrderFromSelections();
            }
        }
        if(this.state.autoPreset === 'enrich') this.state.autoPreset = '';
        this.keyUndo = null;
        $('jeKeySearch'+side.toUpperCase()).value = '';
        $('jeSameNames').hidden = true;
        delete this.state.sourceRefs[side === 'l' ? 'left' : 'right'];
        if(side === 'l') this.state.prevLeft = next; else this.state.prevRight = next;
        const name = $('jeName');
        if(this.state.contextual && $('jeLeftTable').value && $('jeRightTable').value &&
            (!name.value.trim() || name.value === this.state.suggestedName)) {
            const {left,right} = this.getCurrentConfig();
            this.state.suggestedName = this.makeUniqueName(`${left} · ${right}`);
            name.value = this.state.suggestedName;
        }
        this.refreshColumns();
        this.markDirty();
    },

    /* ── Dirty tracking ── */
    setDirty(flag) {
        this.state.dirty = flag;
        const badge=$('joinDraft')?.querySelector?.('.draft-badge');
        if(badge) badge.hidden=!!this.draft?.original && !flag;
        $('jeDirty').hidden = !flag;
    },
    markDirty() {
        this.setDirty(true);
        if(this._saveRequest || this._saveError) {
            this._saveRequest = this._saveError = null;
            this.updateSaveState();
        }
    },

    /* ── Column refresh ── */
    refreshColumns() {
        const lName = $('jeLeftTable').value;
        const rName = $('jeRightTable').value;
        const left = this.getSource(lName), right = this.getSource(rName);
        this.sourceErrors = {l:left.error, r:right.error};
        $('jeLeftTable').setAttribute('aria-invalid',String(!!left.error));
        $('jeRightTable').setAttribute('aria-invalid',String(!!right.error));

        $('jeLSourceName').textContent = Store.isManagedStep(left.source) ? '已关联结果' : lName;
        $('jeRSourceName').textContent = rName;
        this.renderColList('jeLList', left.headers, this.state.lSel, 'l');
        this.renderColList('jeRList', right.headers, this.state.rSel, 'r');
        this.renderSelectedOrder();
        this.renderRels();
        this.updateDependencyInfo();
        this.renderUpstreamRepair();
        this.loadSuggestions(lName,rName);
        this.updateAll();
    },

    /* ── Name conflict ── */
    isNameConflict(name, excludeIdx=-1) {
        const rawNames = TableRegistry.getAvailableRawTables().map(t => t.name);
        const viewNames = Store.getViews().filter((_,i)=>i!==excludeIdx).map(v => v.view);
        return rawNames.includes(name) || viewNames.includes(name) || !!this.state.steps?.some(step=>step.view===name);
    },
    makeUniqueName(base, excludeIdx=-1) {
        let name = base || 'View';
        let i = 1;
        while(this.isNameConflict(name, excludeIdx)) {
            name = `${base || 'View'}_${i++}`;
        }
        return name;
    },

    // The header draft holds only source identities and column names, never row data.
    expandDraft(target) {
        $('joinModal').classList.remove('from-headers');
        $(target).focus();
    },
    leavePage() {
        if(!this.hasDraft()) return;
        const entries = [...this.parked].map(([project,{schema,snapshot}])=>({project,schema,snapshot}));
        const d = this.draft;
        if(d && (d.linked || d.fields.length)) {
            entries.push({project:d.project,schema:d.schema,snapshot:d.pending || this.draftSnapshot()});
        }
        dispatch('join:leavePage',entries);
    },
    resumeSession(reload) {
        const entries = dispatch('join:takeSession',{reload});
        if(!entries) {
            if(reload) Toast.show('无法恢复关联草稿，请检查浏览器存储权限和剩余空间。已保存的视图不受影响。',true);
            return;
        }
        const validView = v => v && ['view','left','right','type','on','select'].every(k=>typeof v[k]==='string')
            && ['leftRef','rightRef'].every(k=>!v[k] || (['table','view'].includes(v[k].kind)
                && (v[k].cardIds===undefined || Array.isArray(v[k].cardIds))));
        for(const item of entries) {
            if(!item || typeof item.project!=='string' || typeof item.schema!=='string') continue;
            const {project,schema,snapshot} = item;
            if(!snapshot) continue;
            if(snapshot.config) {
                if(!validView(snapshot.config) || !Array.isArray(snapshot.steps) ||
                    !snapshot.steps.every(v=>validView(v) && Store.isManagedStep(v))) continue;
            } else if(typeof snapshot.left!=='string' || !Array.isArray(snapshot.fields) ||
                !snapshot.fields.every(f=>f?.side==='l' && typeof f.col==='string' && typeof f.alias==='string')) continue;
            this.parked.set(project,{schema,snapshot,undo:[],redo:[]});
        }
    },
    hasDraft() {
        return !!(this.parked?.size || this.draft?.linked && (!this.draft.original || this.state.dirty) || this.draft?.fields.length);
    },
    confirmExport() {
        return !this.hasDraft() || confirm('导出只使用已保存的关联视图，不包含未完成的关联草稿。确定继续导出？取消后可先点击“完成”。');
    },
    draftSnapshot() {
        const d = this.draft;
        if(!d.linked) return {left:d.left,fields:d.fields.map(f=>({...f}))};
        return {config:this.getCurrentConfig(),steps:this.state.steps || [],enabled:$('jeEnabled').checked,
            original:d.original,suggestedName:this.state.suggestedName,dirty:this.state.dirty};
    },
    rememberDraft(snapshot=this.draftSnapshot()) {
        const {undo,redo} = this.draft;
        undo.push(snapshot);
        if(undo.length > 60) undo.shift();
        redo.length = 0;
    },
    travelDraft(forward) {
        const d = this.draft;
        if(!d || this._committing || this._saveRequest || !$('joinModal').classList.contains('hidden')) return false;
        const source = forward ? d.redo : d.undo;
        if(source.length) {
            (forward ? d.undo : d.redo).push(this.draftSnapshot());
            this.restoreDraft(source.pop());
            Toast.show(forward?'已重做关联草稿修改':'已撤销关联草稿修改');
        }
        return true;
    },
    restoreDraft(snapshot) {
        const d = this.draft;
        if(d.linked) this.close(true);
        d.linked = d.inline = false;
        d.pending = null;
        if(snapshot.config) {
            const {original,steps,config,enabled,dirty} = snapshot;
            d.original = original;
            const index = original ? Store.getViews().findIndex(v=>original.id ? v.id === original.id : v.view === original.name) : -1;
            this.open(index,'',false,TableRegistry.getJoinSources(steps),{inline:true,focusKeys:true,definition:config,steps});
            $('jeEnabled').checked = enabled;
            this.state.suggestedName = snapshot.suggestedName;
            this.setDirty(dirty);
            this.showDraft();
        } else {
            d.left = snapshot.left;
            d.right = null;
            d.fields = snapshot.fields.map(f=>({...f}));
            $('draftDone').hidden = $('draftSettings').hidden = true;
            $('draftTitle').textContent = '新建 JOIN 视图';
            $('cancelJoinDraft').textContent = '取消新建';
            if(d.left) $('draftSource').value = d.left;
            this.togglePicker(false);
            this.renderDraftHeaders();
        }
    },
    syncDraft() {
        const start = $('startJoinDraft');
        if(!start || !this.parked || this._committing) return;
        const project = Store.getActiveProject()?.id;
        const available = !!Store.getDocument() && TableRegistry.getAvailableTables().length > 1;
        const d = this.draft;
        const parked = this.parked.get(project);
        const schema = (d || parked) && available ? this.draftSchema(TableRegistry.getJoinSources()) : '';
        if(d && (d.project !== project || d.schema !== schema)) {
            if(d.linked || d.fields.length) {
                this.parked.set(d.project,{snapshot:d.pending || this.draftSnapshot(),schema:d.schema,undo:d.undo,redo:d.redo});
            }
            if(d.linked || (this.state.fromHeaders && !$('joinModal').classList.contains('hidden'))) this.close(true);
            this.endDraft(false);
        }
        for(const id of this.parked.keys()) {
            if(Store.getProject(id)?.id !== id) this.parked.delete(id);
        }
        if(!this.draft && parked && parked.schema === schema && available) {
            this.startDraft();
            if(this.draft) {
                this.parked.delete(project);
                Object.assign(this.draft,{undo:parked.undo,redo:parked.redo});
                this.restoreDraft(parked.snapshot);
                Toast.show('已恢复本工程的关联草稿');
            }
        }
        $('draftRecovery').hidden = !this.parked.has(project);
        start.hidden = !available || !!this.draft || !$('draftRecovery').hidden;
    },
    draftSchema(sources) {
        return JSON.stringify(sources.map(({value,ref,headers,error}) => [value,ref,headers,error]));
    },
    startDraft(sources = TableRegistry.getJoinSources()) {
        $('joinDraft').querySelector('.draft-badge').hidden=false;
        const available = sources.filter(item => !item.error && item.headers.length && !Store.isManagedStep(item.source));
        if(available.length < 2) return Toast.show('需要两张可用的表或视图，请先检查来源。',true);
        this.draft = {
            project:Store.getActiveProject().id, undo:[], redo:[], schema:this.draftSchema(sources), fields:[],
            sources:new Map()
        };
        $('draftTitle').textContent = '新建 JOIN 视图';
        $('cancelJoinDraft').textContent = '取消新建';
        $('draftDone').hidden = $('draftSettings').hidden = true;
        const select = $('draftSource');
        select.replaceChildren();
        for(const item of available) {
            const label = item.ref.kind === 'view' ? '视图 · '+item.name : item.name;
            select.add(new Option(label,item.value));
            const view = item.ref.kind === 'view';
            this.draft.sources.set(item.value,{view,name:item.name,headers:item.headers,tableName:view ? 'JOIN:'+item.name : item.name});
        }
        $('draftSearch').value = '';
        $('startJoinDraft').hidden = true;
        $('joinDraft').hidden = false;
        this.renderDraftHeaders();
        this.togglePicker(false);
    },
    endDraft(restore=true) {
        this.draft = null;
        this.syncHeaders();
        $('joinDraft').hidden = true;
        $('draftSearch').value = '';
        $('draftHeaders').replaceChildren($('draftAdd').parentElement);
        $('draftFields').replaceChildren();
        $('draftRows').replaceChildren();
        $('draftPath').open = false;
        $('draftSteps').replaceChildren();
        $('draftChecks').replaceChildren();
        $('draftChecks').hidden = true;
        $('draftSource').replaceChildren();
        $('startJoinDraft').hidden = false;
        if(restore) $('startJoinDraft').focus();
    },
    togglePicker(open) {
        $('draftPicker').hidden = !open;
        $('draftAdd').setAttribute('aria-expanded',String(open));
        if(open) this.renderDraftFields();
        $(open ? 'draftSource' : 'draftAdd').focus();
    },
    editColumns(name) {
        if(this.draft || this.parked.has(Store.getActiveProject()?.id)) return Toast.show('请先完成或取消当前关联草稿。');
        const index = Store.getViews().findIndex(view => view.view === name);
        if(index < 0) return;
        const sources = TableRegistry.getJoinSources();
        this.startDraft(sources);
        if(!this.draft) return;
        this.draft.original = {name,id:Store.getViews()[index].id};
        this.open(index,'',false,sources,{inline:true,focusKeys:true});
        this.showDraft(true);
    },
    showDraft(openPicker=false) {
        const draft = this.draft;
        draft.linked = draft.inline = true;
        if(draft.original) {
            for(const [key,item] of draft.sources) if(item.view && item.name===draft.original.name) {
                draft.sources.delete(key);
                [...$('draftSource').options].find(o=>o.value===key)?.remove();
            }
        }
        draft.left = $('jeLeftTable').value;
        draft.right = $('jeRightTable').value;
        this.bindDraftFields();
        $('joinModal').classList.add('hidden');
        ModalController.deactivate($('joinModal'));
        document.body.classList.remove('modal-open');
        $('draftTitle').textContent = $('jeName').value;
        $('jeAccept').textContent = '返回表格';
        $('cancelJoinDraft').textContent = '取消编辑';
        $('draftDone').hidden = $('draftSettings').hidden = false;
        const select = $('draftSource');
        select.value = draft.right;
        $('draftSearch').value = '';
        this.togglePicker(openPicker);
        this.renderDraftHeaders();
        this.updateSaveState();
        if(draft.returnCheck) {
            const button = [...$('draftChecks').children].find(b=>b.dataset.diagnostic===draft.returnCheck);
            (button || $('draftSettings')).focus();
            delete draft.returnCheck;
        }
    },
    showSettings(initialFocus=null) {
        this.draft.inline = false;
        const modal = $('joinModal');
        modal.classList.remove('hidden','from-headers');
        document.body.classList.add('modal-open');
        ModalController.activate(modal,initialFocus || $('jeRelContainer').querySelector('.je-rel-l'));
        this.updateAll();
    },
    pickHeader(tableName,isView,col) {
        if(!this.draft) return false;
        const item = [...this.draft.sources].find(([,s]) => s.tableName === tableName && s.view === !!isView);
        if(item) this.pickColumn(item[0],col);
        else Toast.show('这个来源暂不可用，请重新选择。',true);
        return true;
    },
    extendDraft(value,col) {
        const previous = this.draftSnapshot();
        const {config,steps,enabled} = previous;
        if(this.getSource(value).source === Store.getViews()[this.state.editIdx]) return Toast.show('不能把当前视图关联到自身。',true);
        if(this.validate().errors.length) return Toast.show('请先修复当前关联条件和输出列。',true);
        // Keep unused keys available to subsequent joins without adding them to the final projection.
        const carry = this.state.order.map(({side,col})=>({side,col}));
        for(const [side,key] of [['l',this.draft.left],['r',this.draft.right]]) {
            const selected = new Set(carry.filter(f=>f.side===side).map(f=>f.col));
            for(const col of this.getSource(key).headers) {
                if(!selected.has(col) && canRepresentOutput({side,col})) carry.push({side,col});
            }
        }
        const id = Store.generateDocId();
        const name = this.makeUniqueName('关联步骤 · '+config.view+' · '+config.right);
        const step = {...config,id,view:name,joinStep:true,select:carry.map(formatOutput).join(',')};
        const next = steps.concat(step);
        const sources = TableRegistry.getJoinSources(next);
        const entry = sources.find(item=>item.source===step);
        if(entry.error || entry.headers.length !== carry.length) return Toast.show(entry.error || '请检查关联字段。',true);
        const order = this.state.order.map((f,i)=>({...f,side:'l',col:entry.headers[i]}));
        this.draft.pending = previous;
        this.draft.inline = false;
        const title = this.state.editIdx < 0 && config.view === this.state.suggestedName
            ? this.makeUniqueName(config.view+' · '+this.getSource(value).name) : config.view;
        this.open(this.state.editIdx,entry.value,false,sources,{steps:next,picked:{right:value,col,order,name:title,enabled,auto:title!==config.view}});
    },
    sourceOrigins(describeStep) {
        const items = [...this.sources.values()];
        const raw = items.filter(i=>i.ref.kind==='table').map(i=>i.source);
        const views = items.filter(i=>i.ref.kind==='view').map(i=>i.source);
        const memo = new Map(), path = [];
        const origins = item => {
            if(!item) return new Map();
            if(memo.has(item)) return memo.get(item);
            const fields = new Map();
            memo.set(item,fields);
            if(!Store.isManagedStep(item.source)) {
                for(const col of item.headers) fields.set(col,{value:item.value,field:col});
                path.push(item.name);
            } else {
                const step = item.source;
                const parents = ['left','right'].map(side=>{
                    const {table,view} = Joiner.findSource(raw,views,step[side],step[side+'Ref']);
                    return origins(items.find(i=>i.source && i.source===(table || view)));
                });
                describeStep?.(step,parents);
                Joiner.buildSelectTokens(step.select).forEach((token,i)=>{
                    const origin = parents[['right','r'].includes(token.side) ? 1 : 0].get(token.col);
                    if(origin) fields.set(item.headers[i],origin);
                });
            }
            return fields;
        };
        return {origins,path};
    },
    stepControls(item,step,parents,index) {
        const box=document.createElement('div'), body=document.createElement('div');
        box.className='step-actions';
        const action=(text,run,container=box)=>{
            const button=document.createElement('button');
            button.type='button';
            button.className='sm ghost';
            button.textContent=text;
            button.onclick=run;
            container.append(button);
            return button;
        };
        const terminal=!Store.isManagedStep(step);
        const label='第 '+(index+1)+' 步';
        const open=()=>{
            this.stepRequest?.abort();
            body.replaceChildren();
            body.hidden=false;
        };
        action('编辑'+label,()=>{
            if(terminal) return $('draftSettings').click();
            open();
            const type=$('jeType').cloneNode(true);
            type.removeAttribute('id');
            type.removeAttribute('aria-describedby');
            type.setAttribute('aria-label','步骤关联类型');
            type.value=step.type;
            // Intermediate steps carry both sides for later matching.
            for(const option of type.options) if(['anti','semi'].includes(option.value)) {
                option.disabled=true;
                option.textContent+='（后续步骤需要右表字段）';
            }
            const pairs=document.createElement('div');
            body.append(type,pairs);
            const append=(l='',r='')=>{
                const row=document.createElement('div');
                row.className='step-actions';
                parents.forEach((map,i)=>{
                    const select=document.createElement('select');
                    select.setAttribute('aria-label',i?'右侧匹配字段':'左侧匹配字段');
                    select.add(new Option('选择字段',''));
                    for(const [col,origin] of map) select.add(new Option(this.getSource(origin.value).name+'.'+origin.field,col));
                    select.value=i?r:l;
                    row.append(select);
                });
                action('移除',()=>row.remove(),row);
                pairs.append(row);
            };
            for(const pair of step.on.split(',')) append(...pair.split('=').map(s=>s.trim()));
            action('＋ 组合条件',()=>append(),body);
            action('应用到草稿',()=>{
                const keys=[...pairs.children].map(row=>[...row.querySelectorAll('select')].map(el=>el.value));
                if(!keys.length || keys.flat().some(v=>!v)) return Toast.show('请补全左右匹配字段。',true);
                const on=keys.map(key=>key.join('=')).join(',');
                this.changeStep(index,{...step,on,type:type.value});
            },body);
            action('取消',()=>body.replaceChildren(),body);
            type.focus();
        });
        action('检查匹配',async()=>{
            open();
            body.textContent='正在核对…';
            const {signal}=this.stepRequest=new AbortController();
            try {
                const inspection=await TableRegistry.inspectJoin(step,signal,this.state.steps);
                if(signal.aborted || !body.isConnected) return;
                const stats=Joiner.summarizeInspection(inspection,step.type);
                body.textContent='左表覆盖 '+stats.leftMatched+'/'+stats.leftRows+' · 匹配 '+stats.matched+' 对';
                const sample=document.createElement('div');
                for(const [key,label] of [['leftOnly','左表未匹配'],['rightOnly','右表未匹配'],['duplicate','重复匹配']]) {
                    const count=key==='duplicate'?stats.leftMultiple:stats[key];
                    if(!count) continue;
                    action(label+' '+count,()=>{
                        const data=Joiner.diagnosticSample(inspection,key,step);
                        sample.replaceChildren(TableBuilder.buildJoinSample({...data,label}));
                    },body);
                }
                body.append(sample);
            } catch(error) {if(!signal.aborted) body.textContent=error.message;}
        });
        action('删除'+label,()=>{
            const repairs=new Map();
            const request=(key,description,choices)=>{
                open();
                const caption=document.createElement('label'), select=document.createElement('select');
                caption.textContent=description;
                select.add(new Option('选择替代字段',''));
                for(const field of choices) select.add(new Option(field,field));
                caption.append(select);
                body.append(caption);
                const apply=action('确认替代字段',()=>{
                    repairs.set(key,select.value);
                    this.changeStep(index,null,{repairs,request});
                },body);
                apply.disabled=true;
                select.onchange=()=>apply.disabled=!select.value;
                action('取消',()=>{body.replaceChildren();$('draftRelations').focus();},body);
                select.focus();
            };
            this.changeStep(index,null,{repairs,request});
        });
        item.append(box,body);
    },
    changeStep(index,replacement,repair) {
        if(this._committing || this._saveRequest) return;
        const before=this.draftSnapshot();
        const chain=Store.withJoinSteps([before.config],Store.getViews().concat(before.steps));
        const current=chain[index], last=chain.length-1;
        if(!current || last<1) return;
        const tokens=step=>Joiner.buildSelectTokens(step.select).map(t=>({...t,side:['r','right'].includes(t.side)?'r':'l'}));
        const headers=step=>[...this.sources.values()].find(s=>s.source===step)?.headers || [];
        const steps=[];
        let config;
        // Copy the affected path. Saved views can still share the old steps.
        if(!replacement && index===last) {
            const previous=chain[last-1], columns=headers(previous), fields=tokens(previous);
            const kept=tokens(current).filter(t=>t.side==='l').map(t=>{
                const source=fields[columns.indexOf(t.col)];
                return source && {...source,alias:t.alias || source.alias};
            }).filter(Boolean);
            if(!kept.length) return Toast.show('请先从前面的表中至少选择一个输出字段。',true);
            const {left,right,leftRef,rightRef,type,on}=previous;
            config={...current,left,right,leftRef,rightRef,type,on,select:kept.map(formatOutput).join(',')};
            steps.push(...before.steps.filter(step=>chain.slice(0,last-1).includes(step)));
        } else {
            steps.push(...before.steps.filter(step=>chain.slice(0,index).includes(step)));
            let remap, parent;
            for(let i=index;i<=last;i++) {
                const old=chain[i];
                if(i===index && !replacement) {
                    const fields=tokens(old);
                    remap=new Map(headers(old).map((name,k)=>[name,fields[k]?.side==='l'?fields[k].col:null]));
                    parent={left:old.left,leftRef:old.leftRef};
                    continue;
                }
                const next={...(i===index?replacement:old),...parent};
                const fields=tokens(old), kept=[];
                fields.forEach((field,k)=>{
                    const col=field.side==='l' && remap ? remap.get(field.col) : field.col;
                    if(col) kept.push({k,field:{...field,col}});
                });
                if(!kept.length) return Toast.show('删除后没有输出字段，请先选择其他表的字段。',true);
                next.select=kept.map(entry=>formatOutput(entry.field)).join(',');
                if(remap) {
                    const pairs=[];
                    for(const pair of old.on.split(',')) {
                        const [l,r]=pair.split('=').map(v=>v.trim());
                        let col=remap.get(l);
                        if(!col) {
                            const choices=[...new Set([...remap.values()].filter(Boolean))];
                            const key=JSON.stringify([i,l,r]);
                            col=repair.repairs.get(key);
                            if(!choices.includes(col)) {
                                const description='第 '+(i+1)+' 步将失去 '+l+'，请为 '+old.right+'.'+r+' 选择新的左表字段';
                                return repair.request(key,description,choices);
                            }
                        }
                        pairs.push(col+'='+r);
                    }
                    next.on=pairs.join(',');
                }
                if(i===last) {config=next;break;}
                next.id=Store.generateDocId();
                next.view=this.makeUniqueName('关联步骤 · '+before.config.view+' · '+(i+1)+' · '+next.id.slice(-6));
                steps.push(next);
                const source=TableRegistry.getJoinSources(steps).find(item=>item.source===next);
                if(!source || source.error || source.headers.length!==kept.length) return Toast.show(source?.error || '请核对步骤字段。',true);
                const columns=headers(old);
                remap=new Map(kept.map(({k},j)=>[columns[k],source.headers[j]]));
                parent={left:next.view,leftRef:{kind:'view',id:next.id}};
            }
        }
        if(!replacement && !confirm('删除第 '+(index+1)+' 步与来源“'+current.right+'”？将移除相关输出列并重新计算后续结果。可在草稿中撤销。')) return;
        this.rememberDraft(before);
        this.restoreDraft({...before,config,steps,dirty:true});
        $('draftPath').open=true;
        $('draftRelations').focus();
    },
    bindDraftFields() {
        const d = this.draft;
        this.stepRequest?.abort();
        const steps = $('draftSteps');
        steps.replaceChildren();
        const describeStep = (step,parents) => {
            const conditions = step.on.split(',').filter(Boolean).map(pair=>
                pair.split('=').map((key,i)=>{
                    const origin = parents[i]?.get(key.trim());
                    return origin ? this.getSource(origin.value).name+'.'+origin.field : key.trim();
                }).join(' = ')
            );
            const item = document.createElement('li');
            item.textContent = (step.type || 'inner').toUpperCase()+' · '+conditions.join(' 且 ');
            this.stepControls(item,step,parents,steps.children.length);
            steps.append(item);
        };
        const {origins,path} = this.sourceOrigins(describeStep);
        d.bindings = new Map();
        d.origins = {l:origins(this.getSource(d.left)),r:origins(this.getSource(d.right))};
        for(const [side,map] of Object.entries(d.origins)) {
            for(const [col,{value,field}] of map) d.bindings.set(JSON.stringify([value,field]),{side,col});
        }
        $('draftRelations').textContent = path.join(' → ');
        $('draftPath').hidden = path.length < 3;
        if(path.length >= 3) describeStep(this.getCurrentConfig(),[d.origins.l,d.origins.r]);
    },
    draftOrigin({side,col}) {
        const d = this.draft;
        return d.linked && d.origins[side].get(col) || {value:side==='l' ? d.left : d.right,field:col};
    },
    pickColumn(value,col) {
        const draft = this.draft;
        if(this._saveRequest || this._committing) return;
        if(draft.linked) {
            const match = draft.bindings.get(JSON.stringify([value,col]));
            if(!match) return this.extendDraft(value,col);
            const {side} = match;
            col = match.col;
            this.rememberDraft();
            const index = this.state.order.findIndex(field => field.side === side && field.col === col);
            if(index >= 0) this.removeOrder(index);
            else {
                this.selectColumns(side,[col],true);
                this.renderSide(side);
            }
        } else if(draft.fields.length && value !== draft.left) {
            const sources = TableRegistry.getJoinSources();
            if(draft.project !== Store.getActiveProject()?.id || draft.schema !== this.draftSchema(sources)) return this.syncDraft();
            draft.pending = this.draftSnapshot();
            this.open(-1,draft.left,false,sources,{picked:{right:value,col}});
            return;
        } else {
            this.rememberDraft();
            draft.left = value;
            const index = draft.fields.findIndex(field => field.col === col);
            if(index < 0) draft.fields.push({side:'l',col,alias:''});
            else draft.fields.splice(index,1);
        }
        this.renderDraftHeaders();
        $('draftAdd').scrollIntoView({block:'nearest',inline:'nearest'});
    },
    draftOrder() {
        return this.draft.linked ? this.state.order : this.draft.fields;
    },
    renderDraftHeaders() {
        const {sources,linked} = this.draft;
        const fields = this.draftOrder();
        $('draftUndo').disabled = !this.draft.undo.length;
        $('draftUndo').title=this.draft.undo.length?'撤销关联草稿修改（Ctrl / ⌘ + Z）':'没有可撤销的关联草稿修改';
        $('draftRedo').title=this.draft.redo.length?'重做关联草稿修改':'没有可重做的关联草稿修改';
        $('draftRedo').disabled = !this.draft.redo.length;
        const row = $('draftHeaders');
        const focus = i => (row.querySelector('[data-index="'+i+'"]') || $('draftAdd')).focus();
        if(!linked) $('draftPath').hidden = true;
        TableBuilder.renderJoinHeaders(row,fields.map(field => ({
            ...field,source:sources.get(this.draftOrigin(field).value)?.name
        })),{
            remove:index => {
                if(this._saveRequest || this._committing) return;
                this.rememberDraft();
                if(linked) this.removeOrder(index);
                else fields.splice(index,1);
                this.renderDraftHeaders();
                focus(index);
            },
            rename:(index,alias) => {
                const field = fields[index];
                if(aliasIssue(alias) || !canRepresentOutput({...field,alias})) {
                    Toast.show(aliasIssue(alias) || '该列名无法保存，请更换名称。',true);
                    return;
                }
                this.rememberDraft();
                field.alias = alias;
                if(linked) {
                    this.renderSelectedOrder();
                    this.markDirty();
                    this.updateAll();
                }
                this.renderDraftHeaders();
            },
            move:(from,to) => {
                if(to < 0 || to >= fields.length || from === to) return;
                this.rememberDraft();
                if(linked) this.moveOrderTo(from,to > from ? to+1 : to);
                else fields.splice(to,0,fields.splice(from,1)[0]);
                this.renderDraftHeaders();
                focus(to);
            }
        });
        const selected = this.selectedDraftFields();
        for(const button of $('draftFields').querySelectorAll('button[aria-pressed]')) {
            button.setAttribute('aria-pressed',String(selected.has(button.textContent)));
        }
        this.updateFieldCount();
        this.highlightHeaders();
        $('previewArea').dispatchEvent(new CustomEvent('ota:fieldsChanged'));
        this.renderDraftRows();
    },
    syncHeaders() {
        if(!this.draft) {
            for(const header of $('previewArea').querySelectorAll('[data-pick]')) {
                header.title = header.dataset.filterTitle;
                header.setAttribute('aria-haspopup','dialog');
                header.removeAttribute('aria-pressed');
                delete header.dataset.filterTitle;
                delete header.dataset.pick;
            }
            $('previewArea').dispatchEvent(new CustomEvent('ota:fieldsChanged'));
            return;
        }
        this.highlightHeaders();
        if(this.draft.inline && this._statsRequest?.revision !== Store.revision) this.updateAll();
        else this.renderDraftRows();
    },
    highlightHeaders() {
        const {sources,linked} = this.draft;
        const selected = new Map();
        for(const field of this.draftOrder()) {
            const origin = this.draftOrigin(field);
            const name = sources.get(origin.value)?.tableName;
            if(!selected.has(name)) selected.set(name,new Set());
            selected.get(name).add(origin.field);
        }
        for(const table of $('previewArea').querySelectorAll('table[data-table-name]')) {
            const name = table.dataset.tableName;
            for(const header of table.querySelectorAll('[data-filter-column]')) {
                header.dataset.filterTitle ??= header.title;
                const active = selected.get(name)?.has(header.dataset.filterColumn);
                const off = linked && name === 'JOIN:'+this.draft.original?.name;
                header.dataset.pick = off ? 'off' : active ? 'selected' : 'add';
                header.title = off ? '不能把当前视图关联到自身' : active ? '从草稿移除字段' : '添加到关联草稿';
                header.removeAttribute('aria-haspopup');
                header.setAttribute('aria-pressed',String(!!active));
            }
        }
    },
    renderDraftRows() {
        const {linked,left,sources} = this.draft;
        const fields = this.draftOrder();
        let rows = [], hint;
        if(linked) {
            const request = this._statsRequest;
            if(request?.projected && !request.outputIssue && fields.length) {
                rows = request.projected.rows.map(row => row.cells);
            }
            const problem = $('jeSave').disabled ? $('jeWarn').textContent : '';
            hint = problem || (request?.expansion || '')+$('jeTypeHint').textContent+' · '+this.buildOnString(this.state.rels)+' · 样例 '+rows.length+' 行 / 共 '+request?.outRows+' 行';
        } else {
            const table = fields.length && this.previewByName(sources.get(left).tableName);
            if(table) {
                const cols = fields.map(f => table.headers.indexOf(f.col));
                if(!cols.includes(-1)) rows = table.rows.slice(0,5).map(row => cols.map(i=>row.d[i]));
            }
            hint = fields.length ? (rows.length ? '当前预览样例 · ' : '')+'点另一张表的表头设置关联。' : '直接点下方表头，或用「＋ 选择字段」添加列。';
        }
        const checks = $('draftChecks');
        const diagnostics = linked && this._statsRequest?.checks;
        if(this.draft.lastChecks !== diagnostics) {
            this.draft.lastChecks = diagnostics;
            checks.replaceChildren();
            for(const [kind,label,count] of diagnostics || []) {
                const action = document.createElement('button');
                action.type = 'button';
                action.className = 'join-inspect';
                action.dataset.diagnostic = kind;
                action.textContent = label+' '+count.toLocaleString('zh-CN')+' ›';
                action.title = '查看'+label+'样例';
                checks.append(action);
            }
            checks.hidden = !checks.childElementCount;
        }
        $('draftHint').textContent = hint;
        $('draftHelp').hidden = !fields.length;
        TableBuilder.renderJoinRows($('draftRows'),rows);
    },
    selectedDraftFields() {
        const value = $('draftSource').value;
        return new Set(this.draftOrder().map(f=>this.draftOrigin(f)).filter(o=>o.value===value).map(o=>o.field));
    },
    updateFieldCount() {
        const box = $('draftFields');
        const source = this.draft.sources.get($('draftSource').value);
        if(source) $('draftFieldCount').textContent = (box.dataset.count || 0)+' / '+source.headers.length+' 个字段 · 已选 '+this.draftOrder().length+' 列';
    },
    renderDraftFields(limit=100) {
        const {sources} = this.draft;
        const chosen = this.selectedDraftFields();
        const value = $('draftSource').value;
        const query = $('draftSearch').value.trim().toLowerCase();
        const box = $('draftFields');
        box.replaceChildren();
        const matches = sources.get(value).headers.filter(col=>col.toLowerCase().includes(query));
        box.dataset.count = matches.length;
        for(const col of matches.slice(0,limit)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'sm';
            button.textContent = col;
            const selected = chosen.has(col);
            button.setAttribute('aria-pressed',String(selected));
            button.onclick = () => this.pickColumn(value,col);
            box.append(button);
        }
        if(matches.length > limit) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'sm';
            more.textContent = '再显示 '+Math.min(100,matches.length-limit)+' 个字段';
            more.onclick = () => { this.renderDraftFields(limit+100); box.children[limit].focus(); };
            box.append(more);
        }
        this.updateFieldCount();
        if(!box.children.length) box.textContent = '没有匹配的字段';
    },

    /* ── Open / Close / Save ── */
    openFrom(source, fromView) {
        const sources = TableRegistry.getJoinSources();
        const selected = sources.find(item=>item.name===source && item.ref.kind===(fromView ? 'view' : 'table'));
        if(sources.length > 1 && selected) this.open(-1,selected.value,fromView,sources);
    },
    editResult(name) {
        const index = Store.getViews().findIndex(view => view.view === name);
        if(index >= 0) this.open(index, '', false, TableRegistry.getJoinSources(), {focusKeys:true});
    },
    open(editIdx = -1, source = '', fromView = false, sources = TableRegistry.getJoinSources(), options = {}) {
        if(this.draft?.inline && !options.inline) return Toast.show('请先完成或取消当前关联草稿。');
        const {picked,definition} = options;
        this.state.steps = options.steps || [];
        $('jeAccept').textContent = '确认关联';
        $('jeAccept').title = '返回表格继续选列，点击完成后保存';
        $('jeSave').classList.toggle('primary',!picked && !options.inline);
        $('jeAccept').hidden = !picked && !options.inline;
        const focusKeys = !!picked || options.focusKeys;
        $('joinModal').classList.toggle('from-headers',!!picked);
        $('jeQuestion').textContent = '';
        $('jePicked').replaceChildren();
        this.state.fromHeaders = !!picked || !!options.inline;
        this.state.editingResult = !!options.focusKeys;
        const p = $('joinModal'); p.classList.remove('hidden');
        this.state.contextual = !!source;
        this.state.continuedSource = fromView ? source : '';
        this.state.suggestedName = '';
        this.resetInspection();
        this.keyUndo = null;
        this.budgetDisabled = new Set();
        this.cancelBudgetCheck();
        $('jeSameNames').hidden = true;
        $('jeDiagnosticKind').value = '';
        $('jeConfirmImpact').checked = false;
        $('jeReturningToDraft').hidden = !this.repairDraft;
        this._saveRequest = this._saveError = null;
        this.state.autoPreset = source && !picked ? 'quick' : '';
        this._presetKeys = null;
        for(const el of p.querySelectorAll('details')) el.open = el.classList.contains('join-key-suggestions');
        for(const el of p.querySelectorAll('.join-body,.join-result,.join-setup')) el.scrollTop = 0;
        $('jeLSearch').value = '';
        $('jeRSearch').value = '';
        $('jeSourceSearch').value = '';
        $('jeKeySearchL').value = $('jeKeySearchR').value = '';
        document.body.classList.add('modal-open');
        this.state.editIdx = editIdx;
        this.renderBudgetChoices();
        this.columnMeta.clear();
        this.state.sourceRefs = {};
        this.state.selectedOrderIdx = -1;
        const v = definition || (!picked && editIdx > -1 ? Store.getViews()[editIdx] : { view:'', left:'', right:'', type:'inner', on:'', select:'' });

        $('jeTitle').textContent = editIdx > -1 ? '编辑 JOIN 视图' : picked ? '设置关联条件' : source ? '关联其他表' : '新建 JOIN 视图';
        $('jeQuickHint').hidden = !source || !!picked;
        $('jeName').value = v.view;
        $('jeType').value = source ? 'left' : v.type;
        $('jeEnabled').checked = editIdx < 0 || Store.getEnabledViews().includes(v.view);

        this.sources = new Map(sources.map(item=>[item.value,item]));
        const available = sources.filter(item=>!item.error && !Store.isManagedStep(item.source));
        this.renderSourceOptions({
            left:!definition && (picked || editIdx < 0) ? source || available[0]?.value || '' : this.savedSource(v.left,v.leftRef,'left'),
            right:!definition && (picked || editIdx < 0) ? (source ? picked?.right || '' : (available[1] || available[0])?.value || '') : this.savedSource(v.right,v.rightRef,'right')
        });

        this.state.rels = v.on ? v.on.split(',').map(s => { const p=s.split('='); return {l:p[0].trim(), r:(p[1] || '').trim()}; }) : [];
        if(this.state.rels.length === 0) this.state.rels.push({l:'', r:''});

        this.state.lSel = []; this.state.rSel = []; this.state.order = [];
        if(picked) {
            this.state.order = (picked.order || this.draft.fields).map(field=>({...field}));
            this.state.lSel = this.state.order.map(field=>field.col);
            this.state.rSel = [picked.col];
            this.syncOrderFromSelections();
            const {left:base,right} = this.getCurrentConfig();
            const left = picked.order ? '已关联结果' : base;
            $('jeQuestion').textContent = `“${left}”和“${right}”按哪些字段匹配？`;
            $('jePicked').textContent = '输出字段';
            for(const {side,col} of this.state.order) {
                const label = document.createElement('span');
                label.textContent = (side === 'l' ? left : right)+'.'+col;
                $('jePicked').append(label);
            }
            $('jeName').value = this.state.suggestedName = this.makeUniqueName(`${left} · ${right}`);
        }
        if(picked?.name) {
            $('jeName').value = picked.name;
            this.state.suggestedName = picked.auto ? picked.name : '';
            $('jeEnabled').checked = picked.enabled;
        }
        if(v.select) {
            const tokens = Joiner.buildSelectTokens(v.select);
            tokens.forEach(t => {
                const side = (t.side === 'right' || t.side === 'r') ? 'r' : 'l';
                if(side === 'l') this.state.lSel.push(t.col);
                else this.state.rSel.push(t.col);
                this.state.order.push({ side, col: t.col, alias: t.alias || '' });
            });
        }

        this.state.lOnlySel = false;
        this.state.rOnlySel = false;
        this.state.showL = true;
        this.state.showR = true;
        if($('jeLOnlySel')) $('jeLOnlySel').checked = false;
        if($('jeROnlySel')) $('jeROnlySel').checked = false;
        if($('jeOrderShowL')) $('jeOrderShowL').checked = true;
        if($('jeOrderShowR')) $('jeOrderShowR').checked = true;

        this.state.prevLeft = $('jeLeftTable').value;
        this.state.prevRight = $('jeRightTable').value;

        this.setDirty(false);
        this.refreshColumns();
        if(!options.inline) ModalController.activate(p, focusKeys ? $('jeRelContainer').querySelector('.je-rel-l') : $(source ? 'jeRightTable' : 'jeName'));
    },

    close(force=false) {
        if(this._committing) return;
        if(!force && this.draft?.pending && this.state.fromHeaders && !this.draft.inline && this.draft.linked) {
            const previous = this.draft.pending;
            this.draft.pending = null;
            this.restoreDraft(previous);
            return;
        }
        if(!force && this.state.dirty) {
            if(!confirm('有未保存修改，确定关闭？')) return;
        }
        if(!force && this.draft) this.draft.pending = null;
        const discardDraft = !force && this.draft?.linked;
        this.resetInspection();
        this.cancelBudgetCheck();
        this._saveRequest = null;
        $('joinModal').classList.add('hidden');
        this._suggestionRequest?.abort();
        this._suggestionRequest = null;
        this.columnMeta.clear();
        this.sources = null;
        if(this.repairDraft) {
            this.restoreRepairDraft();
            return;
        }
        ModalController.deactivate($('joinModal'));
        document.body.classList.remove('modal-open');
        if(discardDraft) this.endDraft();
    },

    async save() {
        if(this._saveRequest || this._committing) return;
        const check = this.validate();
        if(!check.ok) {
            const msg = check.errors.join('\n');
            return alert(`无法保存，请修正以下问题:\n\n${msg}`);
        }

        const base = this.state.editIdx > -1 ? Store.getViews()[this.state.editIdx] : {};
        const config = this.getCurrentConfig();
        const nv = {
            ...config,
            createdAt: base.createdAt || Date.now(),
            updatedAt: Date.now()
        };

        const stats = this._statsRequest;
        const {enabled,issue,active,blocked,dependents} = this.activationState();
        if((enabled || dependents.length) && stats?.revision !== Store.revision) {
            this._saveError = '工程数据已更新，请核对结果规模后再次保存。';
            this.updateAll();
            return;
        }
        if(blocked) return;
        const context = this.planCurrentView(nv);
        const {payload,plan,impact} = context;
        if(!plan) return;
        if(impact.some(item=>Store.getEnabledViews().includes(item.name)) && !$('jeConfirmImpact').checked) return;
        // A disabled source still contributes when one of its downstream views is enabled.
        if(active) {
            const request = {};
            this._saveRequest = request;
            this._saveError = null;
            this.updateSaveState();
            const budget = this.prepareBudgetCheck(context,active,stats.outRows,true);
            try {
                await this.runBudgetCheck(budget);
                if(this._saveRequest !== request) return;
                const current = this.getCurrentConfig();
                if(Store.revision !== stats.revision) {
                    this._saveError = '工程数据已更新，请核对结果规模后再次保存。';
                    this.updateAll();
                    return;
                }
                if(this.budgetCheck !== budget || Object.keys(config).some(key => config[key] !== current[key]) || enabled !== $('jeEnabled').checked) {
                    this._saveError = '视图配置已修改，请重新保存。';
                    return;
                }
            } catch(error) {
                if(this._saveRequest === request) this._saveError = error.message;
                return;
            } finally {
                if(this._saveRequest === request) { this._saveRequest = null; this.updateSaveState(); }
            }
        }
        if(!dispatch('view:upsert', {...payload,allowUndo:true})) return;
        const undo=$('undoJoinSave'), project=Store.getActiveProject();
        clearTimeout(this.undoTimeout);
        undo.hidden=false;
        undo.onclick=()=>{
            undo.hidden=true;
            if(project!==Store.getActiveProject() || !dispatch('view:undoSave')) return Toast.show('视图状态已改变，无法撤销保存。',true);
            document.dispatchEvent(new CustomEvent('ota:joinChanged',{detail:{}}));
            Toast.show('已撤销本次 JOIN 保存');
        };
        this.undoTimeout=setTimeout(()=>undo.hidden=true,15000);
        this._committing = true;
        const controls = $('joinModal').querySelectorAll('.join-head,.join-body,.join-save-actions');
        controls.forEach(section => { section.inert = true; });
        $('jeWarn').textContent = '正在保存到此设备…';
        let saved;
        try { saved = await Store.waitForSave(); }
        finally {
            this._committing = false;
            controls.forEach(section => { section.inert = false; });
        }
        const focusView = (this.state.contextual || this.state.editingResult) && enabled ? nv.view : '';
        const editing = this.state.editIdx > -1;
        this.setDirty(false);
        this.close(true);
        if(this.state.fromHeaders && this.draft) this.endDraft(!focusView);
        document.dispatchEvent(new CustomEvent('ota:joinChanged',{detail:{focusView}}));
        if(saved) Toast.show(editing ? '视图已更新' : '视图已创建');
        else Toast.show(`视图已保留在当前页面，本地保存失败：${Store.lastSaveError || '请备份工作区'}`, true);
    },

    /* ── View Management (delegates to ViewManager) ── */
    modManageViews() { ViewManager.modManageViews(); },
    normalizeView(v) { return ViewManager.normalizeView(v); },
    importViewsFromText(txt) { ViewManager.importViewsFromText(txt); }
};

    return { JoinEditor };
});
