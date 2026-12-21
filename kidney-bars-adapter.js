/* Read-only, patient-scoped access to BARS history, constitution and lab datasets. */
(function(scope){
    'use strict';
    const tidy=value=>String(value??'').replace(/\s+/g,' ').trim();
    function pageOf(element,name){
        for(let node=element;node;node=node.parentElement){
            const page=node.form?.page||node.jsParent?.page||node.DForm?.page||node.D3Form?.page||node.page;
            if(page&&!page.destroyed&&typeof page.getVar==='function')return page;
        }
        return [...(scope.SYS_pages||[]),...(scope.SYS_pages_window||[])].find(item=>
            item?.form?.name===name&&item.form.containerForm?.contains(element))?.form;
    }
    const get=(page,name)=>{try{return tidy(page?.getVar?.(name));}catch(_){return '';}};
    const caption=(page,element,name)=>{try{return tidy(page?.getCaption?.(name)||element?.querySelector(`[name="${name}"]`)?.textContent);}catch(_){return '';}};
    function createDatasetReader(){
        const forms=new Map();
        function nativeUrl(endpoint, form) {
            // The native forms use the document base. D3 also exposes its own getform.php.
            const url = new scope.URL(endpoint, scope.document.baseURI);
            if (url.origin !== scope.location.origin) throw new Error('Неподдерживаемый адрес БАРС');
            url.searchParams.set('Form', form);
            const native = scope.D3Api;
            for (const [key, value] of Object.entries({
                theme: scope.SYS_current_theme, cache: native?.SYS_CACHE_UID,
                cache_enabled: native?.cache_enabled, session_cache: native?.session_cache
            })) if (value != null) url.searchParams.set(key, value);
            url.searchParams.set('modal', '1');
            return url;
        }

        async function nativePost(url, params, signal) {
            const response = await scope.fetch(url, {
                method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
                headers: { Method: `POST ${url.pathname.split('/').at(-1)}${url.search} HTTP/1.1`,
                    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: new scope.URLSearchParams(params)
            });
            if (!response.ok) throw new Error('Запрос БАРС завершился с ошибкой');
            return response;
        }

        async function formDataset(form, name, variables, signal) {
            const key = `${form}:${name}`;
            const url = nativeUrl('getform.php', form);
            const runtimeKey = url.href;
            const cached = forms.get(key);
            if (cached?.runtimeKey === runtimeKey) return cached;
            const response = await nativePost(url, {}, signal);
            // Read the active deployment's bindings and form cache without mounting its UI.
            const template = scope.document.createElement('template');
            template.innerHTML = await response.text();
            const descriptors = [...template.content.querySelectorAll('[cmptype="sysinfo"] dataset')]
                .filter(element => element.getAttribute('name') === name);
            if (descriptors.length !== 1) throw new Error('Набор данных отсутствует в форме БАРС');
            const descriptor = descriptors[0];
            const bindings = [...descriptor.querySelectorAll('var[get][src]')];
            const names = Object.fromEntries(Object.keys(variables).map(source => {
                const matches = bindings.filter(binding => binding.getAttribute('src').toLowerCase() === source.toLowerCase());
                const target = matches.length === 1 ? matches[0].getAttribute('get') : '';
                if (!/^[a-z0-9_]+$/i.test(target)) throw new Error('БАРС не подтвердил привязку параметров');
                return [source, target];
            }));
            if (new Set(Object.values(names)).size !== Object.keys(names).length) throw new Error('БАРС вернул неоднозначные привязки');
            // Only cache the form definition, never identifiers from the first patient.
            const metadata = { runtimeKey, formCache: response.headers.get('FormCache'), mode: descriptor.getAttribute('mode'),
                bindings: names };
            forms.set(key, metadata);
            return metadata;
        }

        async function dataset(form, name, fields, variables, extras, signal) {
            const metadata = await formDataset(form, name, variables, signal);
            const url = nativeUrl('getdata.php', form);
            url.searchParams.set('baseForm', form);
            if (metadata.formCache) url.searchParams.set('FormCache', metadata.formCache);
            const params = Object.fromEntries(Object.entries(variables).map(([source, value]) => [metadata.bindings[source], value]));
            if (metadata.mode) params.mode = metadata.mode;
            const response = await nativePost(url, { DataSet: name, ...params, ...extras }, signal);
            const xml = new scope.DOMParser().parseFromString(await response.text(), 'text/xml');
            const root = xml.documentElement;
            if (root.tagName !== 'DataSet' || root.getAttribute('name') !== name || root.querySelector('Error, ERROR_REQUEST')) {
                throw new Error('БАРС вернул неизвестный ответ');
            }
            // A pivoted visit report uses the hospital's own template codes as XML tags.
            const visitColumns = (name === 'DS_VISIT_FIELDS' && form === 'Reports/Visit/DataSets/VISIT_FIELDS') ||
                (name === 'fields_clob' && form === 'Reports/UniversalDataSets/visit_clob');
            return [...root.children].filter(child => child.tagName === 'row').map(row =>
                Object.fromEntries([...row.children].filter(cell => fields.includes(cell.tagName) ||
                    (visitColumns && fields.includes('F_VALUE') && /^[a-z][a-z0-9_]{1,99}$/i.test(cell.tagName)))
                    .map(cell => [cell.tagName, cell.textContent])));
        }

        dataset.clear=()=>forms.clear();
        return dataset;
    }
    function resultLines(row){
        return String(row.RES||'').replace(/<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'')
            .replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\u00a0/g,' ').split(/[;\n]/);
    }
    function labTime(value){
        const match=tidy(value).match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
        if(!match)return NaN;
        const [,day,month,year,hour='0',minute='0',second='0']=match;
        const date=new Date(+year,+month-1,+day,+hour,+minute,+second);
        return date.getFullYear()===+year&&date.getMonth()===+month-1&&date.getDate()===+day
            &&date.getHours()===+hour&&date.getMinutes()===+minute&&date.getSeconds()===+second?+date:NaN;
    }
    function sortLabRows(rows){
        const stamp=row=>{
            const visit=labTime(row.SVISIT_DATE),registered=labTime(row.SREG_DATE);
            return Number.isFinite(visit)?visit:Number.isFinite(registered)?registered:-Infinity;
        };
        // Native DS_ANALYSES may retain registration order even when visit-date
        // sorting was requested. Never let response order choose a lab reading.
        return [...rows].sort((a,b)=>{
            const primary=stamp(b)-stamp(a);
            if(primary)return primary;
            const secondary=(labTime(b.SREG_DATE)||-Infinity)-(labTime(a.SREG_DATE)||-Infinity);
            if(secondary)return secondary;
            if(/^\d+$/.test(tidy(a.ID))&&/^\d+$/.test(tidy(b.ID))){
                const left=BigInt(a.ID),right=BigInt(b.ID);
                return left<right?1:left>right?-1:0;
            }
            return 0;
        });
    }
    function creatinineFromRows(rows){
        for(const row of sortLabRows(rows)){
            const raw=String(row.RES||'');
            if(!raw||!/<|креатинин/i.test(raw))continue;
            for(const line of resultLines(row)){
                if(/креатинин\s+(?:мочи|в\s+моче|суточной)/i.test(line))continue;
                const match=line.match(/(?:^|\s)креатинин(?:\s+\([^)]{0,45}\))?(?:\s+в\s+сыворотке)?\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(мкмоль\s*\/\s*л|ммоль\s*\/\s*л|µmol\s*\/\s*l|μmol\s*\/\s*l|umol\s*\/\s*l|mmol\s*\/\s*l|мг\s*\/\s*дл|mg\s*\/\s*dl)(?=$|\s|[,;])/i);
                if(match)return {creatinine:match[1].replace(',','.'),creatinineUnit:match[2].replace(/\s/g,''),creatinineDate:tidy(row.SVISIT_DATE||row.SREG_DATE||''),labService:tidy(row.SERVICE_NAME||'')};
            }
        }
        return {};
    }
    function hemoglobinFromRows(rows){
        for(const row of sortLabRows(rows)){
            if(!/гемоглобин/i.test(String(row.RES||'')))continue;
            for(const line of resultLines(row)){
                const match=line.match(/(?:^|\s)гемоглобин\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(г\s*\/\s*л|g\s*\/\s*l|г\s*\/\s*дл|g\s*\/\s*dl)(?=$|\s|[,;])/i);
                if(match)return {hemoglobin:match[1].replace(',','.'),hemoglobinUnit:match[2].replace(/\s/g,''),hemoglobinDate:tidy(row.SVISIT_DATE||row.SREG_DATE||''),hemoglobinService:tidy(row.SERVICE_NAME||'')};
            }
        }
        return {};
    }
    function glucoseFromRows(rows){
        for(const row of sortLabRows(rows)){
            if(!/глюкоза/i.test(String(row.RES||'')))continue;
            for(const line of resultLines(row)){
                if(/глюкоза\s+(?:в\s+)?моч[иеы]/i.test(line))continue;
                const match=line.match(/(?:^|\s)глюкоза(?:\s+(?:крови|в\s+сыворотке|в\s+плазме))?\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(ммоль\s*\/\s*л|mmol\s*\/\s*l|мг\s*\/\s*дл|mg\s*\/\s*dl)(?=$|\s|[,;])/i);
                if(match)return {glucose:match[1].replace(',','.'),glucoseUnit:match[2].replace(/\s/g,''),glucoseDate:tidy(row.SVISIT_DATE||row.SREG_DATE||''),glucoseService:tidy(row.SERVICE_NAME||'')};
            }
        }
        return {};
    }
    function clinicalLabsFromRows(rows) {
        const markers = {
            urea: /^(?:мочевина(?:\s+(?:крови|в\s+сыворотке|в\s+плазме))?)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(ммоль\s*\/\s*л|mmol\s*\/\s*l)(?=$|\s|[,;])/i,
            whiteCells: /^(?:лейкоциты(?:\s*\(WBC\))?|WBC)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*((?:[xх×*]\s*)?10\s*(?:\^\s*9|9|⁹)\s*\/\s*[лl]|K\s*\/\s*(?:мкл|[µμu]l))(?=$|\s|[,;])/i,
            neutrophils: /^(?:нейтрофилы(?:\s*\((?:NEUT|NEU)%?\))?(?:\s*%|\s+относительное количество)?|(?:NEUT|NEU)\s*%)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(%)(?=$|\s|[,;])/i,
            crp: /^(?:с[-‑– ]реактивный белок(?:\s*\(СРБ\))?|СРБ|CRP)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(мг\s*\/\s*л|mg\s*\/\s*l)(?=$|\s|[,;])/i,
            albumin: /^(?:альбумин(?:\s+(?:крови|в сыворотке))?|albumin)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(г\s*\/\s*л|g\s*\/\s*l)(?=$|\s|[,;])/i,
            sodium: /^(?:натрий(?:\s+(?:крови|в сыворотке))?|sodium|Na)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(ммоль\s*\/\s*л|mmol\s*\/\s*l)(?=$|\s|[,;])/i,
            hematocrit: /^(?:гематокрит(?:\s*\(HCT\))?|HCT)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(%)(?=$|\s|[,;])/i,
            bilirubin: /^(?:билирубин\s+общий|общий\s+билирубин)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(мкмоль\s*\/\s*л|[µμu]mol\s*\/\s*l)(?=$|\s|[,;])/i,
            platelets: /^(?:тромбоциты(?:\s*\(PLT\))?|PLT)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*((?:[xх×*]\s*)?10\s*(?:\^\s*9|9|⁹)\s*\/\s*[лl]|K\s*\/\s*(?:мкл|[µμu]l))(?=$|\s|[,;])/i,
            ph: /^(?:pH|рН)\s+артериальной крови\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*()(?=$|\s|[,;])/i,
            pao2: /^(?:PaO₂|PaO2|pO2\s+артериальной крови)\s*[:—-]\s*(\d+(?:[,.]\d+)?)\s*(мм\s*рт\.?\s*ст\.?|mmHg)(?=$|\s|[,;])/i
        };
        const latest = {};
        for (const row of sortLabRows(rows)) {
            const date = [row.SVISIT_DATE, row.SREG_DATE].map(tidy).find(value => Number.isFinite(labTime(value)));
            if (!date) continue;
            for (const line of resultLines(row).map(tidy)) {
                for (const [key, pattern] of Object.entries(markers)) {
                    if (latest[key]) continue;
                    const match = line.match(pattern);
                    if (match) latest[key] = { value: Number(match[1].replace(',', '.')), unit: match[2], date };
                }
            }
        }
        return latest;
    }
    function clinicalVitalsFromDiary(fields) {
        if (!fields) return {};
        const date = tidy(fields.VISIT_DATE + ' ' + fields.VISIT_TIME);
        const timestamp = labTime(date);
        if (!/\d{1,2}:\d{2}/.test(date) || !Number.isFinite(timestamp) || timestamp > Date.now()) return {};
        const result = {};
        const save = (key, value, unit) => { result[key] = { value: Number(value.replace(',', '.')), unit, date }; };
        const temperature = tidy(fields.TEMPERATURE).match(/^(\d{2}(?:[,.]\d+)?)(?:\s*°\s*[CС])?$/i);
        const respiration = tidy(fields.THD).match(/^(\d{1,3})(?:\s*(?:(?:дых)?\s*\/\s*мин\.?|в\s+мин\.?))?$/i);
        const pulse = tidy(fields.THSS).match(/^(\d{1,3})(?:\s*(?:(?:уд)?\s*\/\s*мин\.?|в\s+мин\.?))?$/i);
        const pressure = tidy(fields.AD).match(/^(\d{1,3})\s*\/\s*(\d{1,3})(?:\s*мм\s*рт\.?\s*ст\.?)?$/i);
        if (temperature) save('temperature', temperature[1], '°C');
        if (respiration) save('respiratory', respiration[1], 'в мин.');
        if (pulse) save('pulse', pulse[1], 'в мин.');
        if (pressure && Number(pressure[2]) > 0 && Number(pressure[1]) >= Number(pressure[2])) {
            save('systolic', pressure[1], 'мм рт. ст.');
            save('diastolic', pressure[2], 'мм рт. ст.');
        }
        return result;
    }

    function clinicalCoreLabs(history) {
        const conversions = {
            creatinine: { unit: 'мкмоль/л', scales: { 'мкмоль/л': 1, 'µmol/l': 1, 'μmol/l': 1, 'umol/l': 1, 'ммоль/л': 1000, 'mmol/l': 1000, 'мг/дл': 88.4, 'mg/dl': 88.4 } },
            hemoglobin: { unit: 'г/л', scales: { 'г/л': 1, 'g/l': 1, 'г/дл': 10, 'g/dl': 10 } },
            glucose: { unit: 'ммоль/л', scales: { 'ммоль/л': 1, 'mmol/l': 1, 'мг/дл': 1 / 18, 'mg/dl': 1 / 18 } }
        };
        const result = {};
        for (const [marker, { unit, scales }] of Object.entries(conversions)) {
            const data = (history[marker] || []).map(item => ({
                value: Number(item.value) * scales[item.unit.toLowerCase()], unit, date: item.date
            })).filter(item => Number.isFinite(item.value) && Number.isFinite(labTime(item.date)));
            if (!data.length) continue;
            result[marker] = data[0];
            if (marker !== 'creatinine' || !data[0].date.includes(':')) continue;
            const current = labTime(data[0].date);
            for (const [key, hours] of [['creatinine48', 48], ['baseline7', 168]]) {
                const eligible = data.slice(1).filter(item => item.date.includes(':') && labTime(item.date) < current
                    && current - labTime(item.date) <= hours * 3600000);
                if (eligible.length) result[key] = eligible.reduce((lowest, item) => item.value < lowest.value ? item : lowest);
            }
        }
        return result;
    }
    function weightFromRows(rows){
        for(const row of rows){
            const name=tidy(row.ANTHROP_NAME||row.ANTHROP).toLowerCase();
            if(!/^(?:масса\s+тела|вес(?:\s+тела)?)(?:\s*\([^)]*\))?$/.test(name))continue;
            const unit=tidy(row.MEAS).toLowerCase();
            const value=tidy(row.A_VALUE).replace(',','.');
            if(!/^(?:кг\.?|kg)$/.test(unit)||!/^\d+(?:\.\d+)?$/.test(value))continue;
            const weight=Number(value);
            if(weight>=2&&weight<=400)return {weight:String(weight),weightSource:'Общие сведения'};
        }
        return {};
    }
    function heightFromRows(rows){
        for(const row of rows){
            const name=tidy(row.ANTHROP_NAME||row.ANTHROP).toLowerCase();
            if(!/^(?:рост|длина тела)(?:\s*\([^)]*\))?$/.test(name))continue;
            const unit=tidy(row.MEAS).toLowerCase();
            const raw=tidy(row.A_VALUE).replace(',','.');
            if(!/^\d+(?:\.\d+)?$/.test(raw))continue;
            const value=Number(raw),height=/^(?:см\.?|cm)$/.test(unit)?value:/^(?:м\.?|m)$/.test(unit)?value*100:NaN;
            if(Number.isFinite(height)&&height>=50&&height<=250)return {height:String(Number(height.toFixed(4))),heightSource:'Общие сведения'};
        }
        return {};
    }
    function findHistory(){
        try{if(scope.frameElement?.hasAttribute('data-fillbars-background')||scope.frameElement?.hasAttribute('data-fillbars-patient-details'))return {historyFound:false};}catch(_){return {historyFound:false};}
        const allHistories=Array.from(scope.document.querySelectorAll('.hosp_history_new')).filter(element=>element.isConnected);
        const visibleHistories=allHistories.filter(element=>{
            const r=element.getBoundingClientRect();return r.width>0&&r.height>0&&scope.getComputedStyle(element).visibility!=='hidden';
        });
        // BARS may hide the history underneath its laboratory/overview modal.
        // A hidden history is safe only when it is the sole loaded history.
        const histories=visibleHistories.length?visibleHistories:allHistories;
        if(histories.length>1)return {historyFound:true,error:'Открыто несколько историй болезни. Оставьте одну активную историю.'};
        const history=histories[0],page=pageOf(history,'ArmPatientsInDep/hosp_history_new');
        if(!history||!page)return {historyFound:false};
        const ids=['AGENT','PERSMEDCARD','HH_ID'].map(name=>get(page,name));
        if(ids.some(id=>!id))return {historyFound:true,error:'Не загружены идентификаторы истории болезни.'};
        return { historyFound:true, history, page, ids, historyKey:[...ids,get(page,'DISEASECASE'),get(page,'HH_DEP_ID')].join('|') };
    }
    function readHistoryContext(){
        const {historyFound, historyKey, error}=findHistory();
        return {historyFound, historyKey, error};
    }
    function diaryIdentity(page, history){
        return { fullName: caption(page, history, 'PAT_FIO'), history: caption(page, history, 'HH_PREF_NUMB') };
    }
    function appendClinicalNote(historyKey, text){
        const found=findHistory();
        if(!historyKey || found.historyKey !== historyKey) return { ok:false, message:'История болезни сменилась перед вставкой.' };
        return scope.__FillBARSCardForegroundPage?.execute({
            action:'appendClinicalNote', text, context:diaryIdentity(found.page, found.history)
        });
    }
    async function read({timeout=8000}={}){
        const found=findHistory();
        const {history, page, ids, historyKey: original}=found;
        if(!history)return found;
        const caseId=get(page,'DISEASECASE');
        const identity=()=>['AGENT','PERSMEDCARD','HH_ID','DISEASECASE','HH_DEP_ID'].map(name=>get(page,name)).join('|');
        const current=()=>history.isConnected&&identity()===original;
        const birthDate=caption(page,history,'PAT_BDATE').match(/\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}/)?.[0]||'';
        const data={historyFound:true,sex:caption(page,history,'PAT_SEX')||get(page,'NSEX'),birthDate,warnings:[],
            clinicalContext: {
                historyKey: original,
                historyNumber: caption(page, history, 'HH_PREF_NUMB'),
                icdCode: caption(page,history,'MKB_CLINIC') || caption(page,history,'MKB_DEP') || caption(page,history,'MKB_FINAL')
            } };
        const reader=createDatasetReader();
        async function dataset(form,name,fields,variables,extras={}){
            if(!current())throw new Error('Пациент изменился во время чтения исследований.');
            const controller=new scope.AbortController();
            const timer=scope.setTimeout(()=>controller.abort(),timeout);
            try{
                const rows=await reader(form,name,fields,variables,extras,controller.signal);
                if(!current())throw new Error('Пациент изменился во время чтения исследований.');
                return rows;
            }catch(error){
                if(!current())throw error;
                data.warnings.push(name+': '+String(error.message||error));
                return [];
            }finally{scope.clearTimeout(timer);}
        }
        // Read only dataset definitions and data; never mount forms whose onshow
        // actions inherit the unrelated active laboratory-order context.
        const constitution=await dataset('ArmPatientsInDep/patients_information','DS_CONSITUTION_SPS',
            ['ANTHROP_NAME','A_VALUE','MEAS'],{AGENT:ids[0]});
        Object.assign(data,weightFromRows(constitution),heightFromRows(constitution));
        // A visible laboratory window can contain only the currently selected department,
        // an active filter or another episode of the same patient's treatment.
        // Read a separate dataset without modifying that window or its filters.
        const allLabs=caseId?await dataset('ArmPatientsInDep/Wrappers/analyses','DS_ANALYSES',
            ['ID','DISEASECASE','HH_DEP','RES','SERVICE_NAME','SVISIT_DATE','SREG_DATE'],
            {DISEASECASE:caseId,HH_DEP_ID:''},{_c:'100',_s:'1',_pageNum:'0',
                '_srt[VISIT_DATE]':'-1','_srt[REG_DATE]':'-2','_srt[ID]':'-3'}):[];
        const labs=sortLabRows(allLabs.filter(row=>tidy(row.DISEASECASE)===caseId));
        data.clinicalLabs = clinicalLabsFromRows(labs);
        try {
            const diary = scope.FillBARSCardAdapter?.create().readOpenVitals(diaryIdentity(page, history));
            data.clinicalVitals = clinicalVitalsFromDiary(diary);
        } catch { data.clinicalVitals = {}; } // The opened form may belong to another episode or be incomplete.
        if(!caseId)data.warnings.push('Не определён текущий случай госпитализации. Анализы не загружены.');
        if(allLabs.length&&!labs.length)data.warnings.push('БАРС не подтвердил принадлежность анализов текущей госпитализации.');
        data.labHistory={creatinine:[],hemoglobin:[],glucose:[]};
        for(const row of labs){
            for(const [key,parse] of [['creatinine',creatinineFromRows],['hemoglobin',hemoglobinFromRows],['glucose',glucoseFromRows]]){
                const result=parse([row]);
                if(result[key])data.labHistory[key].push({value:result[key],unit:result[key+'Unit'],date:result[key+'Date'],service:result[key+'Service']||result.labService||''});
            }
        }
        data.labHistoryRowCount=labs.length;
        Object.assign(data.clinicalLabs, clinicalCoreLabs(data.labHistory));
        Object.assign(data,creatinineFromRows(labs));
        Object.assign(data,hemoglobinFromRows(labs));
        Object.assign(data,glucoseFromRows(labs));
        if(!current())throw new Error('Пациент изменился во время чтения исследований.');
        if(!data.weight)data.warnings.push('Масса тела не найдена в Общих сведениях. Проверьте осмотр приёмного отделения или введите её вручную.');
        if(!data.height)data.warnings.push('Рост не найден в Общих сведениях. Введите проверенный рост вручную для расчёта ИМТ.');
        if(!data.creatinine)data.warnings.push('Креатинин с единицей измерения не найден среди последних 100 лабораторных направлений.');
        if(!data.hemoglobin)data.warnings.push('Гемоглобин с единицей измерения не найден среди последних 100 лабораторных направлений.');
        if(!data.glucose)data.warnings.push('Глюкоза с единицей измерения не найдена среди последних 100 лабораторных направлений.');
        return data;
    }
    const api={read,readHistoryContext,appendClinicalNote,createDatasetReader,pageOf,resultLines,sortLabRows,creatinineFromRows,hemoglobinFromRows,glucoseFromRows,weightFromRows,heightFromRows,clinicalLabsFromRows,clinicalVitalsFromDiary,clinicalCoreLabs};scope.FillBARSKidneyBars=api;
    if(typeof module!=='undefined')module.exports=api;
})(globalThis);
