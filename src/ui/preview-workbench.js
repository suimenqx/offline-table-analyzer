OTA.define('preview-workbench', ["runtime","store","dispatch","table-registry","selection","join-editor","clipboard"],
({$,Toast,createEl},{Store},{dispatch},{TableRegistry},{Select},{JoinEditor},{ClipboardFormatter})=>{
const sessions=new WeakMap();
function session() {
    const doc=Store.getDocument();
    if(!doc) return {};
    if(sessions.get(doc)?.revision!==doc.sourceRevision)
        sessions.set(doc,{revision:doc.sourceRevision,tables:new Map(),panels:new Map()});
    return sessions.get(doc);
}
function state(name) {
    const tables=session().tables;
    if(!tables) return {};
    if(!tables.has(name)) tables.set(name,{});
    return tables.get(name);
}
function button(label,run) {
    const b=createEl('button','sm ghost');
    b.type='button';
    b.textContent=label;
    b.onclick=run;
    return b;
}
const Workbench={
    capture(div) {
        if(!this.panel) return;
        Object.assign(this.panel,{top:div.scrollTop,query:$('fieldFinder').value,scope:$('fieldScope').value,
            fieldTop:$('fieldMatches').scrollTop});
        delete this.panel.selected;
        for(const {table,name,memory,signature} of this.live) {
            const scroll=table.parentElement;
            Object.assign(memory,{x:scroll.scrollLeft,y:scroll.scrollTop,signature});
            const range=Select.snapshot(table);
            if(range) this.panel.selected=name;
            if(range || this.live.length===1) memory.range=range;
        }
        this.panel=null;
        this.live=[];
        this.dismiss();
    },
    title(el,name) {
        const memory=state(name);
        el.textContent=memory.alias || name;
        el.title=name;
        el.setAttribute('aria-description','双击修改本次显示名称');
        el.tabIndex=0;
        el.onkeydown=e=>{
            if(e.target===el && (e.key==='Enter' || e.key==='F2')) {
                e.preventDefault();
                e.stopPropagation();
                el.ondblclick(e);
            }
        };
        el.ondblclick=event=>{
            event.stopPropagation();
            if(event.target!==el) return;
            const input=createEl('input');
            input.setAttribute('aria-label','临时表名，留空恢复原名');
            input.value=memory.alias || name;
            el.replaceChildren(input);
            const finish=save=>{
                input.onblur=null;
                if(save) memory.alias=input.value.trim() || name;
                el.textContent=memory.alias || name;
            };
            input.onblur=()=>finish(true);
            input.onkeydown=e=>{
                if(e.isComposing || !['Enter','Escape'].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                finish(e.key==='Enter');
                el.focus();
            };
            input.focus();
            input.select();
        };
    },
    restore(div,items,names) {
        const current=session(), ui=Store.getActiveUI();
        if(!current.panels || !div.querySelectorAll) return;
        const key=JSON.stringify(items.map(({table})=>table.name));
        if(!current.panels.has(key)) current.panels.set(key,{});
        const panel=this.panel=current.panels.get(key);
        $('fieldFinder').value=panel.query || '';
        $('fieldScope').value=panel.scope || '';
        this.names=names;
        if(items.length===1 && current.recent!==items[0].table.name) {
            current.previous=current.recent;
            current.recent=items[0].table.name;
        }
        this.live=[];
        if(this.document!==current) {
            if(this.target) this.closeFind();
            this.document=current;
        }
        for(const table of div.querySelectorAll('table[data-table-name]')) {
            const name=table.dataset.tableName, memory=state(name);
            const item=items.find(i=>i.table.name===name);
            const searchSignature=JSON.stringify([item.res.headers,ui.pageSize,ui.globalFilter,ui.rules[name],ui.columnFilters?.[name],
                ui.valueFilters[name],ui.tableSorts[name],ui.onlyHighlighted,item.res.totalRows]);
            const signature=JSON.stringify([table.dataset.viewMode,ui.tablePages[name],searchSignature]);
            this.live.push({table,name,memory,signature,searchSignature});
            if(memory.signature!==signature) memory.range=null;
            if(items.length===1 || panel.selected===name) Select.restore(table,memory.range);
            this.headers(table,name,memory,item.res.headers);
            table.parentElement.scrollLeft=memory.x || 0;
            table.parentElement.scrollTop=memory.y || 0;
        }
        div.scrollTop=panel.top || 0;
        if(this.hit) {
            const currentItem=this.live.find(i=>i.name===this.target);
            if(currentItem && this.searchSignature===currentItem.searchSignature) this.highlight();
            else this.input.oninput();
        }
        if(this.target && !this.live.some(i=>i.name===this.target)) this.closeFind();
    },
    headers(table,name,memory,columns) {
        if(table.dataset.viewMode!=='column-header') return;
        for(const [i,header] of [...table.querySelectorAll('th[data-filter-column]')].entries()) {
            if(memory.freeze===columns[i]) {
                header.classList.add('pinned-field');
                for(const td of table.querySelectorAll('td[data-c="'+i+'"]')) td.classList.add('pinned-field');
            }
            if(header.dataset.pick) continue;
            header.draggable=true;
            header.ondragstart=e=>{
                if(e.target!==header || header.dataset.pick) {e.preventDefault();return;}
                this.drag={table,i};
                e.dataTransfer.effectAllowed='move';
            };
            header.ondragend=()=>this.drag=null;
            header.ondragover=e=>{if(this.drag?.table===table) e.preventDefault();};
            header.ondrop=e=>{
                if(this.drag?.table!==table) return;
                e.preventDefault();
                const order=columns.slice();
                order.splice(i,0,...order.splice(this.drag.i,1));
                dispatch('filter:focus',{table:name,columns:order});
            };
        }
    },
    dismiss() {
        $('gridMenu').hidden=true;
        $('gridMenu').replaceChildren?.();
    },
    menu(e) {
        const cell=e.target.closest('[data-filter-column],td[data-c]');
        if(!cell || cell.closest('.editing') || this.live?.every(item=>item.table!==cell.closest('table'))) return;
        this.returnFocus=cell.closest('[data-filter-column]') || cell.closest('table');
        const table=cell.closest('table').dataset.tableName;
        const headers=[...cell.closest('table').querySelectorAll('[data-filter-column]')];
        const columns=headers.map(h=>h.dataset.filterColumn);
        const column=cell.dataset.filterColumn ?? columns[+cell.dataset.c];
        const menu=$('gridMenu');
        e.preventDefault();
        this.dismiss();
        const add=(label,run)=>menu.append(button(label,()=>{this.dismiss();run();}));
        if(cell.dataset.c!==undefined) {
            const value=cell.textContent;
            for(const exclude of [false,true]) add(exclude?'排除此值':'只看此值',()=>dispatch('filter:value',{table,column,value,exclude}));
            add('复制单元格',async()=>{
                try {await navigator.clipboard.writeText(ClipboardFormatter.toDelimited([[value]])); Toast.show('已复制单元格');}
                catch {Toast.show('无法访问剪贴板，请选中后按 Ctrl+C',true);}
            });
        } else {
            for(const direction of ['asc','desc']) add(direction==='asc'?'升序':'降序',()=>dispatch('preview:tableSort',{table,field:column,direction}));
            add(cell.dataset.pick?'切换关联字段':'筛选此列',()=>cell.click());
            if(columns.length>1) add('隐藏此列',()=>dispatch('filter:focus',{table,columns:columns.filter(c=>c!==column)}));
            if(Store.getActiveUI().rules[table]?.focus?.length) add('恢复全部列',()=>dispatch('filter:focus',{table,columns:[]}));
            const memory=state(table);
            if(cell.tagName==='TH') add(memory.freeze===column?'取消冻结':'冻结此列',()=>{
                memory.freeze=memory.freeze===column ? null : column;
                this.refresh();
            });
            if($('joinDraft').hidden && TableRegistry.getAvailableTables().length>1)
                add('用此字段新建 JOIN',()=>{JoinEditor.startDraft();JoinEditor.pickHeader(table,table.startsWith('JOIN:'),column);});
        }
        add('在本表查找',()=>this.openFind(table));
        const rect=cell.getBoundingClientRect();
        menu.hidden=false;
        menu.style.left=Math.max(0,Math.min(e.clientX || rect.left,innerWidth-menu.offsetWidth-8))+'px';
        menu.style.top=Math.max(0,Math.min(e.clientY || rect.bottom,innerHeight-menu.offsetHeight-8))+'px';
        menu.firstChild.focus({preventScroll:true});
    },
    openFind(name) {
        this.closeFind();
        this.target=name;
        this.input.setAttribute('placeholder','查找 '+name+' 的全部页');
        $('gridFind').hidden=false;
        this.input.focus();
        this.input.select();
    },
    closeFind() {
        this.request?.abort();
        this.hit=this.target=null;
        $('gridFind').hidden=true;
        $('gridFind').querySelector('output').textContent='';
        this.mark?.classList.remove('grid-hit');
    },
    highlight() {
        this.mark?.classList.remove('grid-hit');
        const {row,column}=this.hit;
        this.mark=this.live.find(i=>i.name===this.target)?.table.querySelector('td[data-result-row="'+row+'"][data-c="'+column+'"]');
        this.mark?.classList.add('grid-hit');
        if(this.mark) this.mark.scrollIntoView({block:'center',inline:'center'});
    },
    async find(back) {
        const text=this.input.value, table=this.target;
        if(!text || !table) return;
        this.request?.abort();
        const {signal}=this.request=new AbortController();
        const output=$('gridFind').querySelector('output');
        this.searchSignature=this.live.find(i=>i.name===table)?.searchSignature;
        output.textContent='查找中…';
        try {
            const hit=await TableRegistry.findCell({table,text,after:this.hit,back},signal);
            if(signal.aborted) return;
            this.hit=hit;
            output.textContent=hit?'第 '+hit.page+' 页 · 第 '+(hit.row+1)+' 行':'没有匹配单元格';
            if(!hit) return;
            this.highlight();
            if(!this.mark) dispatch('preview:tablePage',{table,page:hit.page});
        } catch(error) {if(!signal.aborted) output.textContent=error.message;}
    },
    init(navigate,refresh) {
        this.refresh=refresh;
        const area=$('previewArea'), form=$('gridFind');
        this.input=form.querySelector('input');
        if(!this.input) return;
        this.input.oninput=()=>{
            this.request?.abort();
            this.hit=null;
            this.mark?.classList.remove('grid-hit');
            form.querySelector('output').textContent='';
        };
        form.onsubmit=e=>{e.preventDefault();this.find(false);};
        $('findPrevious').onclick=()=>this.find(true);
        $('closeFind').onclick=()=>this.closeFind();
        area.addEventListener('contextmenu',e=>this.menu(e));
        area.addEventListener('keydown',e=>{
            if(e.key!=='ContextMenu' && !(e.shiftKey && e.key==='F10')) return;
            const table=e.target.closest('table');
            if(!table) return;
            const selection=Select.snapshot(table)?.[1];
            const target=e.target.closest('[data-filter-column]') || (selection && Select.findVisualCell(table,selection.r,selection.c));
            if(target) this.menu({target,preventDefault:()=>e.preventDefault()});
        });
        $('gridMenu').onkeydown=e=>{
            if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
            e.preventDefault();
            const buttons=[...$('gridMenu').children], i=buttons.indexOf(e.target);
            const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:i+(e.key==='ArrowDown'?1:-1);
            buttons[(next+buttons.length)%buttons.length]?.focus();
        };
        document.addEventListener('pointerdown',e=>{if(!$('gridMenu').contains(e.target)) this.dismiss();});
        area.addEventListener('scroll',()=>this.dismiss(),true);
        document.addEventListener('keydown',e=>{
            if(e.isComposing || document.body.classList.contains('modal-open')) return;
            if(e.key==='Escape' && !$('gridMenu').hidden) {
                this.dismiss();
                this.returnFocus?.focus({preventScroll:true});
                return;
            }
            if(e.key==='Escape' && !form.hidden) {this.closeFind();return;}
            if(!this.live?.length || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
            if(e.altKey && e.code==='Backquote' && this.names.includes(session().previous)) {
                e.preventDefault();
                navigate(session().previous);
                return;
            }
            if(!(e.ctrlKey || e.metaKey)) return;
            const name=e.target.closest('table')?.dataset.tableName || this.live.find(i=>Select.snapshot(i.table))?.name || this.live[0].name;
            if(e.key.toLowerCase()==='f') {e.preventDefault();this.openFind(name);}
            if(['PageDown','PageUp'].includes(e.key)) {
                e.preventDefault();
                const names=this.names;
                navigate(names[(names.indexOf(name)+(e.key==='PageDown'?1:-1)+names.length)%names.length]);
            }
        });
    }
};
return {Workbench};
});
