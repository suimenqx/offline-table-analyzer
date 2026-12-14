OTA.define('store', ['background-service'], ({BackgroundService}) => {
/* Core */
const APP_VERSION = '__OTA_APP_VERSION__';
const WORKSPACE_SCHEMA_VERSION = 22;
function remapViewCards(views, ids) {
    return views.map(view => {
        const next = {...view};
        for(const side of ['leftRef','rightRef']) {
            const ref = next[side];
            if(ref?.kind === 'table' && Array.isArray(ref.cardIds)) {
                next[side] = {...ref,cardIds:ref.cardIds.map(id=>ids.get(id) || id)};
            }
        }
        return next;
    });
}
const STORE_KEY = 'ota_v21_workspace';
const JOIN_SESSION_KEY = STORE_KEY + ':join-session:1';
const LEGACY_STORE_KEYS = ['ota_v20_workspace','v16_4_store'];
const MAX_IMPORT_BYTES = 128 * 1024 * 1024;
const MAX_WORKSPACE_BYTES = 256 * 1024 * 1024;
const COPY_FORMATS = Object.freeze(['default', 'csv', 'markdown', 'ascii', 'json', 'json-inline', 'json-expanded', 'lua-inline', 'lua-expanded']);
const exactFilters = new WeakMap(), clearedFilters = new WeakMap(), savedViews = new WeakMap();
const previewSorts = new WeakMap();
function resetPreviewState(doc) {
    previewSorts.delete(doc);
    clearedFilters.delete(doc);
    exactFilters.delete(doc);
}

function updateViewSettings(card, previous, next, rawNames) {
    const ui = card?.ui;
    if(!ui) return;
    if(Array.isArray(ui.enabledViews)) {
        ui.enabledViews = ui.enabledViews.flatMap(name => name !== previous ? [name] : next ? [next] : []);
    }
    const from = 'JOIN:' + previous, to = next ? 'JOIN:' + next : '';
    if(rawNames.includes(from)) return;
    const sorts = previewSorts.get(card);
    if(sorts?.has(from)) {
        if(to) sorts.set(to,sorts.get(from));
        sorts.delete(from);
    }
    for(const field of ['targetTable','previewTable']) if(ui[field] === from) ui[field] = to;
    for(const field of ['rules','columnFilters','collapsedTables','previewModes','tablePages']) {
        const settings = ui[field];
        if(settings && Object.hasOwn(settings, from)) {
            if(to) settings[to] = settings[from];
            delete settings[from];
        }
    }
}

const MIGRATIONS = Object.freeze({
    0(payload) {
        const next = Object.assign({}, payload);
        if(!Array.isArray(next.docs)) next.docs = [];
        if(!Array.isArray(next.globalViews)) next.globalViews = [];
        next.schemaVersion = 1;
        return next;
    },
    1(payload) { return Object.assign({}, payload, { schemaVersion:2 }); },
    2(payload) { return Object.assign({}, payload, { schemaVersion:3 }); },
    3(payload) { return Object.assign({}, payload, { schemaVersion:4 }); },
    4(payload) { return Object.assign({}, payload, { schemaVersion:5 }); },
    5(payload) { return Object.assign({}, payload, { schemaVersion:6 }); },
    6(payload) { return Object.assign({}, payload, { schemaVersion:7 }); },
    7(payload) { return Object.assign({}, payload, { schemaVersion:8 }); },
    8(payload) { return Object.assign({}, payload, { schemaVersion:9 }); },
    9(payload) { return Object.assign({}, payload, { schemaVersion:10 }); },
    10(payload) { return Object.assign({}, payload, { schemaVersion:11 }); },
    11(payload) { return Object.assign({}, payload, { schemaVersion:12 }); },
    12(payload) { return Object.assign({}, payload, { schemaVersion:13 }); },
    13(payload) { return Object.assign({}, payload, { schemaVersion:14 }); },
    14(payload) { return Object.assign({}, payload, { schemaVersion:15 }); },
    15(payload) { return Object.assign({}, payload, { schemaVersion:16 }); },
    16(payload) { return Object.assign({}, payload, { schemaVersion:17 }); },
    17(payload) { return Object.assign({}, payload, { schemaVersion:18 }); },
    18(payload) { return Object.assign({}, payload, { schemaVersion:19 }); },
    19(payload) { return Object.assign({}, payload, { schemaVersion:20 }); },
    20(payload) { return Object.assign({}, payload, {schemaVersion:21}); },
    21(payload) {
        // 21 → 22：页签（文档）1:1 升级为工程 + 卡片；view 上移工程级。
        // 每个旧文档成为一个工程（同 id、同标题），其中一张同名卡片；
        // 每卡 enabledViews 合并上移为工程的启用列表；globalViews 复制为每工程的 views。
        const next = Object.assign({}, payload);
        const original = Array.isArray(next.docs) ? next.docs.filter(doc=>doc && typeof doc==='object') : [];
        const used = new Set(), reserved = new Set(original.map(doc=>doc.id));
        let sequence = 0;
        const docs = original.map(doc=>{
            if(doc.id && !used.has(doc.id)) {
                used.add(doc.id);
                return doc;
            }
            let id;
            do { id='legacy_card_'+(++sequence); } while(reserved.has(id));
            return {...doc,id};
        });
        next.projects = docs.map(doc => ({
            id: doc.id,
            title: typeof doc.title === 'string' ? doc.title : 'Analysis',
            cardIds: [doc.id],
            activeCardId: doc.id,
            enabledViews: Array.isArray(doc.ui && doc.ui.enabledViews) ? doc.ui.enabledViews.slice() : [],
            views: Array.isArray(next.globalViews) ? next.globalViews.slice() : [],
        }));
        next.docs = docs.map(doc => Object.assign({}, doc, { visible:true }));
        next.activeProjectId = next.projects.some(p => p.id === next.activeId)
            ? next.activeId
            : (next.projects[0] && next.projects[0].id);
        delete next.globalViews;
        return Object.assign({}, next, { schemaVersion:22 });
    },
});

function migrateWorkspacePayload(payload) {
    if(!payload || typeof payload !== 'object') throw new Error('工作区数据无效');
    let next = Object.assign({}, payload);
    let version = Number.isInteger(next.schemaVersion) ? next.schemaVersion : 0;
    if(version > WORKSPACE_SCHEMA_VERSION) throw new Error('该工作区由更高版本创建');
    while(version < WORKSPACE_SCHEMA_VERSION) {
        const migrate = MIGRATIONS[version];
        if(typeof migrate !== 'function') throw new Error(`缺少 schema ${version} 到下一版本的迁移`);
        next = migrate(next);
        version = Number(next.schemaVersion);
    }
    next.schemaVersion = WORKSPACE_SCHEMA_VERSION;
    // Legacy definitions have no joinStep flag. Ignore unrecognised flag values.
    if(Array.isArray(next.projects)) for(const project of next.projects) {
        if(Array.isArray(project?.views)) for(const v of project.views) {
            if(v && typeof v === 'object' && v.joinStep !== true && Object.hasOwn(v,'joinStep')) delete v.joinStep;
        }
    }
    // Released 21.x–22.1.0 builders interpreted $$ in source as replacement
    // syntax; their overlays use the literal table name instead of $ + name.
    if(next.cellEditKeyEncoding!=='dollar-v1' && /^(?:21\.|22\.0\.|22\.1\.0$)/.test(next.appVersion || '')) {
        next.docs=(next.docs || []).map(doc=>({...doc,ui:{...doc.ui,cellEdits:Object.fromEntries(Object.entries(doc.ui?.cellEdits || {}).map(([name,edits])=>[`$${name}`,edits]))}}));
    }
    next.cellEditKeyEncoding='dollar-v1';
    return next;
}

function readStoredWorkspace(json) {
    const data = JSON.parse(json);
    if(!Array.isArray(data?.docs) || data.docs.some(doc => !doc || typeof doc !== 'object' ||
        Array.isArray(doc) || (doc.raw != null && typeof doc.raw !== 'string'))) {
        throw new Error('工作区卡片数据损坏');
    }
    if(data.projects != null && (!Array.isArray(data.projects) ||
        data.projects.some(project => !project || typeof project !== 'object' || Array.isArray(project)))) {
        throw new Error('工作区工程数据损坏');
    }
    if('rawExternal' in data && (typeof data.rawExternal!=='string' || !data.rawExternal)) {
        throw new Error('工作区原文快照引用损坏');
    }
    return migrateWorkspacePayload(data);
}

const Store = {
    state: { schemaVersion:WORKSPACE_SCHEMA_VERSION, projects:[], docs:[], activeProjectId:null, theme:'light', nextAnalysisSeq:1, copyFormat:'default', copyWithHeaders:true, spreadsheetSafe:true, persistRaw:true, lastSavedAt:null },
    revision: 0,
    viewRevision: 0,
    queryRevision: 0,
    lastSaveError: null,
    storageBytes: 0,
    migratedFrom: null,
    saveTimer: null,
    loadFailed: false,
    _listeners: null,  // Set of onChange callbacks; lazily initialised
    _notifyQueue: null, // pending events queued for batched async delivery
    _notifyTimer: null, // single batched async timer
    _saveGeneration:0,
    saving:false,
    unsavedChanges:false,
    restoring:false,
    cleaning:false,
    _storageTouched:false,
    _rawSnapshot:null,
    _cardRemoval:null,
    _cardRemovalTimer:null,
    getState() { return this.state; },
    /** 当前选中卡片；空工程/空工作区返回 null，读取不自动创建内容。 */
    getCard(id) {
        if(!id) return this.curr();
        return (this.state.docs || []).find(card => card.id === id) || null;
    },
    /** 兼容旧形状：手设 docs/activeId 而无 projects 时，按 1:1 惰性构建工程（迁移语义的运行时兜底） */
    ensureProjects() {
        if(!Array.isArray(this.state.projects)) this.state.projects = [];
        if(!Array.isArray(this.state.docs)) this.state.docs = [];
        for(const project of this.state.projects) {
            if(!Array.isArray(project.cardIds)) project.cardIds = [];
            project.cardIds = project.cardIds.filter(id => this.state.docs.some(d => d.id === id));
            if(!project.cardIds.includes(project.activeCardId)) project.activeCardId = project.cardIds[0] || null;
            if(!Array.isArray(project.enabledViews)) project.enabledViews = [];
            if(!Array.isArray(project.views)) project.views = [];
        }
        for(const doc of this.state.docs) {
            if(this.state.projects.some(p => p.cardIds.includes(doc.id))) continue;
            this.state.projects.push({ id:doc.id, title:doc.title || 'Analysis', cardIds:[doc.id], activeCardId:doc.id,
                enabledViews:Array.isArray(doc.ui && doc.ui.enabledViews) ? doc.ui.enabledViews.slice() : [], views:[] });
        }
        if(this.state.projects.length === 0 && this.state.docs.length > 0) {
            const doc = this.state.docs[0];
            this.state.projects.push({ id:doc.id, title:doc.title || 'Analysis', cardIds:[doc.id], activeCardId:doc.id,
                enabledViews:Array.isArray(doc.ui && doc.ui.enabledViews) ? doc.ui.enabledViews.slice() : [], views:[] });
        }
        if(!this.state.projects.some(p => p.id === this.state.activeProjectId)) {
            if(this.state.activeId !== undefined && this.state.projects.some(p => p.id === String(this.state.activeId))) this.state.activeProjectId = String(this.state.activeId);
            else if(this.state.projects[0]) this.state.activeProjectId = this.state.projects[0].id;
        }
        return this.state.projects;
    },
    /** 兼容别名：旧称「文档」即现在的卡片 */
    getDocument(id) { return this.getCard(id); },
    getProject(id=this.state.activeProjectId) {
        const projects = this.ensureProjects();
        return projects.find(p => p.id === id) || projects[0] || null;
    },
    getActiveProject() { return this.getProject(this.state.activeProjectId); },
    /** 默认主卡的导出前缀沿用工程名；自定义卡名及旧卡名保持原行为。 */
    getExportTitle(id) {
        const card = this.getCard(id);
        const project = this.ensureProjects().find(item => item.cardIds.includes(card?.id));
        if(card?.exportTitleFromProject === true && project) return project.title;
        return card?.title || project?.title || this.getActiveProject()?.title || 'Analysis';
    },
    getView(name) {
        const project = this.getActiveProject();
        return ((project && project.views) || []).find(view => view.view === name) || null;
    },
    /** 当前工程的 view 定义列表（旧 globalViews 的工程级替代） */
    getViews() {
        const project = this.getActiveProject();
        return (project && project.views) || [];
    },
    // Schema 22 readers already understand these as ordinary, disabled JOINs.
    isManagedStep(view) { return view?.joinStep === true; },
    withJoinSteps(roots, views=this.getViews()) {
        const byName = new Map(views.map(v=>[v.view,v]));
        const byId = new Map(views.filter(v=>v.id).map(v=>[v.id,v]));
        const seen = new Set(), ordered = [];
        const visit = view => {
            if(!view || seen.has(view)) return;
            seen.add(view);
            for(const side of ['left','right']) {
                const ref = view[side+'Ref'];
                if(ref?.kind === 'table') continue;
                const source = ref?.id ? byId.get(ref.id) : byName.get(view[side]);
                if(this.isManagedStep(source)) visit(source);
            }
            ordered.push(view);
        };
        roots.forEach(visit);
        return ordered;
    },
    portableViews(roots) {
        return this.withJoinSteps(roots).map(view => this.portableView(view));
    },
    pruneSteps(views, enabled) {
        const roots = views.filter(v=>!this.isManagedStep(v) || enabled.includes(v.view));
        const keep = new Set(this.withJoinSteps(roots,views));
        return views.filter(v=>keep.has(v));
    },
    portableView(view) {
        const next = {...view};
        delete next.id;
        for(const side of ['leftRef','rightRef']) {
            if(next[side]?.kind) next[side] = {kind:next[side].kind};
        }
        return next;
    },
    /** 当前工程的启用 view 列表（旧每文档 enabledViews 的工程级替代） */
    getEnabledViews() {
        const project = this.getActiveProject();
        return (project && project.enabledViews) || [];
    },
    getDependentViews(names, rawNames=[]) {
        const raw = new Set(rawNames), children = new Map();
        const byId = new Map(this.getViews().filter(view=>view.id).map(view=>[view.id,view.view]));
        for(const view of this.getViews()) {
            for(const side of ['left','right']) {
                const ref = view[`${side}Ref`];
                const source = ref?.kind === 'view' && ref.id ? byId.get(ref.id) : view[side];
                if(!source) continue;
                if(ref?.kind === 'table' || (!ref && raw.has(source))) continue;
                if(!children.has(source)) children.set(source, []);
                children.get(source).push(view.view);
            }
        }
        const queue = [...new Set(names)], visited = new Set(queue);
        const roots = queue.length;
        for(let i=0; i<queue.length; i++) {
            for(const child of children.get(queue[i]) || []) {
                if(visited.has(child)) continue;
                visited.add(child);
                queue.push(child);
            }
        }
        return queue.slice(roots);
    },
    // The designer validates exactly the definitions and enabled set the command will commit.
    planViewUpsert({index, view, steps=[], enabled, disableDependents=false, disableViews=[], rawNames=[]}) {
        const current = this.getViews();
        const position = Number.isInteger(index) ? index : current.findIndex(v => v.view === view.view);
        const previous = current[position]?.view;
        if(current.some((v,i) => i !== position && v.view === view.view)) return null;
        const renamed = previous && previous !== view.view;
        const previousId = current[position]?.id;
        const remap = (source,ref) => {
            if(ref?.kind === 'table') return source;
            if(ref?.kind === 'view' && ref.id) return ref.id === previousId ? view.view : source;
            return source === previous && (ref?.kind === 'view' || !rawNames.includes(previous)) ? view.view : source;
        };
        const views = current.slice();
        const names = new Set([...current.map(v=>v.view),view.view,...rawNames]);
        for(const step of steps) {
            if(!this.isManagedStep(step) || !step.view || names.has(step.view) || !step.select || !step.on) return null;
            names.add(step.view);
        }
        const updated = {...view};
        if(this.isManagedStep(current[position])) updated.joinStep = true;
        if(previousId) updated.id = previousId;
        else if((view.leftRef || view.rightRef) && !updated.id) updated.id = this.generateDocId();
        views[position >= 0 && position < views.length ? position : views.length] = updated;
        views.push(...steps.map(step=>({...step})));
        if(renamed) views.forEach((item,i) => {
            const left = remap(item.left,item.leftRef), right = remap(item.right,item.rightRef);
            if(left !== item.left || right !== item.right) views[i] = {...item,left,right};
        });
        const savedIndex = position >= 0 && position < current.length ? position : current.length;
        const saved = views[savedIndex];
        for(const side of ['left','right']) {
            const key = `${side}Ref`;
            if(saved[key]?.kind !== 'view' || saved[key].id) continue;
            const target = views.findIndex(item=>item.view === saved[side]);
            if(target < 0 || target === savedIndex) continue;
            const id = views[target].id || this.generateDocId();
            if(!views[target].id) views[target] = {...views[target],id};
            saved[key] = {kind:'view',id};
        }
        let enabledViews = this.getEnabledViews().map(name => renamed && name === previous ? view.view : name);
        if(enabled === false) enabledViews = enabledViews.filter(name => name !== view.view);
        if(enabled === false && disableDependents && previous) {
            const dependents = new Set(this.getDependentViews([previous],rawNames));
            enabledViews = enabledViews.filter(name => !dependents.has(name));
        }
        if(enabled === true && !enabledViews.includes(view.view)) enabledViews.push(view.view);
        if(disableViews.length) enabledViews = enabledViews.filter(name=>!disableViews.includes(name));
        const kept = steps.length || previous && !view.joinStep ? this.pruneSteps(views,enabledViews) : views;
        if(steps.some(step=>!kept.some(v=>v.view===step.view))) return null;
        return {views:kept,enabledViews,previous};
    },
    /** 组合后的活动卡片 UI：卡片自身 ui + 工程级 enabledViews（窗口路径与后台路径共用的组合点） */
    canUndoFilters() { return clearedFilters.has(this.curr()); },
    getActiveUI() {
        const card = this.curr();
        const project = this.getActiveProject();
        return Object.assign(this.createDefaultUI(), card?.ui, {
            enabledViews:project?.enabledViews || [],
            valueFilters:exactFilters.get(card) || {},
            tableSorts:Object.fromEntries(previewSorts.get(card) || []),
        });
    },
    init() {
        this.clearCardRemoval();
        this._rawSnapshot=null;
        this._rawRecovery=null;
        this.restoring=false;
        this.loadFailed=false;
        this.lastSaveError=null;
        this.migratedFrom=null;
        let loaded = null;
        try {
            const current = localStorage.getItem(STORE_KEY);
            this._settingsStorage=localStorage;
            this._settingsJSON=current;
            if(current!==null) loaded = readStoredWorkspace(current);
            if(!loaded) {
                for(const key of LEGACY_STORE_KEYS) {
                    const legacy = localStorage.getItem(key);
                    if(!legacy) continue;
                    const parsed = readStoredWorkspace(legacy);
                    if(parsed && Array.isArray(parsed.docs)) {
                        loaded = parsed;
                        this.migratedFrom = key;
                        break;
                    }
                }
            }
        } catch(e) {
            this.lastSaveError = `读取本地工作区失败：${e.message}`;
            this.loadFailed = true;
        }
        if(loaded && Array.isArray(loaded.docs)) this.state = Object.assign({}, this.state, loaded);
        this.state.schemaVersion = WORKSPACE_SCHEMA_VERSION;
        if(!Array.isArray(this.state.docs)) this.state.docs = [];
        if(!Array.isArray(this.state.projects)) this.state.projects = [];
        if(!COPY_FORMATS.includes(this.state.copyFormat)) this.state.copyFormat = 'default';
        if(typeof this.state.copyWithHeaders !== 'boolean') this.state.copyWithHeaders = true;
        if(typeof this.state.spreadsheetSafe !== 'boolean') this.state.spreadsheetSafe = true;
        if(typeof this.state.persistRaw !== 'boolean') this.state.persistRaw = true;
        if(!Number.isFinite(this.state.nextAnalysisSeq) || this.state.nextAnalysisSeq < 1) this.state.nextAnalysisSeq = 1;
        this.state.nextAnalysisSeq = Math.max(this.state.nextAnalysisSeq, this.getMaxAnalysisNumber() + 1);
        if(!loaded && this.state.projects.length===0) {
            if(this.loadFailed) {
                const card = this.normalizeDoc({ id:this.generateDocId(), title:'Analysis 1', raw:'', visible:true, ui:{} }, 0);
                this.state.docs.push(card);
                this.state.projects.push({ id:this.generateProjectId(), title:'Analysis 1', cardIds:[card.id], activeCardId:card.id, enabledViews:[], views:[] });
                this.state.activeProjectId = this.state.projects[0].id;
            } else this.addProject();
        }
        const seenIds = new Set();
        this.state.docs.forEach((d, idx) => {
            this.normalizeDoc(d, idx);
            if(seenIds.has(d.id)) d.id = this.generateDocId();
            seenIds.add(d.id);
        });
        const seenProjectIds = new Set();
        this.state.projects.forEach(project => {
            if(!project.id || seenProjectIds.has(project.id)) project.id = this.generateDocId();
            seenProjectIds.add(project.id);
            if(!Array.isArray(project.cardIds)) project.cardIds = [];
            project.cardIds = project.cardIds.filter(id => this.state.docs.some(d => d.id === id));
            const orphans = this.state.docs.filter(d => !this.state.projects.some(p => Array.isArray(p.cardIds) && p.cardIds.includes(d.id)));
            if(project === this.state.projects[0]) {
                orphans.forEach(orphan => { if(!project.cardIds.includes(orphan.id)) project.cardIds.push(orphan.id); });
            }
            if(!project.cardIds.includes(project.activeCardId)) project.activeCardId = project.cardIds[0] || null;
            if(!Array.isArray(project.enabledViews)) project.enabledViews = [];
            if(!Array.isArray(project.views)) project.views = [];
        });
        this.state.nextAnalysisSeq = Math.max(this.state.nextAnalysisSeq, this.getMaxAnalysisNumber() + 1);
        if(!this.state.projects.some(p => p.id === this.state.activeProjectId)) this.state.activeProjectId = this.state.projects[0]?.id || null;
        if(this.state.projects.length === 0) this.state.nextAnalysisSeq = 1;
        this.applyTheme();
        if(this.loadFailed) this.notifyStorage(false, this.lastSaveError);
        else if(loaded && loaded.rawExternal) {
            this._storageTouched=true;
            const revision=this.revision;
            const recovery=this._rawRecovery=Symbol();
            this.restoring=true;this.loadFailed=true;
            delete this.state.rawExternal;
            this.notifyStorage(false,'正在恢复完整原文…');
            this.restorePromise=BackgroundService.storage('loadWorkspace',{key:loaded.rawExternal}).then(payload=>{
                if(this._rawRecovery!==recovery)return false;
                if(this.revision!==revision)throw new Error('恢复期间已有新输入；当前输入已保留，请备份后重新打开恢复旧工作区');
                // Only source identity and raw text belong to this snapshot.
                // Released snapshots also held obsolete UI; its correction
                // count must not prevent recovery of the latest small settings.
                if(!payload || !Array.isArray(payload.docs))throw new Error('大原文快照结构无效，请恢复备份');
                payload=migrateWorkspacePayload({schemaVersion:payload.schemaVersion,docs:payload.docs.map(doc=>({id:doc?.id,sourceRevision:doc?.sourceRevision,raw:doc?.raw}))});
                if(!this.isSafePayload(payload) || !Array.isArray(payload.docs))throw new Error('大原文快照结构无效，请恢复备份');
                if(payload.docs.length!==loaded.docs.length)throw new Error('原文快照与工作区不匹配');
                const rawDocs=new Map(payload.docs.map(doc=>[doc.id,doc]));
                if(rawDocs.size!==payload.docs.length)throw new Error('原文快照包含重复页签');
                if(payload.docs.some(doc=>typeof doc.raw!=='string') || payload.docs.reduce((sum,doc)=>sum+doc.raw.length*2,0)>MAX_WORKSPACE_BYTES)throw new Error('原文快照超过保存预算或结构无效');
                const restored={...loaded,docs:loaded.docs.map(doc=>{
                    const saved=rawDocs.get(doc.id);
                    if(!saved || saved.sourceRevision!==doc.sourceRevision)throw new Error('原文快照与页签不匹配');
                    return {...doc,raw:saved.raw};
                })};
                delete restored.rawExternal;
                this.state=restored;
                this._rawSnapshot={key:loaded.rawExternal,needsCleanup:true,docs:restored.docs.map(doc=>({id:doc.id,sourceRevision:doc.sourceRevision,raw:doc.raw}))};
                this.state.docs.forEach((doc,index)=>this.normalizeDoc(doc,index));
                this._rawRecovery=null;this.restoring=false;this.loadFailed=false;this.lastSaveError=null;
                this._notify('workspace:restored',{});this._notify('state:changed',{changed:['workspace']});
                this.notifyStorage(true,'完整原文已恢复');return true;
            }).catch(error=>{
                if(this._rawRecovery!==recovery)return false;
                this.restoring=false;this.lastSaveError=`原文恢复失败：${error.message}`;
                this.notifyStorage(false,this.lastSaveError);return false;
            });
        } else {
            // A page closed during cleanup can leave an unreferenced raw
            // snapshot. Retry cleanup when reloading the committed small stub.
            if(loaded && !loaded.rawExternal && BackgroundService.canUse())this._storageTouched=true;
            if(loaded && !this.migratedFrom && JSON.stringify(this.serializeState())===this._settingsJSON) {
                this.storageBytes=this._settingsJSON.length*2;
                if(this._storageTouched) {
                    const generation=++this._saveGeneration;
                    this._withStorageWrite(generation,()=>this._pruneRawSnapshots(null,generation));
                }
            } else this.save();
        }
    },
    serializeState({omitRaw=false}={}) {
        const source={...this.state,docs:this.state.docs.map(doc=>({...doc,raw:omitRaw || this.state.persistRaw===false?'':doc.raw}))};
        delete source.rawExternal;
        const payload = JSON.parse(JSON.stringify(source));
        payload.schemaVersion = WORKSPACE_SCHEMA_VERSION;
        payload.appVersion = APP_VERSION;
        payload.cellEditKeyEncoding='dollar-v1';
        if(payload.persistRaw === false) payload.docs.forEach(doc => { doc.raw = ''; });
        return payload;
    },
    notifyStorage(ok, message='') {
        if(typeof document === 'undefined' || typeof document.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('ota:storage', { detail:{ ok, message, bytes:this.storageBytes, savedAt:this.state.lastSavedAt } }));
    },
    _checkSettings() {
        if(this._settingsStorage===localStorage && localStorage.getItem(STORE_KEY)!==this._settingsJSON) {
            throw new Error('其他窗口已更改本地工作区。请先备份本页修改，再重新打开工作区');
        }
    },
    _publishSettings(json) {
        this._checkSettings();
        localStorage.setItem(STORE_KEY,json);
        this._settingsJSON=json;
        this.unsavedChanges=false;
    },
    _withStorageWrite(generation, operation, clear=false) {
        const execute=()=>{
            if(!clear && generation!==this._saveGeneration)return false;
            if(generation===this._saveGeneration)this.saving=false;
            if(!clear)this._checkSettings();
            return operation();
        };
        const failed=error=>{
            if(generation===this._saveGeneration) {
                this.saving=false;
                this.lastSaveError=error.message || String(error);
                this.notifyStorage(false,this.lastSaveError);
            }
            return false;
        };
        try {
            const locks=typeof window!=='undefined' && window.navigator?.locks;
            if(!locks)return execute();
            this.saving=true;
            return locks.request(STORE_KEY,async()=>{
                try {
                    const result=await execute();
                    // A second window may publish a snapshot as soon as the lock is released.
                    await this.cleanupPromise;
                    return result;
                } finally { if(generation===this._saveGeneration)this.saving=false; }
            }).catch(failed);
        } catch(error) {return failed(error);}
    },
    _pruneRawSnapshots(keep,generation) {
        this.cleaning=true;
        this.notifyStorage(false,keep?'完整原文已保存，正在清理旧快照…':'配置已保存，正在清理旧原文…');
        this.cleanupPromise=BackgroundService.storage('pruneWorkspace',{prefix:`${STORE_KEY}:`,keep}).then(()=>{
            if(generation!==this._saveGeneration)return false;
            this.cleaning=false;this._storageTouched=!!keep;
            if(keep && this._rawSnapshot?.key===keep)this._rawSnapshot.needsCleanup=false;
            this.notifyStorage(true,keep?'完整原文已保存到此设备':'原文已从设备存储移除，当前会话原文仍保留');
            return true;
        }).catch(error=>{
            if(generation===this._saveGeneration) {
                this.cleaning=false;
                this.lastSaveError=`${keep?'完整原文已保存，但':''}旧原文快照清理失败：${error.message || error}`;
                this.notifyStorage(false,this.lastSaveError);
            }
            return false;
        });
        return this.cleanupPromise;
    },
    save() {
        clearTimeout(this.saveTimer);this.saveTimer=null;
        this.unsavedChanges=true;
        const generation=++this._saveGeneration;
        // This attempt supersedes earlier completion handlers, including when
        // it fails before starting I/O. No older job can own the status now.
        this.saving=false;this.cleaning=false;
        if(this.loadFailed) {
            this.notifyStorage(false, this.lastSaveError || '本地工作区读取失败；请先备份或清除损坏的数据');
            return false;
        }
        const result=this._withStorageWrite(generation,()=>this._saveWorkspace(generation));
        this.savePromise = result && typeof result.then==='function' ? result : null;
        return result;
    },
    async waitForSave() {
        // A newer snapshot includes the view change and may supersede its initial write.
        let pending;
        do {
            pending = this.savePromise;
            if(pending) await pending;
        } while(pending !== this.savePromise);
        return !this.unsavedChanges;
    },
    _saveWorkspace(generation) {
        const rawBytes=this.state.docs.reduce((sum,doc)=>sum+(doc.raw || '').length*2,0);
        if(this.state.persistRaw!==false && rawBytes>BackgroundService.THRESHOLD*2) {
            if(rawBytes>MAX_WORKSPACE_BYTES) {this.lastSaveError='工作区原文超过 256 MiB 保存预算；请导出备份或拆分页签';this.notifyStorage(false,this.lastSaveError);return false;}
            const metadata=this.serializeState({omitRaw:true});
            const previous=this._rawSnapshot;
            if(previous && previous.docs.length===this.state.docs.length && previous.docs.every(saved=>this.state.docs.some(doc=>doc.id===saved.id && doc.sourceRevision===saved.sourceRevision && doc.raw===saved.raw))) {
                try {
                    const stub={...metadata,lastSavedAt:new Date().toISOString(),rawExternal:previous.key};
                    const json=JSON.stringify(stub);this._publishSettings(json);
                    this.state.lastSavedAt=stub.lastSavedAt;this.storageBytes=json.length*2+rawBytes;this.lastSaveError=null;
                    if(previous.needsCleanup)this._pruneRawSnapshots(previous.key,generation);
                    else this.notifyStorage(true,'工作区已保存，完整原文快照已复用');
                    return true;
                } catch(error){this.lastSaveError=`工作区设置保存失败：${error.message}`;this.notifyStorage(false,this.lastSaveError);return false;}
            }
            const snapshot={schemaVersion:WORKSPACE_SCHEMA_VERSION,docs:this.state.docs.map(doc=>({id:doc.id,sourceRevision:doc.sourceRevision,raw:doc.raw || ''}))};
            snapshot.lastSavedAt=new Date().toISOString();
            const key=`${STORE_KEY}:${Date.now()}:${generation}:${Math.random().toString(36).slice(2)}`;
            // An in-flight replacement may become an orphan if the user
            // returns to this committed snapshot before it finishes.
            if(previous)previous.needsCleanup=true;
            this._storageTouched=true;this.cleaning=false;
            this.saving=true;this.notifyStorage(false,'正在保存完整原文…');
            const pending=BackgroundService.storage('saveWorkspace',{key,workspace:snapshot}).then(()=>{
                if(generation!==this._saveGeneration)return false;
                const stub={...metadata,lastSavedAt:snapshot.lastSavedAt,rawExternal:key};
                const json=JSON.stringify(stub);
                this._publishSettings(json);
                this._rawSnapshot={key,needsCleanup:true,docs:snapshot.docs.map(doc=>({id:doc.id,sourceRevision:doc.sourceRevision,raw:doc.raw}))};
                this.state.lastSavedAt=snapshot.lastSavedAt;
                this.storageBytes=json.length*2+rawBytes;this.lastSaveError=null;this.saving=false;
                if(this.migratedFrom)localStorage.removeItem(this.migratedFrom);
                this.migratedFrom=null;
                this.notifyStorage(true,'完整原文已保存到此设备');
                this._notify('workspace:saved',{bytes:this.storageBytes,savedAt:this.state.lastSavedAt});
                this._pruneRawSnapshots(key,generation);
                return true;
            }).catch(error=>{
                if(generation!==this._saveGeneration)return false;
                this.saving=false;this.lastSaveError=`大原文保存失败：${error.message || error}；当前数据仍保留，请导出备份`;
                this.notifyStorage(false,this.lastSaveError);this._notify('workspace:saveFailed',{error:this.lastSaveError});return false;
            });
            return pending;
        }
        try {
            this.saving=false;this._rawSnapshot=null;
            this.state.schemaVersion = WORKSPACE_SCHEMA_VERSION;
            const savedAt = new Date().toISOString();
            const json = JSON.stringify({...this.serializeState(),lastSavedAt:savedAt});
            this._publishSettings(json);
            this.state.lastSavedAt = savedAt;
            this.storageBytes = json.length * 2;
            this.lastSaveError = null;
            if(this.migratedFrom && typeof localStorage.removeItem === 'function') {
                localStorage.removeItem(this.migratedFrom);
                this.migratedFrom = null;
            }
            if(this._storageTouched) {
                return this._pruneRawSnapshots(null,generation);
            }
            this.notifyStorage(true, this.state.persistRaw === false ? '规则已保存，原始数据仅保留在本次会话' : '工作区已保存到此设备');
            return true;
        } catch(e) {
            this.lastSaveError = e && e.name === 'QuotaExceededError'
                ? '本地存储空间不足；当前页面数据仍在，请立即备份工作区或关闭原始数据持久化。'
                : `本地保存失败：${e.message || e}`;
            this.notifyStorage(false, this.lastSaveError);
            return false;
        }
    },
    scheduleSave(delay=320) {
        if(typeof setTimeout !== 'function') return this.save();
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => {this.saveTimer=null;this.save();}, delay);
        return true;
    },
    clearLocalData() {
        this.clearCardRemoval();
        clearTimeout(this.saveTimer);this.saveTimer=null;
        const generation=++this._saveGeneration;this.saving=false;this.cleaning=false;this._rawSnapshot=null;
        return this._withStorageWrite(generation,()=>{
            if(typeof localStorage.removeItem === 'function') {
                localStorage.removeItem(STORE_KEY);
                this._settingsJSON=null;
                LEGACY_STORE_KEYS.forEach(key => localStorage.removeItem(key));
                localStorage.removeItem('v16_4_inputHeight');
            }
            this._rawRecovery=null;
            this.restoring=false;
            this.loadFailed = false;
            this.unsavedChanges=false;
            this.lastSaveError = null;
            if(BackgroundService.canUse() || this._storageTouched) {
                return this._pruneRawSnapshots(null,generation);
            }
            return true;
        },true);
    },
    isSafePayload(value, depth=0) {
        if(depth > 12) return false;
        if(value === null || ['string','number','boolean'].includes(typeof value)) return true;
        if(Array.isArray(value)) return value.length <= 10000 && value.every(item => this.isSafePayload(item, depth + 1));
        if(typeof value !== 'object') return false;
        const keys = Object.keys(value);
        if(keys.some(key => ['__proto__','prototype','constructor'].includes(key))) return false;
        return keys.length <= 2000 && keys.every(key => this.isSafePayload(value[key], depth + 1));
    },
    importWorkspace(payload, merge=false) {
        if(this.restoring || (merge && this.loadFailed))throw new Error('当前工作区尚未完整恢复，请重新打开恢复原文，或使用完整备份替换');
        if(!payload || typeof payload !== 'object' || !this.isSafePayload(payload)) throw new Error('工作区文件包含不安全或过深的数据结构');
        if(!['ota-workspace','table-tool-tabs'].includes(payload.kind)) throw new Error('不是受支持的工作区文件');
        if(!Array.isArray(payload.docs) || payload.docs.some(doc=>!doc || typeof doc!=='object' || Array.isArray(doc))) throw new Error('工作区卡片数量无效');
        if(payload.rawExternal)throw new Error('工作区只含本地快照引用，请选择包含完整原文的备份');
        payload = migrateWorkspacePayload(payload);
        if(!Array.isArray(payload.docs) || payload.docs.length > 100) throw new Error('工作区卡片数量无效');
        const projects = Array.isArray(payload.projects) ? payload.projects
            : payload.docs.length ? [{ title:null, cardIds: payload.docs.map(d => d && d.id).filter(Boolean), enabledViews:[], views:[] }] : [];
        if(projects.length > 100) throw new Error('工作区超过 100 个工程或卡片预算');
        const newCards = [];
        const newProjects = [];
        const remaining = new Map(payload.docs.map(doc => [doc?.id,doc]));
        if(remaining.size!==payload.docs.length)throw new Error('工作区包含重复的卡片标识');
        for(const project of projects) {
            if(!project || !Array.isArray(project.cardIds)) throw new Error('工作区工程结构无效');
            const importedProject = { id:this.generateProjectId(),
                title: this.makeUniqueTitle(typeof project.title === 'string' && project.title ? project.title : 'Analysis', null,
                    (merge ? this.state.projects : []).concat(newProjects)),
                cardIds:[], activeCardId:null,
                enabledViews:Array.isArray(project.enabledViews) ? project.enabledViews.slice() : [],
                views:Array.isArray(project.views) ? project.views.slice() : [] };
            const cardIds = new Map();
            for(const id of project.cardIds) {
                const doc=remaining.get(id);
                if(!doc)throw new Error('工作区工程引用了缺失或重复的卡片');
                remaining.delete(id);
                if(doc.raw != null && typeof doc.raw!=='string')throw new Error('工作区卡片原文无效');
                const raw = typeof doc.raw === 'string' ? doc.raw : '';
                if(raw.length * 2 > MAX_IMPORT_BYTES) throw new Error(`卡片“${doc.title || ''}”的数据超过 128 MiB 限制`);
                const card = { id:this.generateDocId(),
                    title: typeof doc.title === 'string' && doc.title ? doc.title : '数据段',
                    raw, visible: doc.visible !== false, exportTitleFromProject:doc.exportTitleFromProject === true,
                    sourceRevision:Number.isInteger(doc.sourceRevision) && doc.sourceRevision >= 0 ? doc.sourceRevision : undefined,
                    lastParse:null,
                    ui:(doc.ui && typeof doc.ui === 'object') ? doc.ui : {} };
                newCards.push(card);
                importedProject.cardIds.push(card.id);
                cardIds.set(id,card.id);
            }
            importedProject.views = remapViewCards(importedProject.views,cardIds);
            importedProject.activeCardId = importedProject.cardIds[0] || null;
            newProjects.push(importedProject);
        }
        if(remaining.size) throw new Error('工作区包含未归属工程的卡片');
        const baseProjects = merge ? this.state.projects.slice() : [];
        const baseCards = merge ? this.state.docs.slice() : [];
        const nextProjects = baseProjects.concat(newProjects);
        const nextCards = baseCards.concat(newCards);
        if(nextProjects.length > 100 || nextCards.length > 100) throw new Error('工作区超过 100 个工程或卡片预算');
        if(nextCards.reduce((sum,doc)=>sum+(doc.raw || '').length*2,0) > MAX_WORKSPACE_BYTES) throw new Error('工作区原文超过 256 MiB 保存预算');
        this.clearCardRemoval();
        this.state.projects = nextProjects;
        this.state.docs = nextCards;
        this.state.docs.forEach((doc, idx) => this.normalizeDoc(doc, idx));
        this.state.activeProjectId = newProjects[0]?.id || (merge ? this.state.activeProjectId : null);
        this.state.nextAnalysisSeq = nextProjects.length ? Math.max(this.state.nextAnalysisSeq || 1, this.getMaxAnalysisNumber() + 1) : 1;
        this.loadFailed = false;
        this._rawRecovery=null;
        this.save();
        return newCards.length;
    },
    createDefaultUI() {
        return { displayTables:null, enabledViews:null, targetTable:"", rules:{}, columnFilters:{}, collapsedTables:{}, previewModes:{}, tablePages:{}, previewTable:"", pageSize:100, cellEdits:{}, sidebarTab:"data", importFormat:"auto", importHeaderMode:"auto", autoParse:true, exportOnlyChecked:false, exportCols:'all' };
    },
    normalizeDoc(doc, idx=0) {
        if(!doc.id) doc.id = this.generateDocId();
        if(!doc.title) doc.title = this.makeUniqueTitle(`Analysis ${idx + 1}`, doc.id);
        if(doc.raw === undefined || doc.raw === null) doc.raw = "";
        const hasKnownSourceRevision = Number.isInteger(doc.sourceRevision) && doc.sourceRevision >= 0;
        if(!hasKnownSourceRevision) {
            doc.sourceRevision = 0;
            // Backups created before sourceRevision cannot prove that row-index
            // edits belong to the current raw source; discard only that unsafe overlay.
            if(doc.ui && doc.ui.cellEdits) doc.ui.cellEdits = {};
        }
        if(doc.lastParse === undefined || !doc.lastParse || doc.lastParse.sourceRevision !== doc.sourceRevision) doc.lastParse = null;
        const defaults = this.createDefaultUI();
        doc.ui = Object.assign(defaults, doc.ui || {});
        if(Object.hasOwn(doc.ui,'tableSorts')) delete doc.ui.tableSorts;
        if(!doc.ui.rules) doc.ui.rules = {};
        if(!doc.ui.columnFilters) doc.ui.columnFilters = {};
        if(!doc.ui.collapsedTables) doc.ui.collapsedTables = {};
        if(!doc.ui.previewModes) doc.ui.previewModes = {};
        if(!doc.ui.tablePages) doc.ui.tablePages = {};
        if(!doc.ui.cellEdits) doc.ui.cellEdits = {};
        if(![50,100,250,500].includes(Number(doc.ui.pageSize))) doc.ui.pageSize = 100;
        if(!doc.ui.sidebarTab) doc.ui.sidebarTab = 'data';
        if(!doc.ui.importFormat) doc.ui.importFormat = 'auto';
        if(!doc.ui.importHeaderMode) doc.ui.importHeaderMode = 'auto';
        if(typeof doc.ui.autoParse !== 'boolean') doc.ui.autoParse = true;
        return doc;
    },
    generateDocId() {
        let id;
        do {
            id = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        } while(this.state.docs.some(d => d.id === id));
        return id;
    },
    generateProjectId() {
        let id;
        do {
            id = `prj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        } while(this.state.projects.some(p => p.id === id));
        return id;
    },
    getAnalysisNumber(title='') {
        const m = String(title || '').trim().match(/^Analysis\s+(\d+)$/i);
        return m ? parseInt(m[1], 10) : 0;
    },
    getMaxAnalysisNumber() {
        return Math.max(0, ...[...(this.state.projects || []), ...(this.state.docs || [])].map(item => this.getAnalysisNumber(item && item.title)));
    },
    makeUniqueTitle(title, excludeId=null, items=this.state.docs || []) {
        const clean = String(title || 'Analysis').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Analysis';
        const used = new Set(items.filter(item => item.id !== excludeId).map(item => String(item.title || '').trim()));
        const trimWithSuffix = (base, suffix='') => (base.slice(0, Math.max(1, 40 - suffix.length)) + suffix).trim();
        const base = trimWithSuffix(clean);
        if(!used.has(base)) return base;
        let i = 2;
        let suffix = ` (${i})`;
        let next = trimWithSuffix(clean, suffix);
        while(used.has(next)) {
            suffix = ` (${++i})`;
            next = trimWithSuffix(clean, suffix);
        }
        return next;
    },
    nextDocTitle() {
        const n = Math.max(this.state.nextAnalysisSeq || 1, this.getMaxAnalysisNumber() + 1);
        this.state.nextAnalysisSeq = n + 1;
        return this.makeUniqueTitle(`Analysis ${n}`, null, this.state.projects);
    },
    addProject(initial={}) {
        const title = initial.title ? this.makeUniqueTitle(initial.title, null, this.state.projects) : this.nextDocTitle();
        const project = { id:this.generateProjectId(), title, cardIds:[], activeCardId:null,
            enabledViews:Array.isArray(initial.enabledViews) ? initial.enabledViews.slice() : [],
            views:Array.isArray(initial.views) ? JSON.parse(JSON.stringify(initial.views)) : [] };
        this.state.projects.push(project);
        this.state.activeProjectId = project.id;
        const card = this.addCard(initial, project.id);
        if(!card) { this.state.projects.pop(); this.state.activeProjectId = this.state.projects[0] && this.state.projects[0].id; return null; }
        return project;
    },
    addCard(initial={}, projectId=this.state.activeProjectId) {
        const project = this.getProject(projectId);
        if(!project) return null;
        // 所有默认卡片使用同一规则；沿用工作区内唯一命名，不重写历史标题。
        const sequence = Math.max(0, ...this.state.docs.map(card => Number(/^数据段 (\d+)$/.exec(card.title || '')?.[1]) || 0)) + 1;
        const base = typeof initial.title === 'string' && initial.title ? initial.title : `数据段 ${sequence}`;
        const title = this.makeUniqueTitle(base);
        const card = this.normalizeDoc(Object.assign({ id:this.generateDocId(), title, raw:"", visible:true }, initial,
            { title, exportTitleFromProject:project.cardIds.length === 0 && !initial.title }), this.state.docs.length);
        this.state.docs.push(card);
        project.cardIds.push(card.id);
        project.activeCardId = card.id;
        this.state.activeProjectId = project.id;
        this.save();
        return card;
    },
    removeCard(id) {
        const project = this.ensureProjects().find(p => p.cardIds.includes(id));
        if(!project) return false;
        const idx = this.state.docs.findIndex(d=>d.id===id);
        if(idx < 0) return false;
        this.clearCardRemoval();
        this._cardRemoval = {card:this.state.docs[idx], project, index:project.cardIds.indexOf(id), docIndex:idx, expiresAt:Date.now()+15000};
        this._cardRemovalTimer = setTimeout(() => this.clearCardRemoval(), 15000);
        this._cardRemovalTimer.unref?.();
        this.state.docs.splice(idx,1);
        project.cardIds = project.cardIds.filter(cid => cid !== id);
        if(project.activeCardId===id) project.activeCardId = project.cardIds[0] || null;
        this.save();
        return true;
    },
    /** One bounded, session-only recovery slot. Backups and local saves contain only state. */
    clearCardRemoval() {
        clearTimeout(this._cardRemovalTimer);
        this._cardRemovalTimer = null;
        if(!this._cardRemoval) return;
        this._cardRemoval = null;
        this._notify('card:undoChanged', {});
    },
    getCardRemoval() {
        const saved = this._cardRemoval;
        if(!saved) return null;
        if(Date.now() >= saved.expiresAt || !this.state.projects.includes(saved.project) || this.getCard(saved.card.id)) {
            this.clearCardRemoval();
            return null;
        }
        return {id:saved.card.id, title:saved.card.title, projectId:saved.project.id, expiresAt:saved.expiresAt};
    },
    undoCardRemoval() {
        if(!this.getCardRemoval()) return false;
        const {card, project, index, docIndex} = this._cardRemoval;
        if(this.state.docs.reduce((sum,doc)=>sum+(doc.raw || '').length*2,0)+(card.raw || '').length*2 > MAX_WORKSPACE_BYTES) {
            throw new Error('无法撤销：工作区原文超过 256 MiB，请先导出或移除其他数据');
        }
        this.clearCardRemoval();
        card.title = this.makeUniqueTitle(card.title);
        this.state.docs.splice(Math.min(docIndex, this.state.docs.length), 0, card);
        project.cardIds.splice(Math.min(index, project.cardIds.length), 0, card.id);
        project.activeCardId = card.id;
        this.state.activeProjectId = project.id;
        this.save();
        return card;
    },
    duplicateCard(id) {
        const source = this.getCard(id);
        if(!source) return null;
        const project = this.ensureProjects().find(p => p.cardIds.includes(id));
        const copy = JSON.parse(JSON.stringify(source));
        copy.id = this.generateDocId();
        copy.title = this.makeUniqueTitle(`${source.title || '数据段'} (副本)`, copy.id);
        copy.exportTitleFromProject = false;
        // Clear cell edits — they reference row indices that may not apply to the new context
        if(copy.ui && copy.ui.cellEdits) copy.ui.cellEdits = {};
        this.state.docs.push(copy);
        if(project) { project.cardIds.push(copy.id); project.activeCardId = copy.id; }
        this.save();
        return copy;
    },
    renameCard(id, title) {
        const card = this.state.docs.find(d => d.id === id);
        if(!card) return false;
        const next = String(title ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        if(!next) return false;
        card.title = this.makeUniqueTitle(next, id);
        card.exportTitleFromProject = false;
        this.save();
        return true;
    },
    moveCard(sourceId, targetId, place='before') {
        if(!sourceId || !targetId || sourceId === targetId) return false;
        const project = this.state.projects.find(p => p.cardIds.includes(sourceId));
        if(!project || !project.cardIds.includes(targetId)) return false;
        const from = project.cardIds.indexOf(sourceId);
        const [cardId] = project.cardIds.splice(from, 1);
        let to = project.cardIds.indexOf(targetId);
        if(to < 0) { project.cardIds.splice(from, 0, cardId); return false; }
        if(place === 'after') to += 1;
        project.cardIds.splice(to, 0, cardId);
        this.save();
        return true;
    },
    setCardVisible(id, visible=true) {
        const card = this.state.docs.find(d => d.id === id);
        if(!card) return false;
        card.visible = visible !== false;
        this.save();
        return true;
    },
    removeProject(id) {
        id = this.resolveProjectId(id);
        if(!id) return false;
        const idx = this.state.projects.findIndex(p=>p.id===id);
        if(idx < 0) return false;
        const project = this.state.projects[idx];
        if(this._cardRemoval?.project === project) this.clearCardRemoval();
        this.state.projects.splice(idx,1);
        this.state.docs = this.state.docs.filter(d => !project.cardIds.includes(d.id));
        if(this.state.activeProjectId===id) this.state.activeProjectId = this.state.projects[Math.max(0,idx-1)]?.id ?? null;
        if(this.state.projects.length === 0) this.state.nextAnalysisSeq = 1;
        this.save();
        return true;
    },
    duplicateProject(id) {
        id = this.resolveProjectId(id);
        const source = this.getProject(id);
        if(!source) return null;
        const project = { id:this.generateProjectId(), title:this.makeUniqueTitle(`${source.title || 'Analysis'} (副本)`, null, this.state.projects), cardIds:[], activeCardId:null,
            enabledViews:(source.enabledViews || []).slice(), views:JSON.parse(JSON.stringify(source.views || [])) };
        this.state.projects.push(project);
        this.state.activeProjectId = project.id;
        const cardIds = new Map();
        for(const cardId of source.cardIds) {
            const sourceCard = this.getCard(cardId);
            if(!sourceCard) continue;
            const copy = JSON.parse(JSON.stringify(sourceCard));
            copy.id = this.generateDocId();
            copy.title = this.makeUniqueTitle(`${sourceCard.title || '数据段'} (副本)`, copy.id);
            copy.exportTitleFromProject = false;
            if(copy.ui && copy.ui.cellEdits) copy.ui.cellEdits = {};
            this.state.docs.push(copy);
            project.cardIds.push(copy.id);
            cardIds.set(cardId,copy.id);
        }
        project.views = remapViewCards(project.views,cardIds);
        project.activeCardId = project.cardIds[0] || null;
        this.save();
        return project;
    },
    /** 工程 id 或卡片 id → 工程 id（旧调用方传页签/文档 id 的兼容） */
    resolveProjectId(id) {
        if(!id) return null;
        this.ensureProjects();
        if(this.state.projects.some(p => p.id === id)) return id;
        const project = this.state.projects.find(p => p.cardIds.includes(id));
        return project ? project.id : null;
    },
    renameProject(id, title) {
        const projectId = this.resolveProjectId(id);
        const project = this.state.projects.find(p => p.id === projectId);
        if(!project) return false;
        const next = String(title ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        if(!next) return false;
        const previousTitle = project.title;
        project.title = this.makeUniqueTitle(next, project.id, this.state.projects);
        // 仅保留旧版同名主卡的联动；新的数据段命名和用户自定义卡名不受影响。
        if(project.cardIds.length === 1) {
            const card = this.state.docs.find(d => d.id === project.cardIds[0]);
            if(card?.title === previousTitle && card.exportTitleFromProject !== true) card.title = this.makeUniqueTitle(next, card.id);
        }
        this.save();
        return true;
    },
    moveProject(sourceId, targetId, place='before') {
        sourceId = this.resolveProjectId(sourceId);
        targetId = this.resolveProjectId(targetId);
        if(!sourceId || !targetId || sourceId === targetId) return false;
        const from = this.state.projects.findIndex(p => p.id === sourceId);
        if(from < 0) return false;
        const [project] = this.state.projects.splice(from, 1);
        let to = this.state.projects.findIndex(p => p.id === targetId);
        if(to < 0) { this.state.projects.splice(from, 0, project); return false; }
        if(place === 'after') to += 1;
        this.state.projects.splice(to, 0, project);
        this.save();
        return true;
    },
    curr() {
        if(!Array.isArray(this.state.docs)) this.state.docs = [];
        if(!Array.isArray(this.state.projects)) this.state.projects = [];
        const project = this.getActiveProject();
        if(!project) return null;
        const card = this.state.docs.find(d=>d.id===project.activeCardId) || this.state.docs.find(d => project.cardIds.includes(d.id));
        return card ? this.normalizeDoc(card, this.state.docs.indexOf(card)) : null;
    },
    updateUI(k, v) {
        const card = this.curr();
        if(!card) return false;
        card.ui[k]=v; this.scheduleSave();
    },
    updateRule(table, field, value) {
        const card = this.curr();
        if(!card) return false;
        const ui = card.ui; if(!ui.rules[table]) ui.rules[table] = {}; ui.rules[table][field] = value; this.scheduleSave();
    },
    clearCellEdits() {
        const card = this.curr();
        if(!card) return false;
        const ui = card.ui;
        const edits = ui.cellEdits && typeof ui.cellEdits === 'object' ? ui.cellEdits : {};
        const hadEdits = Object.keys(edits).length > 0;
        ui.cellEdits = {};
        if(hadEdits) this.scheduleSave();
        return hadEdits;
    },
    setCopyFormat(format='default') {
        this.state.copyFormat = COPY_FORMATS.includes(format) ? format : 'default';
        this.save();
    },
    setCopyWithHeaders(enabled=true) {
        this.state.copyWithHeaders = enabled !== false;
        this.save();
    },
    setPersistRaw(enabled=true) {
        this.state.persistRaw = enabled !== false;
        this.save();
    },
    setSpreadsheetSafe(enabled=true) {
        this.state.spreadsheetSafe = enabled !== false;
        this.save();
    },
    toggleTheme() { this.state.theme = this.state.theme==='light'?'dark':'light'; this.applyTheme(); this.save(); },
    applyTheme() { document.documentElement.setAttribute('data-theme', this.state.theme); },

    // ── Command / event protocol ──

    /**
     * Subscribe to state-change events.
     * @param {(event: string, payload: any) => void} fn
     * @returns {() => void} unsubscribe function
     */
    onChange(fn) {
        if (!this._listeners) this._listeners = new Set();
        this._listeners.add(fn);
        return () => { if (this._listeners) this._listeners.delete(fn); };
    },

    /**
     * Emit a state-change event to all listeners (batched async).
     * Multiple calls within the same synchronous block are coalesced:
     * all queued events are delivered together in one async tick.
     *
     * Falls back to synchronous delivery when setTimeout is unavailable.
     */
    _notify(event, payload) {
        if(event === 'state:changed') {
            this.revision += 1;
            // 只读查表，不触发 ensureProjects 的惰性构建（事件派发期间不改状态）
            const projects = this.state.projects || [];
            const active = projects.find(p => p.id === this.state.activeProjectId) || projects[0];
            payload = Object.assign({ revision:this.revision, activeProjectId:this.state.activeProjectId, activeCardId: active && active.activeCardId }, payload || {});
            const changed = payload.changed || [];
            if(changed.includes('views')) this.viewRevision += 1;
            if(changed.includes('views') || changed.includes('query') || changed.includes('ui') || changed.includes('dataset')) this.queryRevision += 1;
            payload.viewRevision = this.viewRevision;
            payload.queryRevision = this.queryRevision;
        }
        if (!this._listeners || this._listeners.size === 0) return;
        if (!this._notifyQueue) this._notifyQueue = [];
        this._notifyQueue.push({ event, payload });

        if (typeof setTimeout === 'function') {
            if (this._notifyTimer === null) {
                this._notifyTimer = setTimeout(() => {
                    this._notifyTimer = null;
                    const queue = this._notifyQueue;
                    this._notifyQueue = null;
                    if (!queue || !this._listeners) return;
                    queue.forEach(({ event: evt, payload: pl }) => {
                        this._listeners.forEach(fn => {
                            try { fn(evt, pl); } catch (e) { /* swallow */ }
                        });
                    });
                }, 0);
            }
        } else {
            // Synchronous fallback (Node tests without setTimeout)
            const queue = this._notifyQueue;
            this._notifyQueue = null;
            if (!queue || !this._listeners) return;
            queue.forEach(({ event: evt, payload: pl }) => {
                this._listeners.forEach(fn => {
                    try { fn(evt, pl); } catch (e) { /* swallow */ }
                });
            });
        }
    },

    /**
     * Execute a state transition. This is the canonical entry-point for all
     * state-changing operations from the UI layer.
     *
     * Existing convenience methods (addDoc, updateUI, etc.) remain available
     * and will gradually delegate here.
     *
     * @param {string} action  Command name (e.g. 'tab:create')
     * @param {any}     payload Command-specific data
     * @returns Result of the transition (varies by action)
     */
    transition(action, payload) {
        switch (action) {
            // ── 工程（页签升级） ──
            case 'project:create': case 'tab:create': {
                const previousId = this.state.activeProjectId;
                const project = this.addProject(payload || {});
                if(!project) return null;
                this._notify('project:created', { id:project.id, previousActiveId:previousId, activeProjectId:project.id, activeChanged:previousId !== project.id });
                this._notify('state:changed', {});
                return project;
            }
            case 'project:activate': case 'tab:activate': {
                const rawId = payload && payload.id;
                if (!rawId) return false;
                const id = this.resolveProjectId(rawId);
                if (!id) return false;
                const prev = this.state.activeProjectId;
                if (prev === id && !(payload && payload.force)) return false;
                this.state.activeProjectId = id;
                this.save();
                this._notify('project:activated', { id, previousId: prev });
                this._notify('state:changed', {});
                return true;
            }
            case 'project:remove': case 'tab:remove': {
                const previousActiveId = this.state.activeProjectId;
                const id = this.resolveProjectId(payload && payload.id);
                const cardIds = this.state.projects.find(project => project.id === id)?.cardIds.slice() || [];
                const result = this.removeProject(id);
                if (result === true) {
                    this._notify('project:removed', { id, cardIds, previousActiveId, activeProjectId:this.state.activeProjectId, activeChanged:previousActiveId !== this.state.activeProjectId });
                    this._notify('state:changed', {});
                }
                return result;
            }
            case 'project:duplicate': case 'tab:duplicate': {
                const id = payload && payload.id;
                if (!id) return null;
                const copy = this.duplicateProject(id);
                if (copy) {
                    this._notify('project:duplicated', { id:copy.id, sourceId:id });
                    this._notify('state:changed', {});
                }
                return copy;
            }
            case 'project:rename': case 'tab:rename': {
                const id = payload && payload.id;
                const title = payload && payload.title;
                if (!id || title === undefined || title === null) return false;
                const ok = this.renameProject(id, title);
                if (ok) {
                    this._notify('project:renamed', { id, title: this.ensureProjects().find(p => p.id === id)?.title || title });
                    this._notify('state:changed', {});
                }
                return ok;
            }
            case 'project:reorder': case 'tab:reorder': {
                const sourceId = payload && payload.sourceId;
                const targetId = payload && payload.targetId;
                const place = (payload && payload.place) || 'before';
                if (!sourceId || !targetId) return false;
                const ok = this.moveProject(sourceId, targetId, place);
                if (ok) {
                    this._notify('project:reordered', { sourceId, targetId, place });
                    this._notify('state:changed', {});
                }
                return ok;
            }

            // ── 卡片（工程内数据段） ──
            case 'card:create': {
                const projectId = payload && payload.projectId;
                const card = this.addCard(payload || {}, projectId || this.state.activeProjectId);
                if(!card) return null;
                this._notify('card:created', { id:card.id, projectId:this.getProject(projectId)?.id || this.state.activeProjectId });
                this._notify('state:changed', {});
                return card;
            }
            case 'card:activate': {
                const id = payload && payload.id;
                if (!id) return false;
                const project = this.ensureProjects().find(p => p.cardIds.includes(id));
                if (!project) return false;
                if (project.activeCardId === id) return false;
                project.activeCardId = id;
                this.state.activeProjectId = project.id;
                this.save();
                this._notify('card:activated', { id, projectId:project.id });
                this._notify('state:changed', {});
                return true;
            }
            case 'card:remove': {
                const previousActiveId = this.curr()?.id || null;
                const result = this.removeCard(payload && payload.id);
                if (result === true) {
                    const activeCardId = this.curr()?.id || null;
                    this._notify('card:removed', { id:payload.id, activeCardId, activeChanged:previousActiveId !== activeCardId });
                    this._notify('state:changed', {});
                }
                return result;
            }
            case 'card:undoRemove': {
                const card = this.undoCardRemoval();
                if(!card) return false;
                this._notify('card:restored', {id:card.id, projectId:this.state.activeProjectId});
                this._notify('state:changed', {changed:['dataset']});
                return card;
            }
            case 'card:duplicate': {
                const id = payload && payload.id;
                if (!id) return null;
                const copy = this.duplicateCard(id);
                if (copy) {
                    this._notify('card:duplicated', { id:copy.id, sourceId:id });
                    this._notify('state:changed', {});
                }
                return copy;
            }
            case 'card:rename': {
                const id = payload && payload.id;
                const title = payload && payload.title;
                if (!id || title === undefined || title === null) return false;
                const ok = this.renameCard(id, title);
                if (ok) {
                    this._notify('card:renamed', { id, title: this.state.docs.find(d => d.id === id)?.title || title });
                    this._notify('state:changed', {});
                }
                return ok;
            }
            case 'card:reorder': {
                const sourceId = payload && payload.sourceId;
                const targetId = payload && payload.targetId;
                const place = (payload && payload.place) || 'before';
                if (!sourceId || !targetId) return false;
                const ok = this.moveCard(sourceId, targetId, place);
                if (ok) {
                    this._notify('card:reordered', { sourceId, targetId, place });
                    this._notify('state:changed', {});
                }
                return ok;
            }
            case 'card:visible': {
                const id = payload && payload.id;
                if (!id) return false;
                const ok = this.setCardVisible(id, payload && payload.visible !== false);
                if (ok) {
                    this._notify('card:visibilityChanged', { id, visible:this.state.docs.find(d => d.id === id)?.visible !== false });
                    this._notify('state:changed', { changed:['query'] });
                }
                return ok;
            }

            // ── Source ──
            case 'source:changed': {
                return this.transition('source:replace', payload);
            }
            case 'source:replace': {
                // Payload: { text, docId?, format?, headerMode?, preservePaste? }
                // preservePaste is a compatibility hint for source listeners; they still
                // validate the current snapshot against the emitted text.
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                const next = payload && typeof payload.text === 'string' ? payload.text : '';
                const format = payload && typeof payload.format === 'string' ? payload.format : null;
                const headerMode = payload && typeof payload.headerMode === 'string' ? payload.headerMode : null;
                const textUnchanged = doc.raw === next;
                const changed = !textUnchanged
                    || (format !== null && doc.ui.importFormat !== format)
                    || (headerMode !== null && doc.ui.importHeaderMode !== headerMode);
                if(!changed) return doc.raw;
                doc.raw = next;
                doc.sourceRevision = (doc.sourceRevision || 0) + 1;
                doc.lastParse = null;
                doc.ui.cellEdits = {};
                resetPreviewState(doc);
                if(format !== null) doc.ui.importFormat = format || 'auto';
                if(headerMode !== null) doc.ui.importHeaderMode = headerMode || 'auto';
                // Default true when text is unchanged; allow explicit false to force clear.
                const preservePaste = payload && payload.preservePaste === false
                    ? false
                    : ((payload && payload.preservePaste === true) || textUnchanged);
                this.scheduleSave();
                this._notify('source:textChanged', {
                    docId:doc.id,
                    text:doc.raw,
                    sourceRevision:doc.sourceRevision,
                    preservePaste,
                    invalidatedEdits:true,
                });
                this._notify('state:changed', { changed:['source','cellEdits'] });
                return doc.raw;
            }

            // ── Parse ──
            case 'parse:completed': {
                // Emitted by ExtractionSession after a current parse settles, including failures.
                // Payload: { tables, elapsed, diagnostics, format }
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                const parsePayload = payload || {};
                const resultRevision = Number.isInteger(parsePayload.sourceRevision) ? parsePayload.sourceRevision : doc.sourceRevision;
                if(resultRevision !== doc.sourceRevision) {
                    this._notify('parse:stale', { docId:doc.id, sourceRevision:resultRevision, currentSourceRevision:doc.sourceRevision });
                    return false;
                }
                doc.lastParse = {
                    docId:doc.id,
                    sourceRevision:resultRevision,
                    format:parsePayload.format || null,
                    completedAt:Date.now(),
                };
                this._notify('parse:completed', Object.assign({ docId:doc.id, sourceRevision:resultRevision }, parsePayload));
                this._notify('state:changed', { changed:['dataset'] });
                return true;
            }

            // ── Generic document state ──
            case 'ui:set': {
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                const key = payload && payload.key;
                if(!key || key === 'cellEdits' || key === 'tableSorts' || key === 'valueFilters') return false;
                if(['globalFilter','columnFilters','onlyHighlighted','rules'].includes(key)) clearedFilters.delete(doc);
                if((key === 'importFormat' || key === 'importHeaderMode') && doc.ui[key] !== payload.value) resetPreviewState(doc);
                doc.ui[key] = payload.value;
                this.scheduleSave();
                this._notify('ui:changed', { docId:doc.id, key, value:doc.ui[key] });
                this._notify('state:changed', { changed:['ui'] });
                return doc.ui[key];
            }
            case 'rule:set': {
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                const table = payload && payload.table;
                const field = payload && payload.field;
                if(!table || !field) return false;
                if(!doc.ui.rules[table]) doc.ui.rules[table] = {};
                if(field==='filter') clearedFilters.delete(doc);
                doc.ui.rules[table][field] = payload.value;
                this.scheduleSave();
                this._notify('filter:changed', { scope:'table', table, field, value:payload.value });
                this._notify('state:changed', { changed:['query'] });
                return true;
            }

            // ── Filters ──
            case 'filter:value':
            case 'filter:reset':
            case 'filter:undoReset': {
                const doc=this.curr();
                if(!doc) return false;
                const ui=doc.ui, values=exactFilters.get(doc) || {};
                if(action==='filter:value') {
                    const {table,column,value,exclude}=payload;
                    const next={...values[table]};
                    if(value===undefined) delete next[column];
                    else Object.defineProperty(next,column,{value:{value:String(value),exclude:!!exclude},enumerable:true,configurable:true});
                    exactFilters.set(doc,{...values,[table]:next});
                    ui.tablePages={...ui.tablePages,[table]:1};
                } else if(action==='filter:reset') {
                    const {globalFilter,columnFilters,onlyHighlighted,tablePages}=ui;
                    const filters=Object.entries(ui.rules || {}).map(([name,r])=>[name,r.filter]);
                    clearedFilters.set(doc,{globalFilter,columnFilters,onlyHighlighted,tablePages:{...tablePages},filters,values});
                    for(const rule of Object.values(ui.rules || {})) rule.filter='';
                    Object.assign(ui,{globalFilter:'',columnFilters:{},onlyHighlighted:false,tablePages:{}});
                    exactFilters.delete(doc);
                } else {
                    const previous=clearedFilters.get(doc);
                    if(!previous) return false;
                    const {values,filters,...settings}=previous;
                    for(const [name,value] of filters) if(ui.rules[name]) ui.rules[name].filter=value;
                    exactFilters.set(doc,values);
                    Object.assign(ui,settings);
                }
                if(action!=='filter:reset') clearedFilters.delete(doc);
                this.save();
                this._notify('ui:changed',{replaced:true});
                this._notify('filter:changed',{scope:'table'});
                this._notify('state:changed',{changed:['query']});
                return true;
            }
            case 'filter:global': {
                const value = payload && payload.value ? String(payload.value) : '';
                const result = this.transition('ui:set', { key:'globalFilter', value });
                this._notify('filter:changed', { scope:'global', value });
                return result;
            }
            case 'filter:table': {
                const tableName = payload && payload.table;
                const field = payload && payload.field;
                const value = payload && payload.value ? String(payload.value) : '';
                if (!tableName || !field) return false;
                return this.transition('rule:set', { table:tableName, field, value });
            }
            case 'filter:column': {
                // Payload: { table, column, value }
                const table = payload && payload.table;
                const column = payload && payload.column;
                if (!table || !column) return false;
                const val = (payload.value || '').trim();
                const doc = this.curr();
                if(!doc) return false;
                const current = doc.ui.columnFilters || {};
                const nextFilters = JSON.parse(JSON.stringify(current));
                if(!nextFilters[table]) nextFilters[table] = {};
                if(val) nextFilters[table][column] = val;
                else delete nextFilters[table][column];
                if(Object.keys(nextFilters[table]).length === 0) delete nextFilters[table];
                this.transition('ui:set', { key:'columnFilters', value:nextFilters });
                this._notify('filter:changed', { scope: 'column', table, column, value: val });
                return true;
            }

            // ── Cell editing ──
            case 'cell:edit': {
                // UI commands address a source revision. Legacy single-card callers omit it.
                const tableName = payload && payload.table;
                const rowIdx = payload && payload.row;
                const colIdx = payload && payload.col;
                if (!tableName || !Number.isInteger(rowIdx) || rowIdx < 0 || !Number.isInteger(colIdx) || colIdx < 0) return false;
                if(!payload.docId && this.getActiveProject()?.cardIds.length > 1) return false;
                const doc = this.getCard(payload.docId);
                if(!doc) return false;
                if(payload.docId && (!this.getActiveProject()?.cardIds.includes(doc.id) ||
                    payload.sourceRevision !== doc.sourceRevision ||
                    (payload.format && payload.format !== (doc.ui.importFormat || 'auto')) ||
                    (payload.headerMode && payload.headerMode !== (doc.ui.importHeaderMode || 'auto')))) return false;
                if (!doc.ui.cellEdits) doc.ui.cellEdits = {};
                const tableKey = `$${tableName}`;
                if (!doc.ui.cellEdits[tableKey]) doc.ui.cellEdits[tableKey] = {};
                if (!doc.ui.cellEdits[tableKey][rowIdx]) doc.ui.cellEdits[tableKey][rowIdx] = {};
                const value = payload.value !== undefined ? String(payload.value) : '';
                doc.ui.cellEdits[tableKey][rowIdx][colIdx] = value;
                this.save();
                this._notify('cell:edited', { docId:doc.id, table: tableName, row: rowIdx, col: colIdx, value });
                this._notify('state:changed', {});
                return true;
            }

            // ── Filter management ──
            case 'filter:clearTable': {
                // Payload: { table }
                const table = payload && payload.table;
                if (!table) return false;
                const doc = this.curr();
                if(!doc) return false;
                const nextFilters = JSON.parse(JSON.stringify(doc.ui.columnFilters || {}));
                delete nextFilters[table];
                const values={...exactFilters.get(doc)};
                delete values[table];
                exactFilters.set(doc,values);
                this.transition('ui:set', { key:'columnFilters', value:nextFilters });
                this._notify('filter:changed', { scope: 'column', table, column: null, value: '' });
                return true;
            }

            // ── Preview ──
            case 'preview:renderRequested': {
                // Lightweight trigger — App.onChange listens for this and re-renders
                this._notify('preview:renderRequested', {});
                this._notify('state:changed', {});
                return true;
            }
            case 'preview:tableCollapse': {
                const doc = this.curr();
                if(!doc) return false;
                if (!doc.ui.collapsedTables) doc.ui.collapsedTables = {};
                doc.ui.collapsedTables[payload.table] = !doc.ui.collapsedTables[payload.table];
                this.save();
                this._notify('preview:changed', {});
                this._notify('state:changed', {});
                return true;
            }
            case 'preview:tablePage': {
                const doc = this.curr();
                if(!doc) return false;
                if (!doc.ui.tablePages) doc.ui.tablePages = {};
                doc.ui.tablePages[payload.table] = Math.max(1, Number(payload.page) || 1);
                this.save();
                this._notify('preview:changed', {});
                this._notify('state:changed', {});
                return true;
            }
            case 'preview:tableSort': {
                const doc = this.getDocument();
                const {table, field, direction, type='auto'} = payload || {};
                if(!doc || typeof table !== 'string' || !table || typeof field !== 'string') return false;
                if(field && direction !== 'asc' && direction !== 'desc') return false;
                if(field && !['auto','number','text'].includes(type)) return false;
                const sorts = previewSorts.get(doc) || new Map();
                const current = sorts.get(table);
                const unchanged = current?.field === field && current.direction === direction && current.type === type;
                if(field ? unchanged : !current) return false;
                if(field) sorts.set(table,Object.freeze({field,direction,type}));
                else sorts.delete(table);
                previewSorts.set(doc,sorts);
                if(Object.hasOwn(doc.ui.tablePages,table) && doc.ui.tablePages[table] !== 1) {
                    doc.ui.tablePages[table] = 1;
                    this.scheduleSave();
                }
                this._notify('preview:changed', {});
                this._notify('state:changed', {changed:['query']});
                return true;
            }
            case 'preview:clearSorts': {
                if(!previewSorts.delete(this.curr())) return false;
                this._notify('preview:changed', {});
                this._notify('state:changed', {changed:['query']});
                return true;
            }

            // ── UI settings ──
            case 'ui:sidebarTab': {
                this.transition('ui:set', { key:'sidebarTab', value:payload && payload.tab || 'data' });
                this._notify('ui:sidebarChanged', { tab: payload && payload.tab });
                return true;
            }
            case 'ui:autoParse': {
                if(!this.curr()) return false;
                this.transition('ui:set', { key:'autoParse', value:payload && payload.enabled !== false });
                this._notify('ui:autoParseChanged', { enabled: this.curr().ui.autoParse });
                return true;
            }
            case 'import:setFormat': {
                // Parse/UI option only — not a source content mutation.
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                const format = payload && typeof payload.format === 'string' && payload.format
                    ? payload.format
                    : 'auto';
                if(doc.ui.importFormat !== format) {
                    doc.ui.importFormat = format;
                    resetPreviewState(doc);
                    this.scheduleSave();
                    this._notify('ui:changed', { docId:doc.id, key:'importFormat', value:doc.ui.importFormat });
                    this._notify('state:changed', { changed:['ui'] });
                }
                this._notify('import:formatChanged', { format: doc.ui.importFormat });
                return true;
            }
            case 'import:setHeaderMode': {
                // Parse/UI option only — not a source content mutation.
                const doc = this.getDocument(payload && payload.docId);
                if(!doc) return false;
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                const mode = payload && typeof payload.mode === 'string' && payload.mode
                    ? payload.mode
                    : 'auto';
                if(doc.ui.importHeaderMode !== mode) {
                    doc.ui.importHeaderMode = mode;
                    resetPreviewState(doc);
                    this.scheduleSave();
                    this._notify('ui:changed', { docId:doc.id, key:'importHeaderMode', value:doc.ui.importHeaderMode });
                    this._notify('state:changed', { changed:['ui'] });
                }
                this._notify('import:headerModeChanged', { mode: doc.ui.importHeaderMode });
                return true;
            }
            case 'filter:focus': {
                // Payload: { table, columns }
                const table = payload && payload.table;
                if (!table) return false;
                this.transition('rule:set', { table, field:'focus', value:(payload && payload.columns) || [] });
                this._notify('filter:changed', { scope: 'focus', table });
                return true;
            }
            case 'ui:copyFormat': {
                this.setCopyFormat(payload && payload.format);
                this._notify('ui:copyFormatChanged', { format: this.state.copyFormat });
                this._notify('state:changed', { changed:['preferences'] });
                return true;
            }
            case 'ui:copyHeaders': {
                this.setCopyWithHeaders(payload && payload.enabled);
                this._notify('ui:copyHeadersChanged', { enabled: this.state.copyWithHeaders });
                this._notify('state:changed', { changed:['preferences'] });
                return true;
            }
            case 'ui:spreadsheetSafe': {
                this.setSpreadsheetSafe(payload && payload.enabled);
                this._notify('state:changed', { changed:['preferences'] });
                return true;
            }
            case 'ui:theme': {
                this.toggleTheme();
                this._notify('ui:themeChanged', { theme: this.state.theme });
                this._notify('state:changed', { changed:['preferences'] });
                return this.state.theme;
            }
            case 'ui:persistRaw': {
                this.setPersistRaw(payload && payload.enabled !== false);
                this._notify('ui:persistRawChanged', { enabled: this.state.persistRaw });
                this._notify('state:changed', { changed:['preferences'] });
                return this.state.persistRaw;
            }

            case 'document:replaceUI': {
                const doc = this.getDocument(payload && payload.docId);
                if(!doc || !payload || !payload.ui || typeof payload.ui !== 'object') return false;
                const {importFormat, importHeaderMode} = doc.ui;
                doc.ui = Object.assign(this.createDefaultUI(), payload.ui);
                this.normalizeDoc(doc, this.state.docs.indexOf(doc));
                if(importFormat !== doc.ui.importFormat || importHeaderMode !== doc.ui.importHeaderMode) resetPreviewState(doc);
                this.save();
                this._notify('ui:changed', { docId:doc.id, replaced:true });
                this._notify('state:changed', { changed:['ui'] });
                return true;
            }
            case 'preferences:replace': {
                const prefs = payload && payload.preferences;
                if(!prefs || typeof prefs !== 'object') return false;
                if(['light','dark'].includes(prefs.theme)) this.state.theme = prefs.theme;
                if(COPY_FORMATS.includes(prefs.copyFormat)) this.state.copyFormat = prefs.copyFormat;
                if(typeof prefs.copyWithHeaders === 'boolean') this.state.copyWithHeaders = prefs.copyWithHeaders;
                if(typeof prefs.persistRaw === 'boolean') this.state.persistRaw = prefs.persistRaw;
                if(typeof prefs.spreadsheetSafe === 'boolean') this.state.spreadsheetSafe = prefs.spreadsheetSafe;
                this.applyTheme();
                this.save();
                this._notify('preferences:changed', { preferences:Object.assign({}, prefs) });
                this._notify('state:changed', { changed:['preferences'] });
                return true;
            }

            // ── JOIN view 状态（归属工程） ──
            case 'view:replaceAll': {
                const views = Array.isArray(payload && payload.views) ? payload.views : [];
                const project = this.getActiveProject();
                if(!project) return [];
                project.views = views.slice(0, 500);
                this.save();
                this._notify('views:changed', { views:project.views.slice() });
                this._notify('state:changed', { changed:['views'] });
                return project.views;
            }
            case 'view:undoSave': {
                const project=this.getActiveProject(), snapshot=savedViews.get(project);
                if(!snapshot || snapshot.until<Date.now() || project.views!==snapshot.current ||
                    JSON.stringify(project.enabledViews)!==snapshot.enabled) return false;
                savedViews.delete(project);
                if(snapshot.previous && snapshot.previous!==snapshot.name) {
                    for(const id of project.cardIds) updateViewSettings(this.getCard(id),snapshot.name,snapshot.previous,snapshot.rawNames);
                }
                project.views=snapshot.views;
                project.enabledViews=snapshot.enabledViews;
                this.save();
                this._notify('views:changed',{views:project.views.slice(),enabledViews:project.enabledViews.slice()});
                this._notify('state:changed',{changed:['views']});
                return true;
            }
            case 'view:upsert': {
                const view = payload && payload.view;
                if(!view || typeof view !== 'object' || !view.view) return false;
                const project = this.getActiveProject();
                if(!project) return false;
                const plan = this.planViewUpsert(payload);
                if(!plan) return false;
                if(plan.previous && plan.previous !== view.view) {
                    for(const id of project.cardIds) updateViewSettings(this.getCard(id), plan.previous, view.view, payload.rawNames || []);
                }
                if(payload.allowUndo) savedViews.set(project,{until:Date.now()+15000,current:plan.views,
                    views:project.views,enabledViews:project.enabledViews,enabled:JSON.stringify(plan.enabledViews),
                    previous:plan.previous,name:view.view,rawNames:payload.rawNames || []});
                project.views = plan.views;
                project.enabledViews = plan.enabledViews;
                this.save();
                this._notify('views:changed', { views:project.views.slice(), enabledViews:project.enabledViews.slice() });
                this._notify('state:changed', { changed:['views'] });
                return true;
            }
            case 'view:removeMany': {
                const project = this.getActiveProject();
                if(!project) return 0;
                const requested = Array.isArray(payload?.indexes) ? payload.indexes : [];
                const indexes = new Set(requested.filter(i => Number.isInteger(i) && i >= 0 && i < project.views.length));
                if(!indexes.size) return 0;
                const names = [...indexes].map(i => project.views[i].view);
                const rawNames = payload.rawNames || [];
                const inactive = new Set([...names,...this.getDependentViews(names,rawNames)]);
                project.views = this.pruneSteps(project.views.filter((_,i) => !indexes.has(i)),project.enabledViews);
                project.enabledViews = project.enabledViews.filter(name => !inactive.has(name));
                for(const id of project.cardIds) for(const name of names) updateViewSettings(this.getCard(id), name, '', rawNames);
                this.save();
                this._notify('views:changed', { views:project.views.slice(), enabledViews:project.enabledViews.slice() });
                this._notify('state:changed', { changed:['views'] });
                return indexes.size;
            }
            case 'view:setEnabled': {
                // 工程级启用列表：启用哪些 view（替代每卡 enabledViews）
                const project = this.getActiveProject();
                if(!project) return false;
                project.enabledViews = Array.isArray(payload && payload.enabledViews) ? payload.enabledViews.slice() : [];
                this.save();
                this._notify('views:changed', { views:project.views.slice(), enabledViews:project.enabledViews.slice() });
                this._notify('state:changed', { changed:['views'] });
                return true;
            }

            // ── Workspace ──
            case 'workspace:save': {
                const ok = this.save();
                if(ok && typeof ok.then==='function')return ok;
                if (ok) {
                    this._notify('workspace:saved', { bytes: this.storageBytes, savedAt: this.state.lastSavedAt });
                } else {
                    this._notify('workspace:saveFailed', { error: this.lastSaveError });
                }
                return ok;
            }
            case 'join:leavePage': {
                try {
                    sessionStorage.removeItem(JOIN_SESSION_KEY);
                    if(!this._settingsJSON || !this.state.persistRaw || !payload.length) return false;
                    // Leave a small failure marker if the definition exceeds the remaining quota.
                    sessionStorage.setItem(JOIN_SESSION_KEY,'null');
                    sessionStorage.setItem(JOIN_SESSION_KEY,JSON.stringify(payload));
                    return true;
                } catch { return false; }
            }
            case 'join:takeSession': {
                try {
                    const json = sessionStorage.getItem(JOIN_SESSION_KEY);
                    if(!json) return [];
                    sessionStorage.removeItem(JOIN_SESSION_KEY);
                    if(!this.state.persistRaw || !this._settingsJSON || !payload.reload) return [];
                    const entries = JSON.parse(json);
                    if(!Array.isArray(entries) || !this.isSafePayload(entries)) return null;
                    return entries;
                } catch { return null; }
            }
            case 'workspace:clearLocal': return this.clearLocalData();
            case 'workspace:import': {
                const count = this.importWorkspace(payload && payload.workspace, payload && payload.merge === true);
                this._notify('workspace:imported', { count });
                this._notify('state:changed', { changed:['workspace'] });
                return count;
            }

            default:
                if (typeof console !== 'undefined' && console.warn) {
                    console.warn('[Store] unknown transition action: %s', action);
                }
                return null;
        }
    }
};

    return { APP_VERSION, WORKSPACE_SCHEMA_VERSION, STORE_KEY, LEGACY_STORE_KEYS, MAX_IMPORT_BYTES, MAX_WORKSPACE_BYTES, COPY_FORMATS, MIGRATIONS, migrateWorkspacePayload, Store };
});
