OTA.define('cli-table-data-parser', ["table-utils","delimited","parser-helpers"], ({TableUtils}, {Delimited}, {splitPipeCells}) => {
/* CLI table-data legacy format parser */
const TABLE_DECLARATION = /^(?:\[[^\]\r\n]{1,80}\]\s*)?(?:[>$#]\s*)?table[-_]data\b(?:\s+table[-_]data\b)*/i;
const TABLE_MARKER = /\btable[-_]data\b(?:\s+table[-_]data\b)*/i;
const SESSION_TAGS = /^(?:\[[^\]\r\n]{1,80}\][ \t]*)+/;
const COMMAND_PREFIX = /^(?!\d+(?:\s|$))[^,;|\t]*[\s>$#\]]$/;
const VALIDFLAG_HEADER = /^(?:\|\s*)?validflag/i;
const FLAG_RECORD_START = /^(?:\|\s*)?[01](?:\s|[,|]|$)/;
const FIXED_WIDTH_FRAGMENT_HEADER = /^validflag +[^\s,|][^\t,|]*$/i;
const VALIDFLAG_RECORD = /^[01] +\S/;
const PIPE_SEPARATOR = /^\|(?:[ \t]*:?-{3,}:?[ \t]*\|)+$/;
const FIELD_DELIMITERS = {TAB:'\t', CSV:',', PIPE:'|'};

function hasCommandPrefix(trim, marker) {
    if(!marker) return false;
    const prefix = trim.slice(0, marker.index).replace(SESSION_TAGS, '');
    return !prefix || COMMAND_PREFIX.test(prefix);
}

function* scanLines(text) {
    // A forward-only lookahead confirms command echoes without retaining their output.
    const lookahead = TableUtils.iterLines(text);
    let currentLine = 0;
    let checkedLine = 0;
    const hasHeaderAfterCommand = () => {
        while(checkedLine < currentLine) {
            lookahead.next();
            checkedLine++;
        }
        for(let item = lookahead.next(); !item.done; item = lookahead.next()) {
            checkedLine++;
            const trim = item.value.trim();
            if(VALIDFLAG_HEADER.test(trim)) return true;
            if(FLAG_RECORD_START.test(trim) || TABLE_DECLARATION.test(trim) ||
                hasCommandPrefix(trim, TABLE_MARKER.exec(trim))) return false;
        }
        return false;
    };

    for(const line of TableUtils.iterLines(text)) {
        currentLine++;
        const trim = line.trim();
        if(!trim) continue;
        const isHeader = VALIDFLAG_HEADER.test(trim);
        const explicit = TABLE_DECLARATION.exec(trim);
        const marker = explicit || (!isHeader && TABLE_MARKER.exec(trim));
        const declaration = Boolean(explicit) || (hasCommandPrefix(trim, marker) && hasHeaderAfterCommand());
        yield {line, trim, marker, declaration, isHeader};
    }
}

function readValidFlagHeader(line, trim) {
    const wrappedPipe = trim.startsWith('|');
    if(!wrappedPipe && line.includes('\t')) {
        return {mode:'TAB', headers:TableUtils.ensureUniqueHeaders(trim.split('\t'))};
    }
    if(!wrappedPipe && line.includes(',') && !line.includes('  ')) {
        return {mode:'CSV', headers:TableUtils.ensureUniqueHeaders(Delimited.parse(trim, ',').rows[0] || [])};
    }
    if(wrappedPipe || (line.match(/\|/g) || []).length >= 2) {
        return {mode:'PIPE', headers:TableUtils.ensureUniqueHeaders(splitPipeCells(trim.replace(/^\||\|$/g, '')))};
    }
    const ranges = Array.from(line.matchAll(/\S+/g), match => ({s:match.index, e:99999}));
    for(let i=0; i<ranges.length-1; i++) ranges[i].e = ranges[i+1].s;
    const headers = TableUtils.ensureUniqueHeaders(ranges.map(r => line.substring(r.s, Math.min(r.e, line.length)).trim()));
    return {mode:'FIXED', headers, ranges};
}

const CliTableDataParser = {
    id:'cli-table-data', label:'CLI table-data',
    hasSignature(sample) {
        let firstNonBlank = true;
        let fragmentHeader = false;
        let openingKeyword = false;
        for(const {trim, marker, declaration} of scanLines(sample)) {
            if(declaration || (fragmentHeader && VALIDFLAG_RECORD.test(trim))) return true;
            if(firstNonBlank) {
                openingKeyword = Boolean(marker);
                // A command may print status lines before its header. When it also
                // looks like a delimited record, wait for a CLI header to confirm it.
                if(openingKeyword && !/[,;|\t"'{}]/.test(trim)) return true;
            } else if(openingKeyword && FIXED_WIDTH_FRAGMENT_HEADER.test(trim)) return true;
            fragmentHeader = firstNonBlank && FIXED_WIDTH_FRAGMENT_HEADER.test(trim);
            firstNonBlank = false;
        }
        return false;
    },
    parse(source, options={}) {
        const tables = [];
        const used = new Set();
        let cur = null;
        let inData = false;
        let ranges = [];
        let firstNonBlank = true;
        const startTable = (tail='') => {
            const name = (tail.trim().split(/\s+/, 1)[0] || `T${tables.length + 1}`).replace(/[|,;]+$/g, '');
            cur = { name:TableUtils.makeTableName(name, tables.length, used), headers:[], rows:[], mode:'WS', diagnostics:[] };
        };
        const finalize = () => {
            if(!cur) return;
            if(cur.headers.length) {
                const diagnostics = [];
                const widest = TableUtils.maxWidth(cur.rows);
                while(cur.headers.length < widest) cur.headers.push(`Column${cur.headers.length + 1}`);
                cur.headers = TableUtils.ensureUniqueHeaders(cur.headers);
                cur.rows = TableUtils.normalizeRows(cur.rows, cur.headers.length, diagnostics, cur.name);
                cur.sourceType = this.id;
                cur.meta = { mode:cur.mode || 'WS', hasHeader:true, generatedHeaders:false, headerRule:'validflag' };
                cur.diagnostics = diagnostics;
                tables.push(cur);
            }
            cur = null;
            inData = false;
            ranges = [];
        };
        const parseByMode = (line, trim) => {
            const delimiter = FIELD_DELIMITERS[cur.mode];
            const wsParts = trim.split(/\s+/);
            if(wsParts.length === cur.headers.length && (!delimiter || !line.includes(delimiter))) return wsParts;
            if(cur.mode === 'FIXED') return ranges.map(r => (r.s >= line.length) ? '' : line.substring(r.s, Math.min(r.e, line.length)).trim());
            if(cur.mode === 'PIPE') return splitPipeCells(trim.replace(/^\||\|$/g, ''));
            if(delimiter) return Delimited.parse(trim, delimiter).rows[0] || [];
            return wsParts;
        };
        for(const {line, trim, marker, declaration, isHeader} of scanLines(source.text)) {
            if(!cur && (firstNonBlank || tables.length > 0) && FIXED_WIDTH_FRAGMENT_HEADER.test(trim)) startTable();
            firstNonBlank = false;
            if(declaration || (marker && !inData)) {
                finalize();
                startTable(trim.slice(marker.index + marker[0].length).replace(/^:/, ''));
                continue;
            }
            if(!cur) continue;
            if(isHeader) {
                const header = readValidFlagHeader(line, trim);
                if(cur.rows.length && header.mode === 'FIXED' && FIXED_WIDTH_FRAGMENT_HEADER.test(trim) &&
                    (header.headers.length !== cur.headers.length || header.headers.some((name, i) => name !== cur.headers[i]))) {
                    finalize();
                    startTable();
                }
                cur.mode = header.mode;
                cur.headers = header.headers;
                ranges = header.ranges || [];
                inData = true;
                continue;
            }
            if(!inData) continue;
            if(trim.startsWith('<') || trim.startsWith('[')) { finalize(); continue; }
            if(cur.mode === 'PIPE' && PIPE_SEPARATOR.test(trim)) continue;
            cur.rows.push(parseByMode(line, trim));
        }
        finalize();
        return { tables, diagnostics:tables.flatMap(table => table.diagnostics || []) };
    }
};
return CliTableDataParser;
});
