// Runs in one BARS document. Keep preview values in the extension popup only.
function dischargeAction(action, request) {
    'use strict';
    const api = globalThis.FillBARSKidneyBars;
    const all = (root, selector) => [...root.querySelectorAll(selector)];
    const clean = value => String(value ?? '').replace(/\s+/g,' ').trim();
    const compact = value => clean(value).replace(/\s/g,'').toLowerCase();
    const one = list => list.length === 1 ? list[0] : null;
    const editor = '[cmptype="Form"][formname="UniversalTemplate/UniversalTemplate"]';
    const definitions = {
        complaints: ['Жалобы', 'CA_COMPLAINTS','COMPLAINTS','GALOBS','COMPLAINT'],
        illness: ['Анамнез заболевания', 'CA_ANAMNES','CA_ANAMNES_MOR','CA_ANAMNEZ','ANAMNES','ANAMNEZ'],
        life: ['Анамнез жизни', 'CA_ANAMNES_LIFE','ANAMNEZ_ZIZNI','CC_ANAMNEZ_ZIZNI','ANAMNES_LIFE',
            'CA_ANAMNES_VIT','CA_ANAMNES_VITA','CA_ANAMNES_VITAE',
            'ANAMNESIS_VITAE','ANAMNESIS_VITA','ANAMMNESIS_VITAE','ANAMMNESIS_VITA','AN_VITAE','AN_VITA'],
        objective: ['Объективный статус', 'CO_OBJSTATE','CA_OBJSTAT','OBJSTATUS','CO_OBJSTAT','OBJSTATE','STATUS_PRAESENS'],
        local: ['Локальный статус', 'STATUS_LOCALE'],
        labs: ['Проведенные анализы'],
        research: ['Проведенные исследования', 'STAC_VIIB'],
        operations: ['Проведенные операции'],
        advice: ['Консультации специалистов']
    };
    function identify() {
        const editors = all(document,editor).filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
        if (!editors.length) return null;
        const form = one(editors);
        const history = one(all(document,'.hosp_history_new'));
        const key = api.readHistoryContext().historyKey;
        const caseId = key?.split('|')[3];
        if (!form || !history || !/^[1-9]\d*$/.test(caseId)) return {error:'Нужны одна история болезни и одно окно приёма.'};
        function value(name) {
            const node = one(all(form,'[name="'+name+'"]'));
            if (!node) return '';
            const input = node.matches('input') ? node : one(all(node,'input:not([type=hidden])'));
            return clean(input?.value ?? node.textContent);
        }
        if (value('Ctrl_SERVICE') !== 'Выписной эпикриз') return {error:'Выберите услугу «Выписной эпикриз».'};
        const page = api.pageOf(history,'ArmPatientsInDep/hosp_history_new');
        const caption = name => {
            const nodes = all(history,'[name="'+name+'"],[data="caption:'+name+'"]');
            const texts = [...new Set(nodes.map(el=>clean(el.value || el.textContent)).filter(Boolean))];
            return texts.length ? one(texts) : clean(page?.getCaption?.(name));
        };
        const name = caption('PAT_FIO'), number = caption('HH_PREF_NUMB');
        let heading = '';
        for (let parent = form.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
            if (parent.querySelector('.hosp_history_new') || all(parent,editor).length !== 1) break;
            const copy = parent.cloneNode(true);
            copy.querySelector(editor).remove();
            heading = clean(copy.textContent);
            if (/добавление при[её]ма/i.test(heading)) break;
        }
        const disease = value('Ctrl_DISEASECASES');
        const tail = compact(disease).split(compact(number));
        const editorCase = clean(api.pageOf(form,'UniversalTemplate/UniversalTemplate')?.getVar?.('DISEASECASE'));
        if (/^[1-9]\d*$/.test(editorCase) && editorCase !== caseId)
            return {error:'Случай заболевания в приёме отличается от открытой истории.'};
        if (!number || !name || tail.length !== 2 || /\d$/.test(tail[0]) || /^\d/.test(tail[1]) ||
            !/добавление при[её]ма/i.test(heading) || !compact(heading).includes(compact(name)))
            return {error:'Не удалось сверить новый приём с ФИО и номером истории болезни.'};
        return {key, caseId, form, number, signature:JSON.stringify([key,heading,disease,name,number])};
    }
    // Some captions mix visually identical Cyrillic and Latin letters.
    function captionKey(text) {
        return compact(text).replace(/[\u200b-\u200f\ufeff]/g,'').replace(/ё/g,'е')
            .replace(/[аеос]/g,c=>({а:'a',е:'e',о:'o',с:'c'})[c]).replace(/:$/,'');
    }
    function labelsFor(id) {
        return [definitions[id][0],...({
            complaints:['Жалобы при поступлении'],
            illness:['Анамнез болезни','An. morbi','Anamnesis morbi','История настоящего заболевания'],
            life:['An. vitae','An. vita','An vitae','An vita','Anamnesis vitae','Anamnesis vita',
                'Anammnesis Vita','Anammnesis Vitae','Анамнез жизни (anamnesis vitae)'],
            objective:['Описание физикального исследования','Данные объективного обследования','Данные объективного исследования','Объективный осмотр','Status praesens','Объективный статус при поступлении'],
            local:['Status localis','Локальные изменения']
        }[id] || [])].map(captionKey);
    }
    function locate(form, id) {
        const codes = definitions[id].slice(1);
        const labels = labelsFor(id);
        const editorOnly = area => !area.closest('[cmptype="Grid"],[role="grid"],[cmptype="Tree"]');
        const editors = all(form,'textarea').filter(editorOnly);
        // The discharge template also contains other history sections with similar captions.
        const exact = id==='life' ? editors.filter(area=>area.closest('[template_field="CA_ANAMNES_VIT"]')) : [];
        const matches = exact.length ? exact : editors.filter(area => {
            const field = area.closest('[template_field]')?.getAttribute('template_field')?.toUpperCase();
            if (codes.includes(field)) return true;
            for (let box = area.parentElement; box && box !== form; box = box.parentElement) {
                if (all(box,'textarea').filter(editorOnly).length !== 1) break;
                const text = compact(box.textContent);
                const marker = text.indexOf('(редактировать)');
                if (marker>=0 && labels.includes(captionKey(text.slice(0,marker)))) return true;
                if (id==='life' || id==='objective') {
                    const headings = all(box,'legend,label,[cmptype="Label"],span,th,td,div').filter(editorOnly);
                    if (headings.some(node=>{
                        if (node.contains(area)) return false;
                        const text = compact(node.textContent);
                        return (text.endsWith('(редактировать)') || node.matches('legend,label,[cmptype="Label"]')) &&
                            labels.includes(captionKey(text.replace(/\(редактировать\)$/,'')));
                    })) return true;
                }
            }
            return false;
        });
        const area = one(matches);
        const reason = !area ? 'Поле выписки не определено' : area.disabled || area.readOnly ? 'Поле недоступно' :
            area.value.trim() ? 'Поле уже заполнено' : '';
        return {area,reason};
    }
    function target(form,id) {
        const {area,reason} = locate(form,id);
        return reason ? null : area;
    }
    const ctx = identify();
    if (!ctx || ctx.error || action === 'probe') return ctx && (ctx.error ? ctx : {ready:true});
    const marker = Symbol.for('FillBARS.discharge.preview');
    const changed = {error:'Форма или история изменилась. Подготовьте черновик заново.'};
    function current() {
        const now = identify();
        return now?.form === ctx.form && now.signature === ctx.signature && ctx.form[marker] === request.token;
    }
    if (action === 'apply') {
        if (!request.token || request.signature !== ctx.signature || !current()) return changed;
        const entries = Object.entries(request.values);
        const pending = entries.map(([id,text]) => [Object.hasOwn(definitions,id) && target(ctx.form,id), text]);
        if (!pending.length || pending.some(([area,text]) => !area || !text.trim() ||
            (area.maxLength >= 0 && text.length > area.maxLength)) || new Set(pending.map(([area])=>area)).size !== pending.length)
            return {error:'Одно из полей занято, недоступно или текст слишком длинный. Обновите черновик.'};
        let count = 0;
        for (const [area,text] of pending) {
            if (!current() || !ctx.form.contains(area) || area.value.trim() || area.readOnly || area.disabled)
                return {error:'Перенос прерван. Проверьте уже перенесённые поля ('+count+').'};
            const control = area.closest('[template_field][name]');
            const page = api.pageOf(ctx.form,'UniversalTemplate/UniversalTemplate');
            const name = control?.getAttribute('name');
            if (name && control.closest('[formname]')===ctx.form && typeof page?.setValue === 'function' &&
                all(ctx.form,'[name]').filter(el=>el.getAttribute('name')===name).length===1) {
                page.setValue(name,text);
                if (!current() || !ctx.form.contains(area) || (area.value.trim() && area.value!==text))
                    return {error:'БАРС изменил поле при переносе. Проверьте текст в форме.'};
            }
            if (!area.value.trim()) Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,text);
            for (const event of ['input','change','blur']) area.dispatchEvent(new Event(event,{bubbles:true}));
            count++;
        }
        if (!current() || pending.some(([area,text])=>!ctx.form.contains(area) || area.value !== text))
            return {error:'БАРС не подтвердил текст. Проверьте поля вручную.'};
        delete ctx.form[marker];
        return {count};
    }
    if (action !== 'preview' || !request.token) return changed;
    ctx.form[marker] = request.token;
    return preview();
    async function preview() {
        const reader = api.createDatasetReader();
        const warnings = [], groups = [];
        const variables = {DISEASECASE:ctx.caseId};
        async function read(label,form,ds,fields,params=variables,options={}) {
            if (!current()) return [];
            const controller = new AbortController();
            const timer = setTimeout(()=>controller.abort(),10000);
            try { return await reader(form,ds,fields,params,options,controller.signal); }
            catch { warnings.push(label+' — ошибка чтения БАРС'); return []; }
            finally { clearTimeout(timer); }
        }
        function add(id,lines,source='') {
            const title = definitions[id][0];
            const items = [...new Set(lines.filter(Boolean))];
            if (!target(ctx.form,id)) warnings.push(title+' — поле занято или не найдено');
            else if (!items.length) warnings.push(title+' — нет данных');
            else groups.push({id,title,source,items});
        }
        const grid = one(all(document,'[name="GRID_DIRECTION_OBSERVATIONS"][cmptype="Grid"]'));
        const wrapper = 'ArmPatientsInDep/Wrappers/direction_observations';
        let visits;
        try { visits = grid && api.pageOf(grid,wrapper)?.getDataSet?.('DS_DIRECTION_OBSERVATIONS',false)?.data; }
        catch { /* The underlying grid can be unloaded while the editor is open. */ }
        function candidates(rows) {
            const found = new Map();
            for (const row of Array.isArray(rows) ? rows : []) {
                if (clean(row.DISEASECASE) !== ctx.caseId || clean(row.SERV_STATUS) !== '1' || !/^[1-9]\d*$/.test(clean(row.VIS_ID))) continue;
                const name = clean(row.SERVICE_NAME).toLowerCase().replace(/[,\s‐‑–—-]+/g,' ');
                if (name === 'осмотр лечащим врачом врачом специалистом заведующим отделением лечащим врачом совместно с врачом специалистом лечащим врачом совместно с заведующим отделением')
                    found.set(clean(row.VIS_ID),row);
            }
            return [...found.values()];
        }
        let sources = candidates(visits);
        if (!sources.length || visits.length >= 10) {
            const rows = await read('Список осмотров',wrapper,'DS_DIRECTION_OBSERVATIONS',
                ['DISEASECASE','SERV_STATUS','VIS_ID','SERVICE_NAME','VISIT_DATE'],
                {HH_ID:ctx.key.split('|')[2],HIDE_DIRECTIONS_OBSERVATIONS:'1',HH_DEP_ID:''},
                {_c:'100',_s:'1',_pageNum:'0','_srt[VISIT_DATE_SORT]':'1'});
            sources = candidates([...sources,...rows]);
        }
        if (!sources.length) warnings.push('Не найден завершённый «Осмотр лечащим врачом, врачом-специалистом, заведующим отделением…» этой госпитализации.');
        let historyFields;
        for (const first of sources) {
            const ids = ['complaints','illness','life','objective','local'];
            const destinations = new Map(ids.map(id=>[id,locate(ctx.form,id)]));
            const aliases = new Map(ids.map(id=>{
                const names = definitions[id].slice(1);
                const field = destinations.get(id).area?.closest('[template_field]')?.getAttribute('template_field');
                if (field && /^[a-z0-9_]+$/i.test(field) && !ids.some(other=>other!==id && definitions[other].includes(field.toUpperCase())))
                    names.unshift(field,field.toUpperCase());
                return [id,names];
            }));
            const codes = ids.flatMap(id=>aliases.get(id));
            const source = clean(first.VISIT_DATE)+' '+clean(first.SERVICE_NAME);
            const fields = [...new Set([...codes,'F_CODE','F_VALUE'])];
            const visit = clean(first.VIS_ID);
            const values = new Map();
            const matchFor = id=>aliases.get(id).find(key=>values.has(key));
            function collect(rows, allowed) {
                for (const row of rows) {
                    for (const [key,raw] of row.F_CODE ? [[row.F_CODE,row.F_VALUE]] : Object.entries(row)) {
                        const code = clean(key).toUpperCase();
                        if (allowed && !allowed.has(code)) continue;
                        const value = String(raw ?? '').trim().replace(/\r\n?/g,'\n');
                        if (!value) continue;
                        if (!values.has(code)) values.set(code,new Set());
                        values.get(code).add(value);
                    }
                }
            }
            const start = warnings.length;
            collect(await read(source,'Reports/Visit/DataSets/VISIT_FIELDS','DS_VISIT_FIELDS',fields,{VISIT:visit}));
            const requested = ['life','objective'];
            const needed = () => requested.filter(id=>!matchFor(id));
            const captions = new Map();
            if (needed().length) {
                // Both ordinary reports use D_V_VISIT_FIELDS_REP. Read long text and
                // labelled container fields separately, always scoped to the chosen visit.
                const optional = async (...args) => {
                    if (!current()) return [];
                    const controller = new AbortController();
                    const timer = setTimeout(()=>controller.abort(),8000);
                    try { return await reader(...args,{},controller.signal); }
                    catch { return []; }
                    finally { clearTimeout(timer); }
                };
                historyFields ??= optional('DiseaseCase/visit_history','DsVisitFields',
                    ['VISIT_ID','F_CODE','F_NAME','FIELD_VALUE'],{DISEASECASE_ID:ctx.caseId});
                const [long, labelled] = await Promise.all([
                    optional('Reports/UniversalDataSets/visit_clob','fields_clob',fields,{REP_VISIT_ID:visit}),
                    historyFields
                ]);
                const original = new Set(values.keys());
                const takeNew = rows => {
                    const extra = rows.flatMap(row=>row.F_CODE?[row.F_CODE]:Object.keys(row))
                        .map(key=>clean(key).toUpperCase()).filter(key=>!original.has(key));
                    collect(rows,new Set(extra));
                };
                takeNew(long);
                for (const row of labelled) {
                    if (clean(row.VISIT_ID)!==visit || !row.F_CODE || !clean(row.FIELD_VALUE)) continue;
                    const code = clean(row.F_CODE).toUpperCase();
                    captions.set(code,clean(row.F_NAME));
                    takeNew([{F_CODE:code,F_VALUE:row.FIELD_VALUE}]);
                }
                for (const id of needed()) {
                    const matches = [...captions].filter(([code,label])=>
                        labelsFor(id).includes(captionKey(label)) &&
                        !ids.some(other=>other!==id && aliases.get(other).includes(code)));
                    if (matches.length===1) aliases.get(id).push(matches[0][0]);
                }
            }
            const missing = ids.filter(id=>!matchFor(id));
            if (missing.length) {
                const allowed = new Set(missing.flatMap(id=>aliases.get(id)).map(code=>code.toUpperCase()));
                const backup = await read(source,'Reports/Visit/DataSets/VISIT_REPORT','fields',fields,{REP_VISIT_ID:visit});
                collect(backup,allowed);
                if (backup.length && values.size) warnings.splice(start);
            }
            for (const id of ids) {
                const [title] = definitions[id];
                const {reason} = destinations.get(id);
                const match = matchFor(id);
                const value = match && one([...values.get(match)]);
                if (value) groups.push({id,title,source,visit,items:[value],reason});
                else {
                    const options = requested.includes(id) ? [...values].flatMap(([code,texts])=>{
                        if (ids.some(other=>other!==id && aliases.get(other).includes(code))) return [];
                        return [...texts].filter(text=>/[а-яёa-z]{2}/i.test(text)).map(text=>({
                            label:captions.get(code)||code,text
                        }));
                    }) : [];
                    if (options.length) groups.push({id,title,source,visit,reason,options,items:[]});
                    else warnings.push(clean(first.VISIT_DATE)+' '+title+' — '+(match?'несколько значений в осмотре':'в осмотре не найден текст'));
                }
            }
        }
        const labs = await read('Анализы','ArmPatientsInDep/Wrappers/analyses','DS_ANALYSES',
            ['ID','DISEASECASE','RES','SERVICE_NAME','SVISIT_DATE'],{...variables,HH_DEP_ID:''},
            {_c:'100',_s:'1',_pageNum:'0','_srt[VISIT_DATE]':'-1','_srt[ID]':'-2'});
        add('labs',labs.filter(row=>String(row.DISEASECASE)===ctx.caseId && row.SVISIT_DATE && row.SERVICE_NAME)
            .map(row=>{
                // Preserve both comparison signs, even in a line like "A <5; B >10".
                const template = document.createElement('template');
                template.innerHTML = String(row.RES || '').replace(/<br\s*\/?\s*>/gi,'\n');
                const result = template.content.textContent.split('\n').map(clean).filter(Boolean).join('; ');
                return result && clean(row.SVISIT_DATE)+' '+clean(row.SERVICE_NAME)+' — '+result;
            }),'До 100 последних направлений');
        for (const [id,type] of [['operations','operation'],['research','research'],['advice','advice']]) {
            const rows = await read(definitions[id][0],'Visit/Epicrisis/epicris_'+type,'DS_'+type.toUpperCase(),
                ['SERVICE_NAME','VISIT_DATE','VISIT_ID']);
            add(id,rows.filter(row=>row.VISIT_DATE && row.SERVICE_NAME && /^\d+$/.test(row.VISIT_ID))
                .map(row=>clean(row.VISIT_DATE)+' '+clean(row.SERVICE_NAME)),'Дата и название услуги без протокола');
        }
        return current() ? {groups,warnings,signature:ctx.signature,number:ctx.number} : changed;
    }
}
