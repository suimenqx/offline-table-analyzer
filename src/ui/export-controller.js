OTA.define('export-controller', ["runtime", "store", "exporter", "clipboard", "dispatch", "table-registry", "query-service", "background-service"], ({$, Toast}, {Store, APP_VERSION, WORKSPACE_SCHEMA_VERSION, MAX_WORKSPACE_BYTES, COPY_FORMATS}, {Exporter}, {ClipboardFormatter}, {dispatch}, {TableRegistry}, {QueryService}, {BackgroundService}) => {
/* ExportController — file exports, workspace/config backup, copy format.

   Responsibilities:
   - Export raw/full/preview XLSX
   - Export/import workspace JSON
   - Export/import config JSON
   - Copy format selection
   - Browser adaptation for Excel export; QueryService owns workbook table derivation

   Preview exports are rebuilt from the current TableRegistry and UI state so
   they always use the same data as the visible preview.
*/

const ExportController = {
    async runExport(label,task,prefix,type,extension,validate=()=>{},onError) {
        if(this._exporting)return Toast.show('导出正在进行，请等待或取消');
        this._exporting=true;
        const notify=(busy,nextLabel=label)=>document.dispatchEvent(new CustomEvent('ota:backgroundJob',{detail:{busy,label:nextLabel}}));
        notify(true);
        try {
            const buffer=await task(nextLabel=>notify(true,nextLabel));
            if(buffer==null)return;
            validate();
            Exporter.download(`${Exporter.sanitizeFilePrefix(prefix)}_${Exporter.getTimestamp()}.${extension}`,buffer instanceof Blob?buffer:new Blob([buffer],{type}),type);
        } catch(error) {
            if(error.name!=='AbortError' && !onError?.(error)) Toast.show(`导出失败：${error.message}`,true);
        }
        finally {this._exporting=false;notify(false);}
    },
    exportExcel(mode, scope={}) {
        if(mode !== 'raw' && this.confirmDraft && !this.confirmDraft()) return;
        let source;
        const validate=()=>source.validate();
        return this.runExport('正在准备导出数据…',async updateLabel=>{
            source=this._prepareSource?await this._prepareSource():{validate:()=>{}};
            if(!source)return null;
            validate();
            updateLabel(TableRegistry.isBackground()?'正在后台生成 Excel…':'正在生成 Excel…');
            if(TableRegistry.isBackground())return BackgroundService.export(TableRegistry.getBackgroundInput(),mode,scope);
            const doc=Store.getDocument();
            const tables=QueryService.getExportTables({
                rawTables:TableRegistry.getQueryTables(), globalViews:Store.getViews(), ui:Store.getActiveUI(),
                docId:doc?.id, sourceRevision:doc?.sourceRevision, viewRevision:Store.viewRevision,
            },mode,scope);
            return Exporter.createExcelBytes(tables);
        },this._getPrefix(scope.table || scope.rawTable || mode),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xlsx',validate,
        error => {
            if(!error.unavailableViews?.length || !this._onUnavailable) return false;
            this._onUnavailable(error.unavailableViews, scope.table ? null : () => this.exportExcel(mode,{
                ...scope,omitViews:[...(scope.omitViews || []),...error.unavailableViews.map(view=>view.name)]
            }));
            return true;
        });
    },
    exportJson(payload,prefix) {
        const bytes=(payload.docs || []).reduce((sum,doc)=>sum+(doc.raw || '').length*2,0);
        if(bytes>256*1024*1024)return Toast.show('工作区超过 256 MiB 备份预算，请分别导出原文',true);
        if(bytes>BackgroundService.THRESHOLD*2)return this.runExport('正在后台生成工作区备份…',()=>BackgroundService.request('json',payload,{},'export'),prefix,'application/json','json');
        return Exporter.toJson(payload,prefix);
    },
    backupWorkspace() {
        if(this.confirmDraft && !this.confirmDraft()) return;
        if(Store.restoring)return Toast.show('正在恢复原文，请在恢复完成后备份',true);
        const partial=Store.loadFailed;
        if(partial && !confirm('本地工作区未能完整读取。仍要导出只包含当前内存内容的部分备份吗？'))return;
        const state=Store.getState();
        return this.exportJson({
            kind:'ota-workspace',
            schemaVersion:WORKSPACE_SCHEMA_VERSION,
            appVersion:APP_VERSION,
            exportedAt:new Date().toISOString(),
            docs:state.docs, projects:state.projects, activeProjectId:state.activeProjectId,
            nextAnalysisSeq:state.nextAnalysisSeq, globalViews:Store.getViews(),
            preferences:{
                theme:state.theme, copyFormat:state.copyFormat, copyWithHeaders:state.copyWithHeaders!==false,
                persistRaw:state.persistRaw, spreadsheetSafe:state.spreadsheetSafe,
            },
        },this._getPrefix(partial?'partial-workspace':'workspace'));
    },
    /**
     * Bind export buttons. Called once from App.init().
     */
    init({prepareSource,onUnavailable,confirmDraft}={}) {
        this.confirmDraft=confirmDraft;
        // App supplies source preparation; export never reaches into App state.
        this._prepareSource=prepareSource;
        this._onUnavailable=onUnavailable;
        // Copy settings popover
        const copySettingsBtn = $('copySettingsBtn');
        const copySettingsPopover = $('copySettingsPopover');
        const copySettingsCloseBtn = $('copySettingsCloseBtn');
        const setCopySettingsOpen = (open) => {
            if(!copySettingsPopover || !copySettingsBtn) return;
            copySettingsPopover.classList.toggle('hidden', !open);
            copySettingsBtn.setAttribute('aria-expanded', String(open));
            if(open) {
                const select = $('copyFormatSelect');
                if(select && typeof select.focus === 'function') setTimeout(() => select.focus(), 0);
            }
        };
        if(copySettingsBtn && copySettingsPopover) {
            copySettingsBtn.onclick = (e) => {
                e.stopPropagation();
                setCopySettingsOpen(copySettingsPopover.classList.contains('hidden'));
            };
            if(copySettingsCloseBtn) copySettingsCloseBtn.onclick = () => setCopySettingsOpen(false);
            if(typeof document !== 'undefined' && document.addEventListener) {
                document.addEventListener('click', (e) => {
                    if(!copySettingsPopover.classList.contains('hidden') && !copySettingsPopover.contains(e.target)) {
                        setCopySettingsOpen(false);
                    }
                });
                document.addEventListener('keydown', (e) => {
                    if(e.key === 'Escape' && !copySettingsPopover.classList.contains('hidden')) {
                        setCopySettingsOpen(false);
                        copySettingsBtn.focus();
                    }
                });
            }
        }

        // Copy format selector
        const copyFormatSelect = $('copyFormatSelect');
        if (copyFormatSelect) {
            copyFormatSelect.value = Store.state.copyFormat === 'json' ? 'json-expanded' : Store.state.copyFormat || 'default';
            copyFormatSelect.onchange = (e) => {
                dispatch('ui:copyFormat', { format: e.target.value });
            };
        }

        const copyHeadersToggle = $('copyHeadersToggle');
        if (copyHeadersToggle) {
            copyHeadersToggle.onclick = () => {
                dispatch('ui:copyHeaders', { enabled: Store.getState().copyWithHeaders === false });
            };
        }

        const formulaSafe = $('checkFormulaSafe');
        if(formulaSafe) {
            formulaSafe.checked = Store.getState().spreadsheetSafe !== false;
            formulaSafe.onchange = e => dispatch('ui:spreadsheetSafe', {enabled:e.target.checked});
        }

        // XLSX exports
        const rawBtn = $('exportRawBtn');
        if (rawBtn) rawBtn.onclick = () => ExportController.exportExcel('raw');

        for(const id of ['exportFullBtn', 'exportFullCompactBtn']) {
            const button = $(id);
            if(button) button.onclick = () => ExportController.exportExcel('full');
        }

        const prevBtn = $('exportPrevBtn');
        if (prevBtn) prevBtn.onclick = () => ExportController.exportExcel('preview');

        // Workspace backup
        const exportTabBtn = $('exportTabBtn');
        if (exportTabBtn) exportTabBtn.onclick = () => this.backupWorkspace();

        const importTabBtn = $('importTabBtn');
        const fileInputTab = $('fileInputTab');
        if (importTabBtn && fileInputTab) importTabBtn.onclick = () => fileInputTab.click();
        if (fileInputTab) fileInputTab.onchange = (e) => {
            const f = e.target.files[0];
            if (!f) return;
            if (f.size > MAX_WORKSPACE_BYTES) { Toast.show('工作区文件超过 256 MiB 限制', true); e.target.value = ''; return; }
            const r = new FileReader();
            r.onload = (evt) => {
                try {
                    const count = ExportController._importWorkspacePayload(evt.target.result);
                    ExportController._emit('tabsChanged');
                    Toast.show(`已恢复 ${count} 个页签`);
                } catch (error) {
                    Toast.show(`工作区导入失败：${error.message || '格式错误'}`, true);
                }
                e.target.value = '';
            };
            r.readAsText(f);
        };

        // Config export/import
        const exportCfgBtn = $('exportConfigBtn');
        if (exportCfgBtn) exportCfgBtn.onclick = () => (!this.confirmDraft || this.confirmDraft()) && Exporter.toJson({
            kind: 'table-tool-config',
            globalViews: Store.getViews().map(view=>Store.portableView(view)),
            docs: Store.state.docs.map(d => ({ id: d.id, title: d.title, ui: d.ui }))
        }, ExportController._getPrefix('config'));

        const importCfgBtn = $('importConfigBtn');
        const fileInputCfg = $('fileInputConfig');
        if (importCfgBtn && fileInputCfg) importCfgBtn.onclick = () => fileInputCfg.click();
        if (fileInputCfg) fileInputCfg.onchange = (e) => {
            const f = e.target.files[0];
            if (!f) return;
            if (f.size > 5 * 1024 * 1024) { Toast.show('配置文件超过 5 MB 限制', true); e.target.value = ''; return; }
            const r = new FileReader();
            r.onload = (evt) => {
                try {
                    ExportController._importConfigPayload(evt.target.result);
                    ExportController._emit('tabsChanged');
                    Toast.show('配置已更新');
                } catch (err) {
                    console.error(err);
                    if (typeof alert === 'function') alert('配置文件格式错误，请检查文件是否完整');
                }
                e.target.value = '';
            };
            r.readAsText(f);
        };
    },

    // ── Download naming ──

    _getPrefix(kind) {
        const title = Store.getExportTitle();
        return Exporter.sanitizeFilePrefix(`${title}_${kind}`);
    },

    // ── Pure business-logic helpers (testable without FileReader/DOM) ──

    /** Parse + apply workspace JSON. Returns imported doc count. */
    _importWorkspacePayload(json) {
        const d = JSON.parse(json);
        const replace = typeof confirm === 'function' ? confirm('确定：替换当前工作区\n取消：把备份追加为新页签') : true;
        const count = dispatch('workspace:import', { workspace:d, merge:!replace });
        this._applyPreferences(d.preferences);
        dispatch('workspace:imported', { count });
        return count;
    },

    /** Parse + apply config JSON. Returns matched doc count. */
    _importConfigPayload(json) {
        const d = JSON.parse(json);
        if (d.kind !== 'table-tool-config' || !Store.isSafePayload(d)) throw new Error('配置结构无效');

        if (Array.isArray(d.globalViews)) {
            const nextViews = d.globalViews.slice(0, 500).filter(
                view => view && typeof view === 'object' && typeof view.view === 'string'
            );
            const oldCount = Store.getViews().length;
            dispatch('view:replaceAll', { views:nextViews });
            Toast.show(`全局视图已更新 (${oldCount} → ${nextViews.length} 个)`);
        }

        let appliedCount = 0;
        const unmatched = [];
        if (Array.isArray(d.docs) && d.docs.length > 0 && d.docs.length <= 100) {
            d.docs.filter(x => x && typeof x === 'object').forEach(x => {
                let t = Store.state.docs.find(y => y.title === x.title);
                if (!t) t = Store.state.docs.find(y => y.id === x.id);
                if (t) {
                    if (x.ui && typeof x.ui === 'object') dispatch('document:replaceUI', { docId:t.id, ui:x.ui });
                    appliedCount++;
                } else {
                    unmatched.push(x.title || x.id);
                }
            });
        }

        if (unmatched.length > 0) {
            const names = unmatched.slice(0, 3).join(', ') + (unmatched.length > 3 ? '...' : '');
            if (typeof confirm === 'function' && confirm(
                `配置导入完成：\n• 已应用 ${appliedCount} 个文档\n• ${unmatched.length} 个无法匹配 (${names})\n\n为未匹配项创建新文档？`
            )) {
                unmatched.forEach(docName => {
                    const cfg = d.docs.find(dc => (dc.title === docName) || (dc.id === docName));
                    if (cfg) dispatch('project:create', { title:cfg.title, raw:'', ui:cfg.ui || {} });
                });
            }
        }
        return appliedCount;
    },

    /** Apply workspace preferences block to current Store. */
    _applyPreferences(prefs) {
        if (!prefs || typeof prefs !== 'object') return;
        dispatch('preferences:replace', { preferences:prefs });
    },

    _emit(name) {
        if (typeof document !== 'undefined' && document.dispatchEvent) {
            document.dispatchEvent(new CustomEvent('ota:' + name, {}));
        }
    }
};

    return { ExportController };
});
