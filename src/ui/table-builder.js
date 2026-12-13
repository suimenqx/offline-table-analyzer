OTA.define('table-builder', ["runtime","filter-engine","table-utils"], ({$, createEl, escapeHtml}, {FilterEngine}, {TableUtils}) => {
/* TableBuilder — DOM construction helpers for column-header and row-header
   preview tables. Extracted from app.js to keep the App orchestrator lean. */

const TableBuilder = {
    renderJoinHeaders(row, fields, {remove,rename,move}) {
        const add = row.lastElementChild;
        let drag = -1;
        row.replaceChildren(add);
        fields.forEach(({source,col,alias},index) => {
            const th = createEl('th');
            th.scope = 'col';
            th.dataset.index = index;
            th.tabIndex = 0;
            th.draggable = true;
            th.title = source+'.'+col+' · 双击或 F2 改名，拖动或 Alt+左右键调整顺序';
            const name = createEl('small');
            name.textContent = source;
            const label = createEl('span');
            label.textContent = alias || col;
            const button = createEl('button','sm icon-btn');
            button.type = 'button';
            button.textContent = '×';
            button.setAttribute('aria-label',`移除 ${source}.${col}`);
            button.onclick = () => remove(index);
            const edit = () => {
                if(!label.isConnected) return;
                const input = createEl('input');
                input.type = 'text';
                input.setAttribute('aria-label','修改列名');
                input.value = alias || col;
                th.draggable = false;
                label.replaceWith(input);
                const finish = cancel => {
                    input.onblur = null;
                    input.replaceWith(label);
                    th.draggable = true;
                    const value = input.value.trim();
                    if(!cancel && value !== label.textContent) rename(index,value === col ? '' : value);
                };
                input.onblur = () => finish(false);
                input.onkeydown = e => {
                    e.stopPropagation();
                    if(!e.isComposing && ['Enter','Escape'].includes(e.key)) {
                        e.preventDefault();
                        finish(e.key === 'Escape');
                        row.children[index]?.focus();
                    }
                };
                input.focus();
                input.select();
            };
            th.ondblclick = edit;
            th.onkeydown = e => {
                if(e.target !== th) return;
                if(e.key === 'F2' || e.key === 'Enter') { e.preventDefault(); edit(); }
                if(e.altKey && ['ArrowLeft','ArrowRight'].includes(e.key)) {
                    e.preventDefault();
                    move(index,index+(e.key === 'ArrowLeft' ? -1 : 1));
                }
            };
            th.ondragstart = e => {
                drag = index;
                e.dataTransfer.setData('text/plain',label.textContent);
                e.dataTransfer.effectAllowed = 'move';
            };
            th.ondragover = e => { if(drag >= 0) { e.preventDefault(); th.classList.add('drop-target'); } };
            th.ondragleave = () => th.classList.remove('drop-target');
            th.ondragend = () => { drag = -1; };
            th.ondrop = e => {
                e.preventDefault();
                th.classList.remove('drop-target');
                if(drag >= 0) move(drag,index);
                drag = -1;
            };
            th.append(name,label,button);
            row.insertBefore(th,add);
        });
    },

    renderJoinRows(body, rows) {
        body.replaceChildren();
        for(const cells of rows) {
            const row = body.insertRow();
            for(const value of cells) row.insertCell().textContent = value ?? '';
            row.insertCell();
        }
    },

    buildSortControls(table, sort, onSortChange) {
        const controls = createEl('span', 'table-sort');
        controls.setAttribute('role','group');
        controls.setAttribute('aria-label',`${table.name} 排序`);
        const addSelect = (name, label, options) => {
            const select = createEl('select');
            select.dataset.previewControl = `sort-${name}`;
            select.setAttribute('aria-label', label);
            select.title = label;
            for(const [value,text] of options) {
                const option = createEl('option');
                option.value = value;
                option.textContent = text;
                select.appendChild(option);
            }
            return select;
        };
        const field = addSelect('field','排序字段',[['','原始顺序'],...table.headers.map(header => [header,header])]);
        const type = addSelect('type','排序类型',[['auto','自动'],['number','数值'],['text','文本']]);
        const direction = addSelect('direction','排序方向',[['asc','升序'],['desc','降序']]);
        field.value = table.headers.includes(sort?.field) ? sort.field : '';
        type.value = field.value ? sort.type ?? 'auto' : 'auto';
        direction.value = field.value ? sort.direction : 'asc';
        const syncField = () => {
            field.title = field.value || '选择排序字段';
            for(const select of [type,direction]) {
                select.hidden = select.disabled = !field.value;
            }
        };
        syncField();
        const apply = () => onSortChange({field:field.value,direction:direction.value,type:type.value});
        field.onchange = () => {
            type.value = 'auto';
            direction.value = 'asc';
            syncField();
            apply();
        };
        type.onchange = direction.onchange = apply;
        const caption = createEl('span','table-sort-caption');
        caption.textContent = '排序';
        caption.setAttribute('aria-hidden','true');
        controls.appendChild(caption);
        controls.appendChild(field);
        controls.appendChild(type);
        controls.appendChild(direction);
        return controls;
    },

    buildJoinSample({headers,rows,label='JOIN 结果样例'}) {
        const table = createEl('table');
        table.setAttribute('aria-label',label);
        const head = table.createTHead().insertRow();
        const addHeading = (row, label, scope) => {
            const th = createEl('th');
            th.scope = scope;
            th.textContent = label;
            row.appendChild(th);
        };
        for(const header of ['匹配情况', ...headers]) addHeading(head, header, 'col');
        const body = table.createTBody();
        const kinds = {matched:'已匹配', leftOnly:'仅左表', rightOnly:'仅右表'};
        for(const {kind,matchCount,cells} of rows) {
            const tr = body.insertRow();
            const label = matchCount > 1 ? `已匹配（${matchCount.toLocaleString('zh-CN')} 条）` : kinds[kind];
            addHeading(tr,label,'row');
            for(const value of cells) tr.insertCell().textContent = value;
        }
        return table;
    },

    attachColumnSizing(table, headerRow, headers, widths) {
        const apply = (index,width) => {
            const field = headers[index];
            const size = width == null ? null : Math.max(56,Math.min(1200,Math.round(width)));
            if(size === null) widths.delete(field);
            else widths.set(field,size);
            for(const row of table.rows) {
                const cell = row.cells[index];
                if(!cell) continue;
                cell.classList.toggle('manual-width',size!==null);
                if(size===null) cell.style.removeProperty('--manual-width');
                else cell.style.setProperty('--manual-width',size+'px');
            }
        };
        headers.forEach((field,index)=>{
            const heading = headerRow.children[index];
            if(widths.has(field)) apply(index,widths.get(field));
            const grip = createEl('span','column-grip');
            grip.title = '拖动调宽，双击恢复自动列宽';
            grip.setAttribute('aria-hidden','true');
            grip.onclick = event => event.stopPropagation();
            grip.ondblclick = event => { event.stopPropagation(); apply(index,null); };
            grip.onpointerdown = event => {
                if(event.button!==0) return;
                event.preventDefault();
                event.stopPropagation();
                grip.setPointerCapture(event.pointerId);
                grip.classList.add('dragging');
                const start = event.clientX, width = heading.offsetWidth;
                grip.onpointermove = move => {
                    if(move.pointerId===event.pointerId) apply(index,width+move.clientX-start);
                };
                grip.onlostpointercapture = () => {
                    grip.onpointermove = null;
                    grip.classList.remove('dragging');
                };
            };
            heading.appendChild(grip);
            heading.addEventListener('keydown',event=>{
                if(!event.altKey || !['ArrowLeft','ArrowRight','Home'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                apply(index,event.key==='Home' ? null : heading.offsetWidth+(event.key==='ArrowLeft' ? -24 : 24));
            });
        });
    },

    /**
     * Build a standard column-header preview <table>.
     * Each column in `headers` becomes a <th>; data rows follow.
     * Column headers support click-to-filter (caller wires handlers).
     *
     * @param {Object} t      NormalizedTable { name, headers, rows, isView }
     * @param {Object} res    Processed table { headers, rows[] }
     *                         where each row is { d, _hl, _sourceRow, _sourceCols, _readOnly, _resultIndex }
     * @param {number} tIdx   Table index for DOM dataset
     * @param {Object} colFilters  Active column filters: { colName: filterValue }
     * @param {function} onFilterClick  (tableName, colName, anchorEl) => void
     * @param {function} onFilterClear  (tableName, colName) => void
     * @returns {HTMLTableElement}
     */
    buildColumnHeaderTable(t, res, tIdx, colFilters, onFilterClick, onFilterClear, widths) {
        const tbl = createEl('table');
        tbl.tabIndex = -1;
        tbl.dataset.idx = tIdx;
        tbl.dataset.tableName = t.name;
        tbl.dataset.viewMode = 'column-header';
        tbl.setAttribute('aria-label', `${t.name} 列表头预览`);

        const thead = createEl('thead');
        const thRow = createEl('tr');
        res.headers.forEach((h, hIdx) => {
            const th = createEl('th');
            th.classList.add('filterable-th');
            th.dataset.filterColumn = h;
            th.setAttribute('aria-haspopup', 'dialog');
            th.tabIndex = 0;
            th.setAttribute('role', 'button');
            const hasFilter = colFilters[h] && colFilters[h].toString().trim();
            th.title = hasFilter
                ? `已过滤：${colFilters[h]}`
                : '点击过滤该列（包含匹配，忽略大小写）';
            if (hasFilter) th.style.color = 'var(--primary)';

            const label = createEl('span', 'th-label');
            label.textContent = h;
            if (hasFilter) {
                const dot = createEl('span', 'th-filter-dot');
                label.appendChild(dot);
                const clearBtn = createEl('span', 'th-filter-clear');
                clearBtn.textContent = '×';
                clearBtn.title = '清除该列过滤';
                clearBtn.onclick = (ev) => {
                    ev.stopPropagation();
                    if (onFilterClear) onFilterClear(t.name, h);
                };
                th.appendChild(clearBtn);
            }
            th.appendChild(label);
            th.onclick = (ev) => {
                ev.stopPropagation();
                if (onFilterClick) onFilterClick(t.name, h, th);
            };
            th.onkeydown = (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    if (onFilterClick) onFilterClick(t.name, h, th);
                }
            };
            th.dataset.vc = hIdx;
            thRow.appendChild(th);
        });
        thead.appendChild(thRow);
        tbl.appendChild(thead);

        const tbody = createEl('tbody');
        res.rows.forEach((r, rIdx) => {
            const tr = createEl('tr');
            if (r._hl) tr.className = 'highlight-row';
            r.d.forEach((c, cIdx) => {
                const td = createEl('td');
                const v = c === undefined || c === null ? '' : c;
                td.textContent = v;
                if (String(v).includes('\n')) td.classList.add('multiline-cell');
                if (String(v).length > 18) td.dataset.full = v;
                td.dataset.r = rIdx;
                td.dataset.c = cIdx;
                td.dataset.vr = rIdx;
                td.dataset.vc = cIdx;
                td.dataset.resultRow = r._resultIndex ?? rIdx;
                if (!r._readOnly) {
                    td.dataset.sourceRow = r._sourceRow;
                    td.dataset.sourceCol = r._sourceCols[cIdx];
                    td.title = '双击编辑，修正保存在来源卡片';
                }
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        if(widths) this.attachColumnSizing(tbl,thRow,res.headers,widths);
        return tbl;
    },

    /**
     * Build a transposed row-header preview <table>.
     * Headers become the first column (field names), each data row
     * becomes a column.
     *
     * @param {Object} t      NormalizedTable
     * @param {Object} res    Processed table { headers, rows[] }
     * @param {number} tIdx   Table index for DOM dataset
     * @param {Object} colFilters  Active column filters
     * @param {function} onFilterClick  (tableName, colName, anchorEl) => void
     * @returns {HTMLTableElement}
     */
    buildRowHeaderTable(t, res, tIdx, colFilters, onFilterClick) {
        const tbl = createEl('table');
        tbl.tabIndex = -1;
        tbl.dataset.idx = tIdx;
        tbl.dataset.tableName = t.name;
        tbl.dataset.viewMode = 'row-header';
        tbl.setAttribute('aria-label', `${t.name} 行表头预览`);

        const thead = createEl('thead');
        const htr = createEl('tr');
        const corner = createEl('th', 'row-header-th');
        corner.textContent = '字段';
        htr.appendChild(corner);
        res.rows.forEach((row, rIdx) => {
            const th = createEl('th');
            th.textContent = `Row ${(row._resultIndex ?? rIdx) + 1}`;
            th.dataset.vc = rIdx + 1;
            htr.appendChild(th);
        });
        thead.appendChild(htr);
        tbl.appendChild(thead);

        const tbody = createEl('tbody');
        res.headers.forEach((h, cIdx) => {
            const tr = createEl('tr');
            const hCell = createEl('td', 'row-header-cell filterable-th');
            hCell.dataset.filterColumn = h;
            hCell.setAttribute('aria-haspopup', 'dialog');
            hCell.tabIndex = 0;
            hCell.setAttribute('role', 'button');
            const hasFilter = colFilters[h] && colFilters[h].toString().trim();
            hCell.textContent = h;
            hCell.title = hasFilter
                ? `已过滤：${colFilters[h]}`
                : '点击过滤该字段';
            if (hasFilter) hCell.style.color = 'var(--primary)';
            hCell.onclick = (ev) => {
                ev.stopPropagation();
                if (onFilterClick) onFilterClick(t.name, h, hCell);
            };
            hCell.onkeydown = (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    if (onFilterClick) onFilterClick(t.name, h, hCell);
                }
            };
            tr.appendChild(hCell);

            res.rows.forEach((r, rIdx) => {
                const td = createEl('td');
                const v = r.d[cIdx] === undefined || r.d[cIdx] === null ? '' : r.d[cIdx];
                td.textContent = v;
                if (String(v).includes('\n')) td.classList.add('multiline-cell');
                if (String(v).length > 18) td.dataset.full = v;
                td.dataset.r = rIdx;
                td.dataset.c = cIdx;
                td.dataset.vr = cIdx;
                td.dataset.vc = rIdx;
                td.dataset.resultRow = r._resultIndex ?? rIdx;
                if (!r._readOnly) {
                    td.dataset.sourceRow = r._sourceRow;
                    td.dataset.sourceCol = r._sourceCols[cIdx];
                    td.title = '双击编辑，修正保存在来源卡片';
                }
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        return tbl;
    },

    /**
     * Determine whether single-table view mode should be activated
     * to avoid rendering too many DOM nodes.
     */
    shouldUseSingleTableView(tables) {
        return TableUtils.useSingleTableView(tables);
    }
};

    return { TableBuilder };
});
