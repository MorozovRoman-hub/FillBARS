const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const service = 'Осмотр лечащим врачом, врачом-специалистом, заведующим отделением, лечащим врачом совместно с врачом-специалистом, лечащим врачом совместно с заведующим отделением';

function fixture() {
    const {window:w} = new JSDOM('<div class="hosp_history_new"></div><div name="GRID_DIRECTION_OBSERVATIONS" cmptype="Grid"></div>'+
        '<section>Добавление приема — Тест Тестов<div cmptype="Form" formname="UniversalTemplate/UniversalTemplate">'+
        '<div name="Ctrl_SERVICE"><input value="Выписной эпикриз"></div><span name="Ctrl_DISEASECASES">Стационар № А123 D</span>'+
        '<div template_field="CA_COMPLAINTS"><textarea id="symptoms"></textarea></div>'+
        '<div>Проведенные Анализы (Редактировать)<span>Чужой шаблон</span><textarea id="labs"></textarea></div>'+
        '<div>Проведенные операции (Редактировать)<textarea id="op">Текст врача</textarea></div></div></section>',
        {runScripts:'outside-only',url:'http://example.test/'});
    const el = selector => w.document.querySelector(selector);
    el('[formname]').getClientRects = ()=>[{}];
    w.eval(source('kidney-bars-adapter.js'));
    el('.hosp_history_new').page = {
        getVar:key=>({AGENT:1,PERSMEDCARD:2,HH_ID:3,DISEASECASE:4,HH_DEP_ID:5})[key],
        getCaption:key=>key==='PAT_FIO'?'Тест Тестов':'А123'
    };
    el('[cmptype=Grid]').page = {getVar(){},getDataSet:()=>({data:[
        {DISEASECASE:4,SERV_STATUS:1,VIS_ID:7,SERVICE_NAME:service}
    ]})};
    w.FillBARSKidneyBars.createDatasetReader = ()=>async (form,ds,fields,vars)=>{
        if (ds==='DS_VISIT_FIELDS' && vars.VISIT==='7') return [{CA_COMPLAINTS:'Строка 1\nСтрока 2'}];
        if (vars.DISEASECASE!=='4') throw Error();
        if (ds==='DS_ANALYSES') return [4,9].map(n=>({DISEASECASE:n,SVISIT_DATE:'10.01.2026',SERVICE_NAME:'Тест',RES:'Значение '+n+'<br>A <5; B &gt;10'}));
        return [{VISIT_DATE:'10.01.2026',SERVICE_NAME:'Тест',VISIT_ID:2}];
    };
    const run = w.eval('('+source('discharge.js')+')');
    return {w,el,run};
}

function openPopup(run) {
    const popup = new JSDOM(source('popup.html'),{runScripts:'outside-only'}).window;
    popup.chrome = {tabs:{query:async()=>[{id:1}]},scripting:{
        executeScript:async ({args})=>args?[{documentId:'doc',result:await run(...args)}]:[]
    }};
    popup.dischargeAction=run;
    popup.eval(source('discharge-popup.js'));
    return popup;
}
test('Черновик и перенос через popup, пропуск шаблонов, другой истории и занятого поля',async()=>{
    const {w,run,el} = fixture();
    const popup = openPopup(run);
    const get = id=>popup.document.getElementById(id);
    await get('prepareDischarge').onclick();
    const boxes = popup.document.querySelectorAll('#dischargePreview input');
    assert.equal(boxes.length,2,get('dischargeStatus').textContent);
    assert.equal(el('#labs').value,'');
    assert.equal(get('applyDischarge').disabled,true);
    for(const box of boxes) box.click();
    await get('applyDischarge').onclick();
    assert.equal(el('#labs').value,'10.01.2026 Тест — Значение 4; A <5; B >10');
    assert.equal(el('#symptoms').value,'Строка 1\nСтрока 2');
    assert.equal(el('#op').value,'Текст врача');
    popup.close(); w.close();
});
test('Выбор из двух осмотров лечащего врача исключает приёмный покой и другие услуги',async()=>{
    const {w,run,el}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend','<div template_field="STATUS_LOCALE"><textarea id="local"></textarea></div>');
    const row={DISEASECASE:4,SERV_STATUS:1,VIS_ID:8,SERVICE_NAME:service};
    el('[cmptype=Grid]').page.getDataSet=()=>({data:[row,
        {...row,VIS_ID:9,SERVICE_NAME:service.replaceAll('-',' ')},
        {...row,VIS_ID:13,SERVICE_NAME:'Осмотр врача приемного покоя'},
        {...row,VIS_ID:14,SERVICE_NAME:'Первичный осмотр'},
        {...row,VIS_ID:15,SERVICE_NAME:'Осмотр лечащим врачом повторный'},
        {...row,VIS_ID:10,SERV_STATUS:2},{...row,VIS_ID:11,DISEASECASE:6},
        {...row,VIS_ID:12,SERVICE_NAME:'Дневник врача'}]});
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,{VISIT})=>ds==='DS_VISIT_FIELDS'
        ? [{F_CODE:'CA_COMPLAINTS',F_VALUE:'Жалобы '+VISIT},{F_CODE:'STATUS_LOCALE',F_VALUE:'Статус '+VISIT}] : [];
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    const select=popup.document.querySelector('#dischargePreview select');
    assert.equal(select.options.length,3);
    for (const id of ['9','8']) {
        select.value=id;
        select.dispatchEvent(new popup.Event('change',{bubbles:true}));
        for(const box of popup.document.querySelectorAll('#dischargePreview div:not([hidden]) input')) box.click();
    }
    await popup.document.getElementById('applyDischarge').onclick();
    assert.equal(el('#symptoms').value,'Жалобы 8');
    assert.equal(el('#local').value,'Статус 8');
    popup.close(); w.close();
});
test('Если список выгружен, запрос осмотров ограничен текущей историей',async()=>{
    const {w,el,run}=fixture();
    el('[cmptype=Grid]').remove();
    const original=w.FillBARSKidneyBars.createDatasetReader();
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,vars)=>ds==='DS_DIRECTION_OBSERVATIONS' && vars.HH_ID==='3'
        ? [{DISEASECASE:4,SERV_STATUS:1,VIS_ID:7,SERVICE_NAME:service}]
        : original(form,ds,fields,vars);
    const result=await run('preview',{token:'test'});
    assert.equal(result.groups.find(g=>g.id==='complaints')?.visit,'7');
    w.close();
});
test('Резервный отчёт того же визита, коды полей и перенос жалоб и анамнеза',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<div>An. morbi (Редактировать)<textarea id="illness"></textarea></div>'+
        '<div template_field="CA_ANAMNES_LIFE"><textarea id="life"></textarea></div>'+
        '<div template_field="CO_OBJSTATE"><textarea id="objective"></textarea></div>'+
        '<div template_field="STATUS_LOCALE"><textarea id="local"></textarea></div>');
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,vars)=>
        ds==='fields' && vars.REP_VISIT_ID==='7' ? [Object.fromEntries(Object.entries({
            COMPLAINTS:'Ж',CA_ANAMNES_MOR:'А',CA_ANAMNES_LIFE:'Б',CA_OBJSTAT:'В',STATUS_LOCALE:'Г'
        }).filter(([key])=>fields.includes(key)))] : [];
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    for (const box of popup.document.querySelectorAll('#dischargePreview input')) box.click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.deepEqual(['symptoms','illness','life','objective','local'].map(id=>el('#'+id).value),['Ж','А','Б','В','Г']);
    popup.close(); w.close();
});
test('An. vita и объективный статус дочитываются, даже если жалобы и анамнез заболевания уже есть',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<div template_field="CA_ANAMNES"><textarea id="illness"></textarea></div>'+
        '<div>An. vita (Редактировать)<textarea id="life"></textarea></div>'+
        '<div>Данные объективного обследования (Редактировать)<textarea id="objective"></textarea></div>');
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,vars)=>{
        if (ds==='DS_VISIT_FIELDS' && vars.VISIT==='7') return [{CA_COMPLAINTS:'Ж',CA_ANAMNES:'А',STATUS_LOCALE:'Л'}];
        if (ds==='fields' && vars.REP_VISIT_ID==='7') return [Object.fromEntries(Object.entries({
            CA_COMPLAINTS:'Другой текст',CA_ANAMNES:'Другое значение',CC_ANAMNEZ_ZIZNI:'Жизнь',CO_OBJSTAT:'Осмотр'
        }).filter(([key])=>fields.includes(key)))];
        return [];
    };
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    for (const box of popup.document.querySelectorAll('#dischargePreview input')) box.click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.deepEqual(['symptoms','illness','life','objective'].map(id=>el('#'+id).value),['Ж','А','Жизнь','Осмотр']);
    popup.close(); w.close();
});
test('XML осмотра сохраняет местный код, остальные запросы сохраняют фильтр полей',async()=>{
    const {w}=fixture();
    w.eval(source('kidney-bars-adapter.js'));
    const reader=w.FillBARSKidneyBars.createDatasetReader();
    w.fetch=async url=>new Response(url.pathname.endsWith('getform.php')
        ? '<div cmptype="sysinfo"><dataset name="DS_VISIT_FIELDS"><var get="v0" src="VISIT"></var></dataset></div>'
        : '<DataSet name="DS_VISIT_FIELDS"><row><CUSTOM_VITA>Тест</CUSTOM_VITA></row></DataSet>');
    const read=form=>reader(form,'DS_VISIT_FIELDS',['F_CODE','F_VALUE'],{VISIT:'7'},{});
    assert.equal((await read('Reports/Visit/DataSets/VISIT_FIELDS'))[0].CUSTOM_VITA,'Тест');
    assert.equal((await read('Other'))[0].CUSTOM_VITA,undefined);
    w.close();
});
test('Anammnesis Vita в осмотре и выписке с разными местными кодами',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<div>Anammnesis Vita (Редактировать)<textarea template_field="DST_CUSTOM" id="life"></textarea></div>'+
        '<div>Anamnesis morbi (Редактировать)<textarea id="morbi"></textarea></div>');
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds)=>ds==='DsVisitFields' ? [
        {VISIT_ID:'7',F_NAME:'Anammnesis Vita:',F_CODE:'SRC_CUSTOM',FIELD_VALUE:'Анамнез жизни из осмотра'},
        {VISIT_ID:'8',F_NAME:'Anammnesis Vita',F_CODE:'SRC_CUSTOM',FIELD_VALUE:'Другой визит'}
    ] : [];
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    const box=popup.document.querySelector('input[data-group="life"]');
    assert.equal(box?.value,'Анамнез жизни из осмотра');
    box.click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.equal(el('#life').value,'Анамнез жизни из осмотра');
    assert.equal(el('#morbi').value,'');
    popup.close(); w.close();
});
test('Подписи из БАРС и отдельный правый редактор An. vitae',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<section><div>Подбор шаблона</div><div><span>Аnamnesis vitаe</span> (<a>Редактировать</a>)</div>'+
        '<div cmptype="Grid"><textarea id="filter"></textarea></div>'+
        '<div template_field="CUSTOM_DST"><textarea id="life"></textarea></div></section>'+
        '<div template_field="CO_OBJSTATE"><textarea id="objective"></textarea></div>');
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds)=>ds==='DsVisitFields' ? [
        {VISIT_ID:'7',F_NAME:'Анамнез жизни (anamnesis vitae)',F_CODE:'CUSTOM_L',FIELD_VALUE:'Текст анамнеза'},
        {VISIT_ID:'7',F_NAME:'Описание физикального исследования',F_CODE:'CUSTOM_O',FIELD_VALUE:'Текст осмотра'},
        {VISIT_ID:'8',F_NAME:'Анамнез жизни (anamnesis vitae)',F_CODE:'CUSTOM_L',FIELD_VALUE:'Другой визит'}
    ] : [];
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    const boxes=popup.document.querySelectorAll('#dischargePreview input');
    assert.deepEqual(Array.from(boxes,b=>b.value),['Текст анамнеза','Текст осмотра']);
    for (const box of boxes) box.click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.equal(el('#life').value,'Текст анамнеза');
    assert.equal(el('#filter').value,'');
    assert.equal(el('#objective').value,'Текст осмотра');
    popup.close(); w.close();
});
test('CA_ANAMNES_VIT имеет приоритет над похожими подписями соседних полей',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',['CA_ANAMNES_VIT1','CA_ANAMNES_VIT','CA-ANAMNES_VIT2'].map(code=>
        '<div template_field="'+code+'">Anamnesis vitae (Редактировать)<textarea id="'+code+'"></textarea></div>').join(''));
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds)=>ds==='DsVisitFields' ? [
        {VISIT_ID:'7',F_NAME:'Анамнез жизни (anamnesis vitae)',F_CODE:'SRC',FIELD_VALUE:'Текст анамнеза'}
    ] : [];
    const draft=await run('preview',{token:'test'});
    const life=draft.groups.find(g=>g.id==='life');
    assert.equal(life.reason,'');
    assert.equal(run('apply',{signature:draft.signature,token:'test',values:{life:life.items[0]}}).count,1);
    assert.equal(el('#CA_ANAMNES_VIT').value,'Текст анамнеза');
    assert.equal(el('#CA_ANAMNES_VIT1').value,'');
    assert.equal(el('#CA-ANAMNES_VIT2').value,'');
    w.close();
});
test('Именованные поля контейнера относятся только к выбранному визиту, запись через БАРС',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<div name="lifeCtrl" template_field="CA_ANAMNES_LIFE"><textarea id="life"></textarea></div>'+
        '<div name="examCtrl" template_field="CO_OBJSTATE"><textarea id="exam"></textarea></div>');
    const writes=[];
    el('[formname]').page={getVar:()=>4,setValue:(name,text)=>{
        writes.push(name);
        el('[name="'+name+'"] textarea').value=text;
    }};
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,vars)=>{
        if (ds==='DsVisitFields' && vars.DISEASECASE_ID==='4') return [
            {VISIT_ID:'8',F_NAME:'Анамнез жизни',F_CODE:'A1',FIELD_VALUE:'Другой визит'},
            {VISIT_ID:'7',F_NAME:'Анамнез жизни',F_CODE:'A1',FIELD_VALUE:'Данные жизни'},
            {VISIT_ID:'7',F_NAME:'Объективный статус',F_CODE:'B2',FIELD_VALUE:'Данные статуса'}
        ];
        return [];
    };
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    assert.doesNotMatch(popup.document.getElementById('dischargePreview').textContent,/Другой визит/);
    for (const box of popup.document.querySelectorAll('#dischargePreview input')) box.click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.deepEqual(writes,['lifeCtrl','examCtrl']);
    assert.equal(el('#life').value,'Данные жизни');
    assert.equal(el('#exam').value,'Данные статуса');
    popup.close(); w.close();
});
test('Неизвестный код требует проверки, смена выбора снимает отметку, длинный статус сохраняется',async()=>{
    const {w,el,run}=fixture();
    el('[formname]').insertAdjacentHTML('beforeend',
        '<div>An. vitae (Редактировать)<textarea id="life"></textarea></div>'+
        '<div template_field="CO_OBJSTATE"><textarea id="exam"></textarea></div>');
    const long='Текст '.repeat(900).trim();
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds,fields,vars)=>{
        if (ds==='fields_clob' && vars.REP_VISIT_ID==='7') return [{CO_OBJSTATE:long}];
        if (ds==='DS_VISIT_FIELDS') return [{CUSTOM_A:'Первый текст', CUSTOM_B:'Второй текст'}];
        return [];
    };
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    const select=popup.document.querySelector('#dischargePreview select');
    const box=popup.document.querySelector('input[data-group="life"]');
    for (const index of ['0','1']) {
        select.value=index;
        select.dispatchEvent(new popup.Event('change',{bubbles:true}));
        assert.equal(box.checked,false);
        box.click();
    }
    popup.document.querySelector('input[data-group="objective"]').click();
    await popup.document.getElementById('applyDischarge').onclick();
    assert.equal(el('#life').value,'Второй текст');
    assert.equal(el('#exam').value,long);
    popup.close(); w.close();
});
test('Занятое и нераспознанное поле не скрывают текст осмотра',async()=>{
    const {w,el,run}=fixture();
    el('#symptoms').value='Ручной текст';
    w.FillBARSKidneyBars.createDatasetReader=()=>async (form,ds)=>ds==='DS_VISIT_FIELDS'
        ? [{CA_COMPLAINTS:'Из осмотра',CA_ANAMNES:'Анамнез из осмотра'}] : [];
    const popup=openPopup(run);
    await popup.document.getElementById('prepareDischarge').onclick();
    const preview=popup.document.getElementById('dischargePreview');
    assert.match(preview.textContent,/Из осмотра/);
    assert.match(preview.textContent,/Анамнез из осмотра/);
    assert.equal(preview.querySelectorAll('input').length,0);
    assert.equal(el('#symptoms').value,'Ручной текст');
    popup.close(); w.close();
});
test('Смена истории, ручная правка и повторное открытие блокируют перенос',async()=>{
    for (const change of ['case','edit','reopen']) {
        const {el,run} = fixture();
        const token='test';
        const {signature} = await run('preview',{token});
        if(change==='case') el('.hosp_history_new').page.getVar=()=>99;
        if(change==='edit') el('#labs').value='Врач';
        if(change==='reopen') {
            const form = el('[formname]');
            const copy=form.cloneNode(true);
            copy.getClientRects=()=>[{}];
            form.replaceWith(copy);
        }
        assert.ok(run('apply',{signature,token,values:{complaints:'1',labs:'2'}}).error);
        assert.equal(el('#symptoms').value,'');
        assert.equal(el('#labs').value,change==='edit'?'Врач':'');
    }
});
test('Запрещены другой приём и частичное совпадение номера истории',()=>{
    const {el,run} = fixture();
    el('[name=Ctrl_DISEASECASES]').textContent='А1234';
    assert.ok(run('probe').error);
    el('[name=Ctrl_DISEASECASES]').textContent='А123';
    el('input').value='Дневник врача';
    assert.ok(run('probe').error);
});
