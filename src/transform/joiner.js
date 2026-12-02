OTA.define('joiner', ["table-utils"], ({TableUtils}) => {
/* Joiner */
function checkRelations(cfg, leftHeaders, rightHeaders) {
    const pairs = [];
    const missing = new Set();
    for (const clause of (typeof cfg.on === 'string' ? cfg.on : '').split(',')) {
        const fields = clause.split('=').map(field => field.trim());
        if (fields.length !== 2 || fields.some(field => !field)) {
            return {pairs:[], error:`视图“${cfg.view}”的关联条件不完整（${clause}）`};
        }
        const [left, right] = fields;
        if (!leftHeaders.includes(left)) missing.add(`${cfg.left}.${left}`);
        if (!rightHeaders.includes(right)) missing.add(`${cfg.right}.${right}`);
        pairs.push(fields);
    }
    if (missing.size) return {pairs:[], error:`视图“${cfg.view}”缺少关联列 ${[...missing].join('、')}`};
    return {pairs};
}

// A bounded, deterministic profile. Prioritize identifiers and shared names on wide tables.
const SAMPLE_ROWS = 5;
const PROFILE_ROWS = 64;
const PROFILE_COLUMNS = 96;
const indexHeaders = headers => new Map(headers.map((name,i) => [name,i]));
const normalizeName = name => name.normalize('NFKC').toLowerCase().replace(/[\s_.-]+/gu, '');
const keySuffix = name => name.match(/(?:identifier|number|code|key|id|编号|编码|标识|单号|序号)$/u)?.[0] || '';
const sideOf = token => token.side === 'right' || token.side === 'r' ? 'r' : 'l';

function checkProjection(tokens, left, right) {
    if(!tokens.length) return '没有配置输出字段';
    const missing = tokens.filter(token => !(sideOf(token) === 'r' ? right : left).includes(token.col));
    return missing.length ? `缺少输出字段 ${missing.map(t => `${sideOf(t) === 'r' ? '右表' : '左表'}.${t.col}`).join('、')}` : '';
}

function rowLimit(columns, maxCells) {
    return Math.min(Joiner.MAX_ROWS,Math.floor(Math.min(Joiner.MAX_CELLS,maxCells ?? Joiner.MAX_CELLS) / columns));
}

function assertRowLimit(view, rows, budget) {
    if(rows > budget) throw new Error(`视图“${view}”预计 ${rows.toLocaleString('zh-CN')} 行，超过当前行数或单元格预算（最多 ${budget.toLocaleString('zh-CN')} 行），请减少输出列或收紧关联条件`);
}
function columnProfiles(table, otherNames) {
    const count = Math.min(PROFILE_ROWS, table.rows.length);
    const indexes = Array.from({length:count}, (_, i) =>
        Math.floor(i * (table.rows.length - 1) / Math.max(1, count - 1)));
    const columns = table.headers.map((header, index) => {
        const name = normalizeName(header);
        const suffix = keySuffix(name);
        return {header, index, name, suffix, priority:(suffix ? 2 : 0) + Number(otherNames.has(name))};
    });
    return columns.sort((a,b) => b.priority - a.priority).slice(0, PROFILE_COLUMNS).map(col => {
        const values = new Map();
        let usable = 0;
        for(const i of indexes) {
            const value = table.rows[i][col.index];
            if(value == null || (typeof value === 'string' && (value.length > 256 || !value.trim()))) continue;
            values.set(value,(values.get(value) || 0) + 1);
            usable++;
        }
        return {...col, values, usable, duplicates:usable - values.size};
    }).filter(col => col.usable);
}

function rankPair(l, r, leftName, rightName, exhaustive) {
    const sameName = l.name === r.name;
    const identifiers = !!l.suffix && !!r.suffix;
    let common = 0;
    let leftMatches = 0;
    const shared = [];
    for(const [value,count] of l.values) if(r.values.has(value)) {
        common++;
        leftMatches += count;
        if(shared.length < 3) shared.push(String(value).slice(0,30));
    }
    if(!common && (exhaustive || !(sameName && identifiers))) return null;
    const distinct = Math.min(l.values.size, r.values.size);
    if(l.values.size === 1 && r.values.size === 1 && l.duplicates && r.duplicates) return null;
    const coverage = common / distinct;
    const rightUniqueness = r.values.size / r.usable;
    if(!identifiers && (distinct < 2 || (!sameName && (common < 3 || coverage < 0.6 || rightUniqueness < 0.75)))) return null;
    const qualified = identifiers && (l.name.slice(0, -l.suffix.length) === rightName || r.name.slice(0, -r.suffix.length) === leftName);
    const score = (sameName ? 4 : 0) + (identifiers ? 5 : 0) + (qualified ? 7 : 0) +
        coverage * 5 + rightUniqueness * 3 + Math.min(3, Math.log2(common + 1));
    return {l:l.header, r:r.header, common, shared, leftMatches, leftSampled:l.usable, rightSampled:r.usable,
        leftDuplicates:l.duplicates, rightDuplicates:r.duplicates,
        nameReason:qualified ? '字段名指向对侧来源' : sameName ? '字段同名' : identifiers ? '两侧均为标识字段' : '样本值相近', score};
}

// Use the same header normalization and cell lookup for saved JOINs and designer examples.
function projection(tokens, left, right) {
    const columns = tokens.map(t => {
        const side = sideOf(t);
        return {side, index:(side === 'r' ? right : left).get(t.col)};
    });
    return {headers:TableUtils.ensureUniqueHeaders(tokens.map(t => t.alias || t.col || t.raw)),
        cells:pair => columns.map(c => pair[c.side]?.[c.index] ?? '')};
}

const Joiner = {
    MAX_ROWS:1000000,
    MAX_CELLS:TableUtils.MAX_CELLS,
    sizeWarning(rows, columns) {
        const issues = [];
        const cells = rows * columns;
        if(rows > this.MAX_ROWS) issues.push(`${rows.toLocaleString('zh-CN')} 行超过单视图上限 ${this.MAX_ROWS.toLocaleString('zh-CN')} 行`);
        if(cells > this.MAX_CELLS) issues.push(`${cells.toLocaleString('zh-CN')} 个单元格超过上限 ${this.MAX_CELLS.toLocaleString('zh-CN')} 个`);
        return issues.join('，');
    },
    findSource(rawTables, views, name, ref) {
        let raw = [];
        if(ref?.kind === 'table' && Array.isArray(ref.cardIds)) {
            const {cardIds} = ref;
            const valid = cardIds.length > 0 && new Set(cardIds).size === cardIds.length;
            const matches = valid ? rawTables.filter(({joinSource}) => Array.isArray(joinSource?.cardIds) &&
                joinSource.table === ref.table && joinSource.cardIds.length >= cardIds.length &&
                cardIds.every(id => joinSource.cardIds.includes(id))) : [];
            // Keep exact matches first. A compatible pool can grow while retaining every bound card.
            const exact = matches.filter(({joinSource}) => joinSource.cardIds.length === cardIds.length);
            raw = exact.length ? exact : matches;
        } else if(ref?.kind !== 'view') {
            raw = rawTables.filter(table => table.name === name);
        }
        const derived = ref?.kind === 'table' ? [] : views.filter(view => view &&
            (ref?.kind === 'view' && ref.id ? view.id === ref.id : view.view === name));
        if(raw.length + derived.length > 1) return {error:`来源“${name}”有多个同名对象，请重新选择来源`};
        if(raw.length) return {table:raw[0]};
        if(derived.length) return {view:derived[0]};
        return {error:`来源“${name}”不在当前表池`};
    },
    describeSource(rawTables, views, name, ref, stack=[], memo=new Map()) {
        const source = this.findSource(rawTables,views,name,ref);
        if(source.error) return {headers:[],error:source.error};
        if(source.table) return {headers:source.table.headers};
        return this.describeView(rawTables,source.view,views,stack,memo);
    },
    describeView(rawTables, cfg, views=[], stack=[], memo=new Map()) {
        if(!cfg || stack.includes(cfg.view)) return {headers:[],error:'视图引用无效或形成循环',repairView:cfg?.view};
        if(memo.has(cfg)) return memo.get(cfg);
        const next = [...stack,cfg.view];
        const left = this.describeSource(rawTables,views,cfg.left,cfg.leftRef,next,memo);
        const right = this.describeSource(rawTables,views,cfg.right,cfg.rightRef,next,memo);
        let result = [left,right].find(source => source.error);
        if(!result) {
            const {error} = checkRelations(cfg, left.headers, right.headers);
            const tokens = this.buildSelectTokens(cfg.select);
            const outputError = checkProjection(tokens,left.headers,right.headers);
            if(error) result = {headers:[],error,invalidRelation:true};
            else if(outputError) result = {headers:[],error:`视图“${cfg.view}”${outputError}`};
            else result = {headers:TableUtils.ensureUniqueHeaders(tokens.map(token => token.alias || token.col || token.raw))};
        }
        if(result.error && !result.repairView) result = {...result,repairView:cfg.view};
        memo.set(cfg,result);
        return result;
    },
    getHeaders(rawTables,cfg,views=[],stack=[]) {
        return this.describeView(rawTables,cfg,views,stack).headers;
    },
    resolve(name, rawTables, views, stack=[], ref, execution) {
        const source = this.findSource(rawTables,views,name,ref);
        if(source.table) return source.table;
        if(!source.view || stack.includes(source.view.view)) return null;
        if(execution) return execution.run(source.view,{},stack);
        return this.run(rawTables,source.view,views,stack);
    },
    createExecution(rawTables, views) {
        const tables = new Map();
        let retained = 0;
        const execution = {
            rowCount:name=>tables.get(name)?.rows.length,
            run:(cfg, limits={}, stack=[]) => {
                if(stack.includes(cfg.view)) return null;
                if(tables.has(cfg.view)) {
                    const table = tables.get(cfg.view);
                    assertRowLimit(cfg.view,table.rows.length,rowLimit(table.headers.length,limits.maxCells));
                    return table;
                }
                const table = this.run(rawTables,cfg,views,stack,limits,execution);
                const cells = table ? table.rows.length * table.headers.length : 0;
                if(table && retained + cells <= this.MAX_CELLS) {
                    tables.set(cfg.view,table);
                    retained += cells;
                }
                return table;
            }
        };
        return execution;
    },
    parseSelectToken(token) {
        const raw = (token || '').trim();
        if(!raw) return null;
        let base = raw;
        let alias = '';
        const m = /^(.*?)(?:\s+as\s+|\s*:\s*)(.+)$/i.exec(raw);
        if(m) { base = m[1].trim(); alias = m[2].trim(); }
        let side = 'left';
        let col = base;
        if(base.includes('.')) {
            const parts = base.split('.');
            side = (parts[0] || 'left').toLowerCase();
            col = parts.slice(1).join('.').trim();
        }
        if(!col) return null;
        return { side, col, alias, raw };
    },
    buildSelectTokens(selectStr) {
        return (selectStr || '').replace(/\n/g, ',').split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .map(t => this.parseSelectToken(t))
            .filter(Boolean);
    },
    parsePairs(cfg, L, R) {
        return cfg ? checkRelations(cfg, L.headers, R.headers).pairs : [];
    },
    compositeKey(row, map, cols) {
        return JSON.stringify(cols.map(col => {
            const idx = map.get(col);
            const value = idx === undefined ? null : row[idx];
            return [typeof value, value ?? null];
        }));
    },
    hasDependencyCycle(cfg, views=[], rawNames=[]) {
        const graph = new Map();
        const definitions = [...views.filter(view => view?.view && view.view !== cfg.view),cfg];
        const byId = new Map(definitions.filter(view => view.id).map(view => [view.id,view.view]));
        for(const view of definitions) {
            const edges = ['left','right'].map(side => {
                const ref = view[`${side}Ref`];
                if(ref?.kind === 'table') return null;
                if(ref?.kind === 'view') return ref.id ? byId.get(ref.id) : view[side];
                return rawNames.includes(view[side]) ? null : view[side];
            }).filter(Boolean);
            graph.set(view.view,edges);
        }
        const visiting = new Set(), visited = new Set();
        const walk = name => {
            if(visiting.has(name)) return true;
            if(visited.has(name) || !graph.has(name)) return false;
            visiting.add(name);
            for(const dep of graph.get(name)) if(walk(dep)) return true;
            visiting.delete(name);
            visited.add(name);
            return false;
        };
        return walk(cfg.view);
    },
    suggestKeys(rawTables, leftName, rightName, views=[], {leftRef,rightRef,execution}={}) {
        const left = this.resolve(leftName,rawTables,views,[],leftRef,execution);
        const right = this.resolve(rightName,rawTables,views,[],rightRef,execution);
        if(!left || !right) return [];
        const names = table => new Set(table.headers.map(normalizeName));
        const ls = columnProfiles(left, names(right)), rs = columnProfiles(right, names(left));
        const entity = name => normalizeName(name).replace(/s$/, '');
        const leftEntity = entity(leftName), rightEntity = entity(rightName);
        const exhaustive = left.rows.length <= PROFILE_ROWS && right.rows.length <= PROFILE_ROWS;
        const candidates = [];
        for(const l of ls) for(const r of rs) {
            const candidate = rankPair(l,r,leftEntity,rightEntity,exhaustive);
            if(candidate) candidates.push(candidate);
        }
        return candidates.sort((a,b) => Number(!!b.common) - Number(!!a.common) || b.score - a.score).slice(0,3);
    },
    projectSample(sample, select) {
        const output = projection(this.buildSelectTokens(select), indexHeaders(sample.leftHeaders), indexHeaders(sample.rightHeaders));
        const rows = sample.pairs.map(pair => {
            const row = {kind:pair.kind,cells:output.cells(pair)};
            if(pair.matchCount > 1) row.matchCount = pair.matchCount;
            return row;
        });
        return {headers:output.headers,rows};
    },
    stats(rawTables, cfg, views=[], stack=[], options={}) {
        const inspection = this.inspect(rawTables,cfg,views,stack,options);
        return inspection && this.summarizeInspection(inspection,cfg.type);
    },
    inspect(rawTables, cfg, views=[], stack=[], {samples=false,execution}={}) {
        const next = [...stack,cfg.view];
        const L = this.resolve(cfg.left,rawTables,views,next,cfg.leftRef,execution);
        const R = this.resolve(cfg.right,rawTables,views,next,cfg.rightRef,execution);
        if(!L || !R) return null;
        const pairs = this.parsePairs(cfg, L, R);
        if(!pairs.length) return null;
        const rIdx = new Map();
        const rMap = new Map(R.headers.map((h,i)=>[h,i]));
        const rightFields = pairs.map(p => p[1]);
        R.rows.forEach(r => {
            const k = this.compositeKey(r, rMap, rightFields);
            if(!rIdx.has(k)) rIdx.set(k,[]); rIdx.get(k).push(r);
        });
        let matched = 0;
        let leftMatched = 0;
        let leftOnly = 0;
        let leftMultiple = 0;
        let blankMatched = 0;
        let firstExpansion;
        const leftKeys = new Set();
        const lMap = new Map(L.headers.map((h,i)=>[h,i]));
        const examples = {matched:[], semi:[], leftOnly:[], rightOnly:[], duplicate:[], blank:[]};
        const leftFields = pairs.map(p => p[0]);
        const leftIndexes = leftFields.map(field => lMap.get(field));
        L.rows.forEach((lr, index) => {
            const k = this.compositeKey(lr, lMap, leftFields);
            leftKeys.add(k);
            const matches = rIdx.get(k);
            if(matches) {
                matched += matches.length;
                leftMatched++;
                if(matches.length > 1) leftMultiple++;
                if(samples) {
                    const blank = leftIndexes.some(i => lr[i] == null || lr[i] === '');
                    if(blank) blankMatched++;
                    const count = Math.min(SAMPLE_ROWS - examples.matched.length,matches.length);
                    const duplicate = matches.length > 1 && examples.duplicate.length < SAMPLE_ROWS;
                    const keepBlank = blank && examples.blank.length < SAMPLE_ROWS;
                    if(!count && examples.semi.length === SAMPLE_ROWS && !duplicate && !keepBlank) return;
                    const first = {l:lr,r:matches[0],kind:'matched',index,matchCount:matches.length};
                    if(examples.semi.length < SAMPLE_ROWS) examples.semi.push(first);
                    if(duplicate) {
                        examples.duplicate.push(first);
                        if(examples.duplicate.length < SAMPLE_ROWS) examples.duplicate.push({...first,r:matches[1]});
                    }
                    if(keepBlank) examples.blank.push(first);
                    if(matches.length > 1 && !firstExpansion) firstExpansion = first;
                    if(count) examples.matched.push(first);
                    for(let i = 1; i < count; i++) examples.matched.push({...first,r:matches[i]});
                }
            } else {
                leftOnly++;
                if(samples && examples.leftOnly.length < SAMPLE_ROWS) {
                    examples.leftOnly.push({l:lr, r:null, kind:'leftOnly', index});
                }
            }
        });
        let rightOnly = 0;
        rIdx.forEach((rows, k) => { if(!leftKeys.has(k)) rightOnly += rows.length; });
        const result = {matched,leftMatched,leftOnly,rightOnly,leftRows:L.rows.length,rightRows:R.rows.length,leftMultiple,blankMatched};
        if(samples) {
            for(let i = 0; rightOnly && i < R.rows.length && examples.rightOnly.length < SAMPLE_ROWS; i++) {
                const row = R.rows[i];
                if(!leftKeys.has(this.compositeKey(row,rMap,rightFields))) {
                    examples.rightOnly.push({l:null,r:row,kind:'rightOnly',index:L.rows.length + i});
                }
            }
            result.examples = {...examples,firstExpansion,leftHeaders:L.headers,rightHeaders:R.headers};
        }
        return result;
    },
    diagnosticSample(inspection, kind, cfg) {
        const {leftHeaders,rightHeaders} = inspection.examples;
        const pairs = this.parsePairs(cfg,{headers:leftHeaders},{headers:rightHeaders});
        const left = indexHeaders(leftHeaders), right = indexHeaders(rightHeaders);
        const columns = new Map();
        for(const [l,r] of pairs) {
            columns.set(`左·${l}`,{side:'l',index:left.get(l)});
            columns.set(`右·${r}`,{side:'r',index:right.get(r)});
        }
        for(const token of this.buildSelectTokens(cfg.select)) {
            const side = sideOf(token), label = `${side === 'l' ? '左' : '右'}·${token.col}`;
            if(!columns.has(label) && columns.size < pairs.length * 2 + 4) {
                columns.set(label,{side,index:(side === 'l' ? left : right).get(token.col)});
            }
        }
        const rows = (inspection.examples[kind] || []).map(pair=>({
            kind:pair.kind,matchCount:pair.matchCount,
            cells:[...columns.values()].map(col=>pair[col.side]?.[col.index] ?? '')
        }));
        return {headers:[...columns.keys()],rows};
    },
    summarizeInspection(inspection, type) {
        const {matched,leftMatched,leftOnly,rightOnly,leftRows,rightRows,leftMultiple,blankMatched,examples} = inspection;
        const outRows = ({
            left:matched + leftOnly,
            right:matched + rightOnly,
            full:matched + leftOnly + rightOnly,
            semi:leftMatched,
            anti:leftOnly
        })[type] ?? matched;
        const result = {matched,leftOnly,rightOnly,outRows,leftRows,rightRows};
        if(examples) {
            const matches = type === 'semi' ? examples.semi : examples.matched;
            const groups = [
                type === 'anti' ? [] : matches,
                ['left','full','anti'].includes(type) ? examples.leftOnly : [],
                ['right','full'].includes(type) ? examples.rightOnly : []
            ];
            // Reserve each present kind and prefer a representative expanded match.
            const reserved = groups.map(group => group[0]);
            if(type !== 'anti' && type !== 'semi' && examples.firstExpansion) reserved[0] = examples.firstExpansion;
            const required = reserved.filter(Boolean);
            const byIndex = (a,b) => a.index - b.index;
            const extra = groups.flat().filter(pair => !required.includes(pair)).sort(byIndex);
            const picked = [...required,...extra.slice(0,SAMPLE_ROWS - required.length)].sort(byIndex);
            result.sample = {leftHeaders:examples.leftHeaders,rightHeaders:examples.rightHeaders,pairs:picked};
            Object.assign(result,{leftMatched,leftMultiple,blankMatched});
        }
        return result;
    },
    run(rawTables, cfg, views=[], stack=[], limits={}, execution) {
        const next = [...stack,cfg.view];
        const L = this.resolve(cfg.left,rawTables,views,next,cfg.leftRef,execution);
        const R = this.resolve(cfg.right,rawTables,views,next,cfg.rightRef,execution);
        if(!L || !R) return null;

        const pairs = this.parsePairs(cfg, L, R);
        const cols = this.buildSelectTokens(cfg.select);
        if(!pairs.length || checkProjection(cols,L.headers,R.headers)) return null;

        const existenceOnly = cfg.type === 'semi' || cfg.type === 'anti';
        const rowBudget = rowLimit(cols.length,limits.maxCells);
        const rIdx = new Map();
        const rMap = new Map(R.headers.map((h,i)=>[h,i]));
        const rightKeys = pairs.map(pair => pair[1]);
        R.rows.forEach(r => {
            const key = this.compositeKey(r, rMap, rightKeys);
            const bucket = rIdx.get(key);
            if(!bucket) rIdx.set(key, [r]);
            else if(!existenceOnly) bucket.push(r);
        });

        // Keep one bucket reference per contributing left row. Large many-to-many
        // intermediates are counted before any output cells or pair objects are allocated.
        const groups = [];
        const keepRight = ['right','full'].includes(cfg.type);
        const keepLeft = ['left','full','anti'].includes(cfg.type);
        const matchedKeys = keepRight ? new Set() : null;
        const noMatch = [null];
        let outRows = 0;
        const lMap = new Map(L.headers.map((h,i)=>[h,i]));
        const leftKeys = pairs.map(pair => pair[0]);
        L.rows.forEach(lr => {
            const k = this.compositeKey(lr, lMap, leftKeys);
            const matches = rIdx.get(k);
            if(matches) matchedKeys?.add(k);
            const bucket = matches ? (cfg.type === 'anti' ? null : matches) : (keepLeft ? noMatch : null);
            if(bucket) {
                outRows += bucket.length;
                if(outRows <= rowBudget) groups.push({left:lr,bucket});
            }
        });
        if(keepRight) for(const [key,bucket] of rIdx) if(!matchedKeys.has(key)) outRows += bucket.length;
        assertRowLimit(cfg.view,outRows,rowBudget);
        const output = projection(cols, lMap, rMap);
        const rows = [];
        for(const {left,bucket} of groups) for(const right of bucket) rows.push(output.cells({l:left,r:right}));
        if(keepRight) for(const right of R.rows) {
            if(!matchedKeys.has(this.compositeKey(right,rMap,rightKeys))) rows.push(output.cells({l:null,r:right}));
        }
        return { name: `JOIN:${cfg.view}`, headers:output.headers, rows, isView:true };
    }
};

    return { Joiner };
});
