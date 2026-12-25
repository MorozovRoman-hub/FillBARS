'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const core = require('../temperature-core');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

function captureChartText(window) {
    const labels = [];
    const noop = () => {};
    window.HTMLCanvasElement.prototype.getContext = () => ({
        beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, arc: noop, fill: noop,
        save: noop, restore: noop,
        fillText(text, x, y) { labels.push({ text, x, y, align: this.textAlign }); }
    });
    return labels;
}

async function until(condition) {
    for (let attempt = 0; attempt < 80; attempt++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail('Expected UI state was not reached');
}

test('настройки сохраняют прошлые папки БАРСа и позволяют вернуться к ним из списка', async () => {
    const origin = 'https://bars.example';
    const key = 'temperature-settings:' + origin;
    const wardUrl = 'chrome-extension://fixture/temperature.html?tab=7';
    const first = String.raw`\\ELF\BarsTemper`;
    const second = String.raw`\\ELF\BarsTemperTest`;
    const store = { [key]: { path: first, threshold: 37.5 } };
    let handle;
    const chrome = {
        runtime: { id: 'fixture', getURL: name => 'chrome-extension://fixture/' + name,
            onMessage: { addListener: listener => { handle = listener; } } },
        tabs: { get: async () => ({ id: 7, url: origin }), onRemoved: { addListener() {} } },
        scripting: { getRegisteredContentScripts: async () => [] },
        storage: { local: { get: async key => ({ [key]: store[key] }), set: async items => Object.assign(store, items) } }
    };
    vm.runInNewContext(source('temperature-background.js'), {
        chrome, URL, TextEncoder, FillBARSTemperatureCore: core, navigator: { locks: { request: async (_key, job) => job() } }
    });
    const { window } = new JSDOM(source('temperature.html'), { url: wardUrl, runScripts: 'outside-only' });
    window.chrome = {
        runtime: { sendMessage: message => new Promise(resolve => handle(message, { id: 'fixture', url: wardUrl }, resolve)) },
        storage: chrome.storage
    };
    try {
        window.eval(source('temperature-core.js'));
        window.eval(source('patient-movement-core.js'));
        window.eval(source('temperature.js'));
        const $ = id => window.document.getElementById(id);
        const choices = () => [...$('path-history').options].slice(1).map(option => option.value);
        const save = async () => {
            $('settings').click();
            await until(() => !$('settings').disabled);
        };
        await until(() => $('status').textContent !== 'Подключение…');
        assert.equal($('path').value, first, $('status').textContent);
        assert.deepEqual(choices(), [first]);
        assert.equal($('departments').value,
            'Хирургическое отделение №2 Амурск), Хирургическое отделение №2 ДН СТАЦ Амурск');
        $('path').value = second;
        $('departments').value = 'Отделение А, Отделение Б, Отделение А';
        await save();
        assert.deepEqual(choices(), [second, first]);
        assert.equal(store[key].threshold, 37.5);
        assert.deepEqual([...store[key].departments], ['Отделение А', 'Отделение Б']);
        $('path-history').value = first;
        $('path-history').dispatchEvent(new window.Event('change'));
        assert.equal($('path').value, first);
        assert.equal(store[key].path, second);
        await save();
        assert.equal(store[key].path, first);
        $('path').value = first.toLowerCase();
        await save();
        assert.deepEqual(choices(), [first.toLowerCase(), second]);
        $('path').value = '';
        $('departments').value = '';
        await save();
        assert.equal(store[key].path, '');
        assert.deepEqual([...store[key].departments], []);
        assert.deepEqual(choices(), [first.toLowerCase(), second]);
    } finally {
        window.close();
    }
});

test('продолжение ведомости берёт только размещение и учитывает текущие переводы',()=>{
    const date='2026-12-24';
    const old={date:'2026-12-23',post:2,rows:[
        {id:'1',caseId:'52',cardId:'91',room:'16',bed:'4',evening:38,mode:'старый',urine:1000},
        {id:'2',room:'12',bed:'1'},{id:'3',room:'15',bed:'2'},{id:'4',room:'18',bed:'3'}
    ]};
    const today={date,post:3,rows:[{id:'2',room:'21',bed:'2'}]};
    const layout=core.wardLayout(date,[old,today],[
        {id:'3',room:'',bed:'',post:0},{id:'4',room:'5',bed:'1',post:1}
    ]);
    const get=id=>layout.find(row=>row.id===id);
    assert.deepEqual(get('1'),{id:'1',caseId:'52',cardId:'91',post:2,room:'16',bed:'4',fromDate:old.date});
    assert.equal(get('2').post,3);
    assert.equal(get('3').post,0);
    assert.equal(get('4').post,1);
    assert.equal(core.matchingPlacement({id:'1',caseId:'53'},get('1')),false);
    assert.equal(core.matchingPlacement({id:'1',cardId:'92'},get('1')),false);
    assert.deepEqual(core.wardLayout('2026-12-25',[old]),[]);
    assert.equal(core.wardLayout(date,[old,{date:old.date,post:3,rows:[{id:'1',room:'19'}]}]).some(r=>r.id==='1'),false);
});

test('открытие и сохранение поста на следующий день не восстанавливает выписанных и не копирует измерения',async t=>{
    const {window:w}=new JSDOM(source('temperature.html'),{runScripts:'outside-only',url:'https://example.test/temperature.html?tab=7'});
    t.after(()=>w.close());
    const $=id=>w.document.getElementById(id);
    const origin='https://bars.example', folder='test', date='2026-12-24';
    const patients=[{id:'1',name:'Перевод',room:'4',bed:'5'},{id:'2',name:'Новый',room:'17',bed:'4'}];
    let handle, published;
    const chrome=w.chrome={
        tabs:{get:async()=>({id:7,url:origin}),onRemoved:{addListener(){}}},
        permissions:{contains:async()=>true},
        scripting:{getRegisteredContentScripts:async()=>[],executeScript:async d=>d.args?[{result:{value:patients}}]:[]},
        storage:{local:{get:async key=>key==='temperature-settings:'+origin?{[key]:{path:folder}}:{},set:async()=>{}}},
        runtime:{id:'fixture',getURL:name=>'chrome-extension://fixture/'+name,
            onMessage:{addListener:fn=>{handle=fn;}},
            sendMessage:message=>new Promise(resolve=>handle(message,{id:'fixture',url:'chrome-extension://fixture/temperature.html'},resolve)),
            async sendNativeMessage(host,req){
                if (req.op==='summary' && req.next===date && req.date==='2026-12-23')
                    return {ok:true,sheets:[{date:req.date,post:2,rows:[
                        {id:'1',room:'16',bed:'3',morning:38,evening:37.5,mode:'старый',urine:400},
                        {id:'3',room:'16',bed:'5',morning:38}
                    ]}]};
                if(req.op==='write-ward-profiles') published=req;
                return {ok:true,schema:2,wardProfiles:true,wardMoves:true,placements:[],sheet:published};
            }}
    };
    vm.runInNewContext(source('temperature-background.js'),{chrome,URL,TextEncoder,setTimeout,clearTimeout,
        crypto:require('node:crypto').webcrypto,FillBARSTemperatureCore:core});
    Object.defineProperty(w.navigator,'locks',{value:{request:(_,work)=>work()}});
    for (const script of ['temperature-core.js','patient-movement-core.js','temperature.js']) w.eval(source(script));
    await until(()=>$('load').onclick);
    $('post').value='2'; $('date').value=date; $('load').click();
    await until(()=>$('patients').querySelector('.ward-room'));
    assert.deepEqual([...$('patients').querySelectorAll('.ward-room')].map(e=>e.textContent),['16','17']);
    $('save').click();
    await until(()=>published);
    assert.deepEqual(Array.from(published.rows,r=>[r.id,r.bed,r.evening,r.morning,r.urine,r.mode,r.name]),
        [['1','3',null,null,null,'',undefined],['2','4',null,null,null,'',undefined]]);
});

test('журнал текущей смены получает профили и размещение из сегодняшней ведомости', async () => {
    const origin = 'https://bars.example';
    const date = '2026-12-14';
    const previousDate = '2026-12-13';
    const zone = 'Asia/Vladivostok';
    const folder = String.raw`\\ELF\BarsTemper`;
    let savedSheet = null;
    const previousKey = 'temperature-ward:' + origin + ':1:' + previousDate;
    const store = {
        ['temperature-settings:' + origin]: { path: folder },
        [previousKey]: { path: folder, rows: [{ id: '1', name: 'Пациент из ведомости' }] }
    };
    const read = [];
    let handle;
    const chrome = {
        runtime: { id: 'fixture', getURL: name => 'chrome-extension://fixture/' + name,
            onMessage: { addListener: listener => { handle = listener; } },
            async sendNativeMessage(_host, request) {
                read.push(request);
                if (request.op === 'movement-post-read') return { ok:true, day:{confirmed:true, revision:'yesterday', data:{counts:priorCounts}} };
                if (request.date === date) return { ok: true, sheet: savedSheet, placements: [] };
                return { ok: true,
                    sheet: { rows: [
                        { id: '1', room: '1', profile: 'surgeryAdult' },
                        { id: '2', room: '1', profile: 'urology', morning: 36.6 },
                        { id: '9', room: '10', profile: 'urology' }
                    ] },
                    placements: [{ id: '3', post: 2 }],
                    profiles: { '2': 'surgeryAdult', '4': 'traumaAdult' } };
            } },
        tabs: { get: async () => ({ id: 7, url: origin }), onRemoved: { addListener() {} } },
        permissions: { contains: async () => true },
        scripting: { executeScript: async details => details.args ? [{ result: { value: [
            { id: '2', name: 'Пациент на посту', room: '1' },
            { id: '3', name: 'Переведён на другой пост', room: '1' },
            { id: '4', name: 'Пациент с прежним профилем', room: '2' }
        ] } }] : [] },
        storage: { local: { get: async key => ({ [key]: store[key] }) } }
    };
    const movement = require('../patient-movement-core');
    vm.runInNewContext(source('temperature-background.js'), {
        chrome, URL, TextEncoder, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto,
        FillBARSTemperatureCore: core,
        FillBARSPatientMovement: { ...movement, shiftDates: value => movement.shiftDates(value, Date.parse('2026-12-13T08:34Z')) }
    });
    const response = await new Promise(resolve => handle(
        { type: 'fillbars-temperature', op: 'movement-ward', tabId: 7, post: 1, date, zone },
        { id: 'fixture', url: 'chrome-extension://fixture/patient-movement.html' }, resolve));
    assert.equal(response.ok, true, response.error);
    assert.deepEqual(read.map(request => [request.op, request.date, request.post]).sort(),
        [['read', previousDate, 1], ['read', date, 1]]);
    assert.deepEqual(JSON.parse(JSON.stringify(response.result)), {
        previous: [
            { id: '1', name: 'Пациент из ведомости', profile: 'surgeryAdult' },
            { id: '2', name: '', profile: 'urology' }
        ],
        current: [
            { id: '2', name: 'Пациент на посту', profile: 'urology' },
            { id: '4', name: 'Пациент с прежним профилем', profile: 'traumaAdult' }
        ],
        live: true
    });
    savedSheet = {revision:'today', rows:[
        {id:'11', room:'1', profile:'entAdult'},
        {id:'12', room:'1', dayCare:true, profile:'urology'},
        {id:'13', room:'10', profile:'urology'}
    ]};
    const priorCounts = movement.countTable({date:previousDate,post:1,zone}).counts;
    priorCounts['surgeryAdult.closing'] = 7;
    const saved = await new Promise(resolve => handle(
        { type:'fillbars-temperature', op:'movement-ward', tabId:7, post:1, date, zone, previousRevision:'yesterday' },
        { id:'fixture', url:'chrome-extension://fixture/patient-movement.html' }, resolve));
    assert.equal(saved.ok, true, saved.error);
    const table = movement.countTable({date, post:1, zone, previous:{data:{zone,closing:[]}}}, saved.result);
    assert.equal(table.totals.opening, 7);
    assert.equal(table.totals.closing, 2);
    assert.equal(table.counts['entAdult.closing'], 1);
    assert.equal(table.counts['dayCare.closing'], 1);
    assert.equal(table.counts['urology.closing'], 0);
});

test('граничные палаты и даты смены с переходом через месяц', () => {
    assert.deepEqual(['1', '8', '9', '10', '18', '19', '22', '26', '27', '', 'ОРИТ'].map(core.station),
        [1, 1, 1, 2, 2, 3, 3, 3, 0, 0, 0]);
    assert.deepEqual(['Палата №8', 'Палата № 9', 'Палата №18', 'Палата №19', '№10А'].map(core.station), [1, 1, 2, 3, 2]);
    assert.equal(core.roomKey('Палата № 10А'), core.roomKey('10а'));
    assert.equal(core.bedNumber('Палата №10 — Койка №2', '10'), '2');
    assert.equal(core.bedNumber('Палата №11 - 2', '10'), 'Палата №11 - 2');
    assert.equal(core.offset('2026-11-01', -1), '2026-10-31');
    assert.equal(core.parse('36,6'), 36.6);
    assert.equal(core.parse('  '), null);
    assert(Number.isNaN(core.parse('366')));
    assert.deepEqual(core.latestEntries([
        { date: '2026-11-01', savedAt: '2026-11-01T08:00:00Z', rows: [{ id: '1', evening: 38.2, morning: 36.6 }] },
        { date: '2026-11-02', savedAt: '2026-11-01T20:00:00Z', rows: [{ id: '1', evening: 37.2 }] }
    ], '1').map(({ date, slot, value }) => [date, slot, value]), [
        ['2026-10-31', 'evening', 38.2], ['2026-11-01', 'morning', 36.6], ['2026-11-01', 'evening', 37.2]
    ]);
});

test('карта различает отсутствие измерений и все уровни повышения по пациентам', () => {
    const sheets = [
        { savedAt: '2026-11-28T07:00:00Z', rows: [
            { id: '1', room: 'Палата №1', morning: 36.6 },
            { id: '2', room: 'Палата №2', evening: 38.1, morning: 37.7 },
            { id: '3', room: '№10', evening: 37.6 },
            { id: '4', room: '10', morning: 37.9 },
            { id: '5', room: '19', evening: 38 },
            { id: '6', room: '19', evening: 37.5 },
            { id: '7', room: '19', morning: 38 },
            { id: '8', room: '4', mode: 'общий' }
        ] },
        { savedAt: '2026-11-28T08:00:00Z', rows: [
            { id: '2', room: '2', morning: 36.6 },
            { id: '7', room: '19', morning: 38.2 }
        ] }
    ];
    const rooms = core.roomMap(sheets, ['Палата №21'], 37.5);
    const pick = key => {
        const { high, measured, tone } = rooms.find(room => room.key === key);
        return [high, measured, tone];
    };
    assert.deepEqual(pick('1'), [0, 1, 'normal']);
    assert.deepEqual(pick('2'), [1, 1, 'one']);
    assert.deepEqual(pick('10'), [2, 2, 'two']);
    assert.deepEqual(pick('19'), [3, 3, 'many']);
    assert.deepEqual(pick('4'), [0, 0, 'unknown']);
    assert.deepEqual(pick('21'), [0, 0, 'unknown']);
    assert.equal(core.roomMap(sheets, [], null).find(room => room.key === '2').tone, 'unknown');
    const thirdPost = core.roomMap([], ['Палата №27'], 37.5).filter(room => room.post === 3);
    assert.deepEqual(thirdPost.map(room => room.key), ['19', '20', '21', '22', '23', '24', '25', '26']);
    assert(thirdPost.every(room => room.tone === 'unknown'));
});

test('замеры девятой палаты из старого второго поста видны до появления записи первого поста', () => {
    const date = '2026-11-28';
    const legacy = { date, post: 2, savedAt: '2026-11-28T08:00:00Z', rows: [
        { id: '90', room: 'Палата №9', morning: 38.2 }
    ] };
    const replacement = { date, post: 1, savedAt: '2026-11-28T09:00:00Z', rows: [
        { id: '90', room: '9', morning: null, evening: null }
    ] };
    assert.equal(core.latestEntries([legacy], '90')[0].value, 38.2);
    assert.deepEqual(core.roomMap([legacy], [], 37.5).find(room => room.key === '9'),
        { key: '9', post: 1, measured: 1, high: 1, tone: 'one' });
    assert.deepEqual(core.latestEntries([replacement, legacy], '90'), []);
    assert.equal(core.roomMap([replacement, legacy], [], 37.5).find(room => room.key === '9').tone, 'unknown');
});

test('лист регистрации использует календарную дату замера и время стандартного обхода', () => {
    const sheet = { date: '2026-12-01', post: 1, savedAt: '2026-12-01T10:00:00Z',
        rows: [{ id: '90', room: '9', evening: 38.2, morning: 36.6 }] };
    const entries = core.latestEntries([sheet], '90');
    assert.deepEqual(core.registerMeasurements(entries, '29.11.2026 10:30'), [
        { date: '2026-11-30', time: '18:00', day: 2, value: 38.2 },
        { date: '2026-12-01', time: '06:00', day: 3, value: 36.6 }
    ]);
    assert.equal(core.registerMeasurements(entries, '30.02.2026')[0].day, '');
    assert.equal(core.registerMeasurements(entries)[0].day, '');
});

test('суточный объём сохраняет дату ведомости, включая ноль и дни без температуры', () => {
    const sheets = [{ date: '2026-12-01', post: 1, savedAt: '2026-12-01T10:00:00Z',
        rows: [{ id: '90', room: '9', evening: 38.2, morning: 36.6, urine: 1200 }] },
    { date: '2026-12-02', post: 1, savedAt: '2026-12-02T10:00:00Z',
        rows: [{ id: '90', room: '9', urine: 0 }] }];
    assert.equal(core.parseUrine('000'), 0);
    assert.equal(core.parseUrine(''), null);
    assert(Number.isNaN(core.parseUrine('12,5')));
    assert.deepEqual(core.registerMeasurements(core.latestEntries(sheets, '90'), '2026-11-30',
        core.latestUrine(sheets, '90')), [
        { date: '2026-11-30', time: '18:00', day: 1, value: 38.2 },
        { date: '2026-12-01', time: '06:00', day: 2, value: 36.6, urine: 1200 },
        { date: '2026-12-02', time: '', day: 3, urine: 0 }
    ]);
});

test('маска температуры приводит ввод к виду 00,0 и принимает целые градусы', () => {
    assert.deepEqual(['', '3', '36', '366', '36.6', '36,6', '36,', '36,66', 'abc'].map(core.maskTemperature),
        ['', '3', '36', '36,6', '36,6', '36,6', '36,', null, null]);
    assert.equal(core.parseWardTemperature('36,6'), 36.6);
    assert.equal(core.parseWardTemperature(''), null);
    assert.equal(core.parseWardTemperature('36,'), 36);
    assert.equal(core.parseWardTemperature('35'), 35);
    assert(Number.isNaN(core.parseWardTemperature('3')));
    assert(Number.isNaN(core.parseWardTemperature('55,0')));
    assert.equal(core.parseWardTemperature('31,0'), 31);
    assert.equal(core.parseWardTemperature('42,0'), 42);
    assert.equal(core.parseWardTemperature('42,9'), 42.9);
    assert(Number.isNaN(core.parseWardTemperature('30,9')));
    assert(Number.isNaN(core.parseWardTemperature('30,')));
    assert(Number.isNaN(core.parseWardTemperature('43,0')));
    assert(Number.isNaN(core.parseWardTemperature('43')));
    assert(core.wardTemperatureOutOfRange('43'));
    assert(!core.wardTemperatureOutOfRange('42'));
    assert(!core.wardTemperatureOutOfRange('41,'));
});

test('график №004/у выводит сохранённый объём один раз за дату, включая ноль и дни без температуры', async t => {
    const dom = new JSDOM(source('temperature.html'), {
        runScripts: 'outside-only', url: 'https://example.test/temperature.html?card=fixture'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    const labels = captureChartText(window);
    window.chrome = { runtime: { sendMessage: async () => ({ ok: true, result: {
        name: 'Учебный пациент',
        entries: [{ date: '2026-11-02', slot: 'morning', value: 36.6 }],
        recordedUrine: [{ date: '2026-11-03', value: 0 }, { date: '2026-11-01', value: 1200 }]
    } }) } };
    window.eval(source('temperature-core.js'));
    window.eval(source('patient-movement-core.js'));
    window.eval(source('temperature.js'));
    const { document } = window;
    const body = document.getElementById('history');
    await until(() => body.rows.length === 3);
    assert.deepEqual([...body.rows].map(row => [...row.cells].map(cell => cell.textContent)), [
        ['01.11.2026', '—', '—', '1200'],
        ['02.11.2026', '36,6', '—', '—'],
        ['03.11.2026', '—', '—', '0']
    ]);
    const urineLabel = labels.find(({ text }) => text === 'Суточный объём мочи, мл');
    const urineCells = labels.filter(({ y, align }) => y === urineLabel.y && align === 'center');
    assert.deepEqual(urineCells.map(({ text }) => text), ['1200', '0']);
    assert(urineCells[1].x > urineCells[0].x);
    assert.equal(labels.filter(({ text }) => typeof text === 'string' && text.endsWith(' °C')).length, 7);
    assert(!document.getElementById('print').disabled);
    const openRegister = document.getElementById('switch-card-view');
    assert(!openRegister.hidden);
    let registerUrl;
    openRegister.addEventListener('submit', event => {
        event.preventDefault();
        registerUrl = new URL(openRegister.action);
        registerUrl.search = new URLSearchParams(new window.FormData(openRegister));
    });
    const openButton = openRegister.querySelector('button');
    assert.equal(openButton.textContent, 'Открыть лист регистрации');
    openButton.click();
    assert.equal(registerUrl.href, 'https://example.test/temperature.html?card=fixture&view=register');
});

test('ЛР открывает экранный бланк с сохранёнными данными и печатает только по кнопке', async t => {
    const dom = new JSDOM(source('temperature.html'), {
        runScripts: 'outside-only', url: 'https://example.test/temperature.html?card=fixture&view=register'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    const { document } = window;
    const date = '2026-11-02';
    const entry = { date, slot: 'morning', value: 38.2 };
    window.chrome = { runtime: { sendMessage: async () => ({ ok: true, result: {
        name: 'Учебный пациент', admission: '2026-11-01',
        entries: [entry, { ...entry, slot: 'evening', value: 37.5 }], recordedEntries: [entry],
        recordedUrine: [{ date, value: 1400 }]
    } }) } };
    let printed = 0;
    window.print = () => {
        assert(document.body.classList.contains('print-vitals-register'));
        printed++;
    };
    window.eval(source('temperature-core.js'));
    window.eval(source('patient-movement-core.js'));
    window.eval(source('temperature.js'));
    await until(() => document.body.classList.contains('view-vitals-register'));
    const sheet = document.querySelector('.vitals-page table');
    assert.equal(printed, 0);
    assert(document.getElementById('individual').hidden);
    assert.equal(sheet.rows[2].cells[1].textContent, '06:00');
    assert.equal(sheet.rows[2].cells[2].textContent, '');
    assert.equal(sheet.rows[7].cells[1].querySelector('strong').textContent, '38,2');
    assert.equal(sheet.rows[17].cells[1].querySelector('strong').textContent, '1400');
    document.getElementById('print-vitals').click();
    assert.equal(printed, 1);
    window.dispatchEvent(new window.Event('afterprint'));
    assert(document.body.classList.contains('print-vitals-register'));
    assert.equal(document.querySelector('.vitals-page table'), sheet);

    const openGraph = document.getElementById('switch-card-view');
    assert(!openGraph.hidden);
    let graphUrl;
    openGraph.addEventListener('submit', event => {
        event.preventDefault();
        graphUrl = new URL(openGraph.action);
        graphUrl.search = new URLSearchParams(new window.FormData(openGraph));
    });
    openGraph.querySelector('button').click();
    assert.equal(graphUrl.href, 'https://example.test/temperature.html?card=fixture');
    assert.equal(printed, 1);
});

test('печать листа регистрации даёт 18 граф на страницу и использует сохранённые значения', async t => {
    const dom = new JSDOM(source('temperature.html'), {
        runScripts: 'outside-only', url: 'https://example.test/temperature.html?card=fixture'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    captureChartText(window);
    const saved = Array.from({ length: 19 }, (_, i) => ({
        date: '2026-11-' + String(i + 1).padStart(2, '0'), slot: i % 2 === 0 ? 'morning' : 'evening',
        value: i === 1 ? 41 : 36.6
    }));
    window.chrome = { runtime: { sendMessage: async () => ({ ok: true, result: {
        name: 'Учебный пациент', age: 50, height: '178.5', admission: '2026-11-01', entries: [], recordedEntries: saved,
        recordedUrine: [{ date: '2026-11-01', value: 1200 }, { date: '2026-11-20', value: 0 }]
    } }) } };
    window.eval(source('temperature-core.js'));
    window.eval(source('patient-movement-core.js'));
    window.eval(source('temperature.js'));
    const button = window.document.getElementById('print-vitals');
    await until(() => !button.disabled);
    let printed = false;
    window.print = () => { printed = window.document.body.classList.contains('print-vitals-register'); };
    button.click();
    assert(printed);
    const pages = window.document.querySelectorAll('.vitals-page');
    assert.equal(pages.length, 2);
    assert.deepEqual([...pages[0].querySelectorAll('.vitals-field')].map(field => field.textContent),
        ['Учебный пациент', '50', '178,5']);
    const first = pages[0].querySelector('table');
    assert.equal(first.rows.length, 19);
    assert.equal(first.rows[0].cells.length, 19);
    assert.equal(first.rows[0].cells[1].textContent, '1');
    assert.equal(first.rows[1].cells[1].querySelector('time').dateTime, '2026-11-01');
    assert.equal(first.rows[2].cells[1].textContent, '06:00');
    assert.equal(first.rows[2].cells[2].textContent, '18:00');
    assert.equal(first.rows[3].cells[2].querySelector('strong').textContent, '41,0');
    assert.equal(first.rows[9].cells[1].querySelector('strong').textContent, '36,6');
    assert.equal(first.rows[12].cells[1].textContent, '');
    assert.equal(first.rows[17].cells[1].querySelector('strong').textContent, '1200');
    assert.equal(pages[1].querySelector('table').rows[17].cells[2].querySelector('strong').textContent, '0');
    assert.equal(pages[1].querySelector('table').rows[2].cells[2].textContent, '');
    window.dispatchEvent(new window.Event('afterprint'));
    assert(!window.document.body.classList.contains('print-vitals-register'));
});

test('адаптер собирает обе страницы списка и сохраняет госпитализацию отдельно от номера ИБ', async t => {
    const dom = new JSDOM('<table cmptype="Grid" name="GRID_HH"><tbody><tr cmptype="GridRow"><td column_name="COL_SIGNAL_INFO"></td><td><a name="PAT_LINK">Тест</a></td></tr></tbody></table>', { runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    const { window } = dom;
    window.HTMLElement.prototype.getClientRects = () => [1];
    const sourceRow = window.document.querySelector('tr');
    sourceRow.clone = { data: { HH_ID: '64', HH_NUMBER: '9000', DISEASECASE: '444', PATIENT_ID: '888' } };
    const starts = [];
    window.getPageByDom = () => ({
        requestDataSetData(name, { _s: start, _c: limit }, accept) {
            assert.equal(name, 'DS_HH');
            assert.equal(limit, 50);
            starts.push(start);
            const page = Array.from({ length: Math.min(limit, 65 - start) }, (_, index) => ({
                HH_ID: String(index + start), DISEASECASE: '444', PATIENT_ID: '888',
                PATIENT_FIO: 'Тест ' + (index + start), BED_CODE: '10/2'
            }));
            page.info = { rowcount: 64 };
            accept(page);
        }
    });
    window.eval(source('temperature-bars.js'));
    const api = window.FillBARSTemperatureBars;
    const patients = await api.roster();
    assert.deepEqual(starts, [1, 51]);
    assert.equal(patients.length, 64);
    assert.equal(patients.at(-1).room, '10');
    assert.equal(patients.at(-1).bed, '2');
    assert.equal(api.targets()[0].id, '64');
    assert.equal(api.targets()[0].number, '9000');
});

test('адаптер объединяет два отделения по настройке и исключает связанные записи других отделений', async t => {
    const { window } = new JSDOM('<div cmptype="Grid" name="GRID_HH"></div>', { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.HTMLElement.prototype.getClientRects = () => [{}];
    const requests = [];
    const directory = [
        { ID: '11', DP_NAME: 'Хирургическое отделение № 2 (Амурск)' },
        { ID: '12', DP_NAME: 'Хирургическое отделение №2 ДН СТАЦ Амурск' },
        { ID: '13', DP_NAME: 'Другое отделение ДН' },
        { ID: '15', DP_NAME: 'Пустое отделение' }
    ];
    const patient = (id, dep, room) => ({
        HH_ID: id, HHD_DEP_ID: dep, PATIENT_FIO: 'Пробный пациент ' + id, BED_CODE: room
    });
    const pages = {
        11: [patient('101', '11', '10/1'), patient('102', '12', '10/2'), patient('103', '13', '15/1')],
        12: [patient('102', '12', '10/3'), patient('104', '12', '')],
        13: [patient('103', '13', '15/1')],
        15: []
    };
    let active = '13';
    let filter = '13';
    const form = { name: 'ArmPatientsInDep/pat_in_dep_post_nurse', requestsCount: 0 };
    const snapshot = key => Object.assign(pages[key].slice(0, key === '11' ? 1 : undefined), { info: { rowcount: pages[key].length } });
    const displayed = { data: snapshot('13') };
    const stack = [];
    window.addStackPage = page => stack.push(page);
    window.removeStackPage = () => stack.pop();
    window.getPageByDom = () => ({
        form,
        getValue: () => active,
        getVar: () => filter,
        getDataSet: name => name === 'DS_HH' ? displayed : null,
        setValue(name, value) {
            assert.equal(name, 'DEPS');
            active = value;
        },
        getControlByName: () => ({ onchange() {
            assert.equal(stack.length, 1);
            filter = active;
            requests.push(['opened', active]);
            const loading = active;
            form.requestsCount++;
            window.setTimeout(() => {
                displayed.data = snapshot(loading);
                form.requestsCount--;
                requests.push(['ready', loading]);
            }, 10);
        } }),
        requestDataSetData(dataset, parameters, accept) {
            assert.equal(stack.length, 0);
            assert.equal(parameters.v1, undefined);
            assert.equal(form.requestsCount, 0);
            requests.push([dataset, dataset === 'DS_HH' ? filter : undefined]);
            if (dataset === 'ListDeps') accept(directory);
            else accept(pages[filter]);
        }
    });
    const staleAdapter = { roster() { assert.fail('Outdated adapter ran'); } };
    window.FillBARSTemperatureBars = staleAdapter;
    window.eval(source('temperature-bars.js'));
    const api = window.FillBARSTemperatureBars;
    assert.notEqual(api, staleAdapter);
    window.eval(source('temperature-bars.js'));
    assert.equal(window.FillBARSTemperatureBars, api);
    const departments = ['Хирургическое отделение №2 Амурск)', 'Хирургическое отделение №2 ДН СТАЦ Амурск'];
    const results = await api.roster(departments);
    assert.deepEqual(requests, [
        ['ListDeps', undefined], ['opened', '11'], ['ready', '11'], ['DS_HH', '11'], ['opened', '12'], ['ready', '12']
    ]);
    assert.equal(active, '12');
    assert.deepEqual(Array.from(results, row => [row.id, row.room, row.bed, row.dayCare]), [
        ['101', '10', '1', false], ['102', '10', '3', true], ['104', '', '', true]
    ]);
    requests.length = 0;
    const alreadyOpen = await api.roster([departments[1]]);
    assert.equal(alreadyOpen.length, 2);
    assert.deepEqual(requests, [['ListDeps', undefined]]);
    requests.length = 0;
    await assert.rejects(api.roster([departments[0], 'Неизвестное отделение']), /Отделение не найдено/);
    assert.deepEqual(requests, [['ListDeps', undefined]]);
    directory.push({ ID: '14', DP_NAME: 'Хирургическое отделение №2 Амурск' });
    await assert.rejects(api.roster(departments), /Найдено несколько отделений/);
    const other = await api.roster(['Другое отделение ДН']);
    assert.equal(other[0].dayCare, false);
    assert.equal((await api.roster(['Пустое отделение'])).length, 0);
});

test('пациенты дневного стационара остаются в печатной ведомости с отметкой перед ФИО', async t => {
    const { window } = new JSDOM(source('temperature.html'), {
        url: 'https://extension.invalid/temperature.html?tab=7', runScripts: 'outside-only'
    });
    t.after(() => window.close());
    const patients = [
        { id: '201', name: 'Пробный Дневной', room: '10', bed: '1', dayCare: true },
        { id: '202', name: 'Пробный Стационарный', room: '10', bed: '2', dayCare: false },
        { id: '203', name: 'Пробный Второй', room: '10', bed: '3', dayCare: false },
        { id: '205', name: 'Пробный без палаты', room: '', bed: '', dayCare: true }
    ];
    const rows = [
        { id: '204', name: 'Пробный из архива', room: '11', bed: '1', dayCare: true, morning: 36.6 },
        { id: '206', name: 'Пробный со старым профилем', room: '12', bed: '1', profile: 'dayCare' }
    ];
    window.chrome = {
        runtime: { async sendMessage(message) {
            const result = {
                settings: { origin: 'https://bars.test', options: { path: '' } },
                roster: { patients },
                read: { sheet: { revision: 'test', rows } }
            }[message.op];
            assert(result, 'Unexpected temperature message');
            return { ok: true, result };
        } },
        storage: { local: { get: async () => ({}) } }
    };
    for (const file of ['temperature-core.js', 'patient-movement-core.js', 'temperature.js']) window.eval(source(file));
    const $ = id => window.document.getElementById(id);
    await until(() => $('load').onclick);
    await $('load').onclick();
    const screen = $('patients');
    const first = screen.tBodies[0].rows[0];
    assert.equal(first.querySelector('.day-care-mark').textContent, 'ДН');
    assert.equal(first.querySelector('.day-care-mark').hidden, false);
    assert.equal(first.querySelector('.day-care-mark').nextElementSibling.textContent, patients[0].name);
    assert.equal(first.querySelector('.ward-profile select').value, 'dayCare');
    assert.equal(first.querySelector('.ward-profile select').disabled, true);
    assert.equal($('unassigned-list').querySelector('.day-care-mark').hidden, false);
    assert.equal(screen.querySelectorAll('.day-care-mark').length, 3);
    let printed;
    window.print = () => {
        window.dispatchEvent(new window.Event('beforeprint'));
        printed = [...screen.tBodies].map(body => Array.from(body.rows, row => row.textContent));
    };
    $('print').click();
    assert.equal(printed.length, 3);
    assert.equal(printed[0].length, 3);
    assert.equal(first.cells[0].textContent, '10');
    assert.equal(first.cells[0].rowSpan, 3);
    assert.match(printed[0][0], /ДНПробный Дневной/);
    assert.match(printed[0][1], /Пробный Стационарный/);
    assert.match(printed[1][0], /ДНПробный из архива/);
    assert.match(printed[2][0], /ДНПробный со старым профилем/);
    assert.doesNotMatch(source('temperature.css'), /#patients\s*\{[^}]*display:\s*none/);
});

test('список NEW и история болезни показывают температуру проверенной госпитализации', async t => {
    const dom = new JSDOM(`<div cmptype="Grid" name="gridHealingDoctor"><table><tbody>
        <tr cmptype="GridRow" repkeyvalue="100"><td><a name="PAT_LINK" keyvalue="41">Пациент А</a></td><td><span name="SIGNAL_INFO">Сигнал А</span></td></tr>
        <tr cmptype="GridRow"><td><a name="PAT_LINK" keyvalue="42">Пациент Б</a></td><td cont="SIGNAL_INFO"></td></tr>
        <tr cmptype="GridRow"><td><a name="PAT_LINK">Пациент В</a></td><td name="COL_SIGNAL_INFO"></td></tr>
        <tr cmptype="GridRow"><td><a name="PAT_LINK">Пациент Г</a></td><td cont="SIGNAL_INFO"></td></tr>
    </tbody></table></div>`, { runScripts: 'outside-only', url: 'https://bars.test/' });
    t.after(() => dom.window.close());
    const { window } = dom;
    const { document } = window;
    const [first, second, third, fourth] = document.querySelectorAll('tr');
    first.clone = { data: { ID: '100' } };
    second.clone = { data: { ID: '100', PATIENT: '42' } };
    third.clone = { data: { ID: '100', PATIENT_ID: '43', DISEASECASE: '53' } };
    fourth.clone = { data: { HH_ID: '104' } };
    window.HTMLElement.prototype.getClientRects = () => [{}];
    window.eval(source('kidney-bars-adapter.js'));
    window.eval(source('temperature-bars.js'));
    const today = core.day();
    const remote = { ok: true, checkedAt: new Date().toISOString(), sheets: [{
        date: today, post: 1, savedAt: new Date().toISOString(), rows: [
            { id: '100', cardId: '41', caseId: '51', evening: 38.2, morning: 36.6 },
            { id: '103', cardId: '43', caseId: '53', morning: 36.8 },
            { id: '104', evening: 36.6, morning: 36.5 }
        ]
    }] };
    remote.sheets.push({ date: core.offset(today, 1), post: 1, savedAt: remote.checkedAt,
        rows: [{ id: '103', cardId: '43', caseId: '53', evening: 34.9 }] });
    const olderDate = core.offset(today, -4);
    const session = {};
    const preferenceKey = 'temperature-overlay:' + window.location.origin;
    const local = { ['temperature-settings:' + window.location.origin]: { path: '\\\\test\\folder', threshold: 37.5 } };
    let handle, opened, onStorage;
    let captures = 0;
    const chrome = {
        runtime: { id: 'fixture', getURL: name => 'chrome-extension://fixture/' + name,
            onMessage: { addListener: fn => { handle = fn; } },
            sendNativeMessage: async (_name, req) => req.op === 'history' ? { ok: true, sheets: req.id === '203' ? [{
                date: olderDate, post: 1, savedAt: remote.checkedAt, rows: [{ id: '203', evening: 38.1, morning: 36.6 }]
            }] : [] } : remote },
        storage: { local: { get: async key => ({ [key]: local[key] }),
            set: async items => {
                for (const [key, newValue] of Object.entries(items)) {
                    local[key] = newValue;
                    onStorage?.({ [key]: { newValue } }, 'local');
                }
            } },
            session: { set: async items => Object.assign(session, items) } },
        permissions: { contains: async () => true },
        tabs: { get: async () => ({ id: 6, url: window.location.href }),
            onRemoved: { addListener() {} }, create: async options => { opened = options; return { id: 7 }; } },
        scripting: { getRegisteredContentScripts: async () => [{ id: 'existing' }],
            executeScript: async ({ args }) => {
                if (!args) return [];
                captures++;
                return [{ result: { value: window.FillBARSTemperatureBars[args[0]]() } }];
            } }
    };
    vm.runInNewContext(source('temperature-background.js'), {
        chrome, FillBARSTemperatureCore: core, URL, TextEncoder, setTimeout, clearTimeout, crypto: require('node:crypto')
    });
    window.chrome = {
        runtime: { sendMessage: message => new Promise(resolve => handle(message,
            { id: 'fixture', url: window.location.href, tab: { id: 6 }, frameId: 0 }, resolve)) },
        storage: { onChanged: { addListener: callback => { onStorage = callback; } } }
    };
    window.eval(source('temperature-bridge.js'));
    const badge = row => row.querySelector('[data-fillbars-temperature-mark]');
    await until(() => badge(first));
    assert.match(first.cells[1].textContent, /Сигнал А\s*T 38,2\/36,6/);
    assert.match(badge(first).title, /38,2 °C · повышена/);
    assert.equal(badge(first).style.backgroundColor, 'rgb(254, 226, 226)');
    assert.equal(badge(second).disabled, true);
    assert.equal(badge(second).textContent, 'T —/—');
    assert.equal(badge(third).textContent, 'T —/36,8/34,9');
    assert.match(badge(third).title, /Сегодня вечером .*34,9 °C · понижена/);
    assert.equal(badge(third).style.backgroundColor, 'rgb(254, 226, 226)');
    assert.equal(badge(fourth).textContent, 'T 36,6/36,5');
    assert.equal(badge(fourth).style.backgroundColor, 'rgb(237, 242, 247)');
    badge(first).click();
    await until(() => Boolean(opened));
    const token = new URL(opened.url).searchParams.get('card');
    assert.equal(session['temperature-detail:' + token].id, '100');
    async function checkPages(root, id) {
        const buttons = [...root.querySelectorAll('[data-fillbars-temperature-controls] button:not([data-fillbars-temperature-mark])')];
        assert.deepEqual(buttons.map(button => button.textContent), ['График T', 'ЛР']);
        for (const [index, button] of buttons.entries()) {
            const previous = opened;
            button.click();
            await until(() => opened !== previous);
            const params = new URL(opened.url).searchParams;
            assert.equal(params.get('view'), index ? 'register' : null);
            assert.equal(session['temperature-detail:' + params.get('card')].id, id);
        }
    }
    await checkPages(first, '100');
    assert.equal(second.querySelectorAll('[data-fillbars-temperature-controls] button:disabled').length, 3);

    first.clone = { data: { ID: '103', PATIENT: '43', DISEASECASE: '53' } };
    first.querySelector('[name="PAT_LINK"]').setAttribute('keyvalue', '43');
    first.setAttribute('repkeyvalue', '103');
    await until(() => badge(first)?.textContent === 'T —/36,8/34,9');
    assert.doesNotMatch(first.cells[1].textContent, /38,2/);
    await checkPages(first, '103');

    const popup = (op, args = {}) => new Promise(resolve => handle(
        { type: 'fillbars-temperature', op, tabId: 6, ...args },
        { id: 'fixture', url: 'chrome-extension://fixture/popup.html' }, resolve));
    assert.equal((await popup('overlay-settings')).result.enabled, true);
    assert.equal((await popup('set-overlay', { enabled: false })).result.enabled, false);
    assert.equal(local[preferenceKey], false);
    assert.equal((await popup('overlay-settings')).result.enabled, false);
    assert.equal(badge(first), null);
    assert.equal(first.querySelector('[data-fillbars-temperature-controls]'), null);
    assert.equal(document.querySelector('[data-fillbars-temperature-state]'), null);
    assert.equal(first.cells[1].textContent, 'Сигнал А');
    const previousCaptures = captures;
    assert.equal((await window.chrome.runtime.sendMessage({ type: 'fillbars-temperature', op: 'overlay' })).result.configured, false);
    assert.equal(captures, previousCaptures);
    assert.equal((await popup('set-overlay', { enabled: true })).result.enabled, true);
    await until(() => badge(first)?.textContent === 'T —/36,8/34,9');

    const shell = document.createElement('section');
    const variables = { HH_ID: '203', PERSMEDCARD: '81', DISEASECASE: '91', AGENT: '61' };
    shell.D3Form = { page: { getVar: key => variables[key] } };
    shell.innerHTML = '<div class="hosp_history_new"><span name="PAT_FIO">Пациент Д</span>'
        + '<table><tr><td><span name="SIGNAL_INFO">Аллергия</span><a name="SIGNAL_INFO_LINK">Подробнее</a></td></tr></table></div>';
    document.body.append(shell);
    await until(() => badge(shell)?.querySelector('svg'));
    assert.match(badge(shell).textContent, /^38,1\/36,6 · \d{2}\.\d{2}$/);
    assert.match(badge(shell).title, /38,1 °C · повышена/);
    assert.equal(shell.querySelector('[name="SIGNAL_INFO"]').textContent, 'Аллергия');
    const previousOpen = opened;
    badge(shell).click();
    await until(() => opened !== previousOpen);
    const historyToken = new URL(opened.url).searchParams.get('card');
    assert.equal(session['temperature-detail:' + historyToken].id, '203');
    await checkPages(shell, '203');
    const oldKey = badge(shell).dataset.row;
    variables.HH_ID = '204';
    variables.PERSMEDCARD = '82';
    shell.querySelector('[name="PAT_FIO"]').textContent = 'Пациент Е';
    const stale = await window.chrome.runtime.sendMessage({ type: 'fillbars-temperature', op: 'open', key: oldKey, id: '203' });
    assert.equal(stale.ok, false);
    await until(() => badge(shell)?.textContent === '—');
    assert.match(badge(shell).title, /нет замеров/);
    await checkPages(shell, '204');
    const form = shell.querySelector('.hosp_history_new');
    form.insertAdjacentHTML('beforeend', '<div class="time_div"><table class="form-table"><tbody>' +
        '<tr><td><b name="label_hp_meas_prescs">Журнал измерений</b></td></tr>' +
        '<tr name="hh_dietary_tr"><td>Режим и питание<span name="DIET_COUNT"></span></td></tr></tbody></table></div>');
    const belowMenu = '.time_div > table + [data-fillbars-temperature-controls]';
    await until(() => form.querySelector(belowMenu));
    await checkPages(form, '204');
    await popup('set-overlay', { enabled: false });
    await until(() => form.querySelector(belowMenu));
    assert.equal(badge(shell), null);
    assert.equal(badge(first), null);
    await checkPages(form, '204');
});

test('для шапки листа читаются только возраст и рост выбранного пациента', async t => {
    const dom = new JSDOM('<div cmptype="Grid" name="GRID_HH"></div>', {
        runScripts: 'outside-only', url: 'https://bars.test/'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    window.HTMLElement.prototype.getClientRects = () => [1];
    window.eval(source('kidney-bars-adapter.js'));
    const requests = [];
    window.FillBARSKidneyBars.createDatasetReader = () => async (_form, dataset, fields, variables) => {
        requests.push({ dataset, fields: Array.from(fields), variables: { ...variables } });
        if (dataset === 'pmc') return [{ AGE: '52' }];
        return [
            { ANTHROP_NAME: 'Масса тела', A_VALUE: '63', MEAS: 'кг' },
            { ANTHROP_NAME: 'Рост', A_VALUE: '1,78', MEAS: 'м' }
        ];
    };
    window.eval(source('temperature-bars.js'));
    const api = window.FillBARSTemperatureBars;
    assert.equal(await api.registrationPatient({ origin: 'https://different.test', agent: '15' }), null);
    assert.deepEqual({ ...await api.registrationPatient({ origin: 'https://bars.test', agent: '15', cardId: '51' }) },
        { age: '52', height: '178' });
    assert.deepEqual(requests, [
        { dataset: 'DS_CONSITUTION_SPS', fields: ['ANTHROP_NAME', 'A_VALUE', 'MEAS'], variables: { AGENT: '15' } },
        { dataset: 'pmc', fields: ['AGE'], variables: { PATIENT_ID: '51' } }
    ]);
});

test('ведомость показывает другие посты по алфавиту и подхватывает перенос с показателями', async t => {
    const dom = new JSDOM(source('temperature.html'), {
        runScripts: 'outside-only', url: 'https://example.test/temperature.html?tab=6'
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    const $ = id => window.document.getElementById(id);
    const patients = [
        { id: '18', name: 'Яковлев', room: '20', bed: '1' },
        { id: '11', name: 'Борисов', room: '11', bed: '3' },
        { id: '13', name: 'Андреев', room: '8', bed: '2', caseId: '51', cardId: '41' }
    ];
    let placement, moveRequest;
    const old = { id: '13', room: '8', bed: '2', evening: 38.2, morning: 36.6, urine: 0 };
    const dialog = $('placement-dialog');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    window.chrome = {
        storage: { local: { get: async () => ({}) } },
        runtime: { sendMessage: async message => {
            const { op, post } = message;
            let result;
            if (op === 'settings') result = { origin: 'https://bars.test', options: { path: '\\\\test\\folder', threshold: 37.5 } };
            else if (op === 'roster') result = { patients };
            else if (op === 'read') result = {
                wardMoves: true, layoutRevision: placement ? 'after' : null, placements: placement ? [placement] : [],
                sheet: { revision: placement ? 'after' : 'before', rows: post === 1 && !placement ? [old]
                    : post === 2 && placement ? [{ ...old, ...placement }] : [] }
            };
            else if (op === 'move-ward') {
                moveRequest = message;
                placement = { id: message.patient.id, room: message.patient.room, bed: message.patient.bed, post: 2 };
                result = { layoutRevision: 'after' };
            } else assert.fail('Unexpected operation ' + op);
            return { ok: true, result };
        } }
    };
    window.eval(source('temperature-core.js'));
    window.eval(source('patient-movement-core.js'));
    window.eval(source('temperature.js'));
    await until(() => $('load').onclick);
    $('load').click();
    await until(() => $('other-posts-list').children.length === 2);
    assert.deepEqual([...$('other-posts-list').children].map(item => item.firstChild.textContent.split(' · ')[0]),
        ['Андреев', 'Яковлев']);
    $('other-posts-list').querySelector('button').click();
    assert(dialog.open);
    $('placement-room').value = '12';
    $('placement-bed').value = '4';
    $('placement-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await until(() => $('status').textContent.includes('Размещение сохранено'));
    assert(!dialog.open);
    assert.equal(moveRequest.post, 1);
    assert.equal(moveRequest.base, null);
    assert.equal(moveRequest.patient.id, '13');
    assert.equal(moveRequest.patient.room, '12');
    assert.equal(moveRequest.patient.bed, '4');
    assert(!Object.hasOwn(moveRequest.patient, 'name'));
    const row = [...$('patients').rows].find(item => item.textContent.includes('Андреев'));
    assert.equal(row.querySelector('.ward-room').textContent, '12');
    assert.deepEqual([...row.querySelectorAll('.measurement')].map(input => input.value), ['38,2', '36,6']);
    assert.equal(row.querySelector('.ward-urine input').value, '0');
    assert(![...$('other-posts-list').children].some(item => item.textContent.includes('Андреев')));
    await until(() => !$('load').disabled);
    $('post').value = '1';
    $('load').click();
    await until(() => !$('load').disabled);
    assert(![...$('patients').rows].some(item => item.textContent.includes('Андреев')));
});

test('удаление из палаты переносит пациента вниз, сохраняется после загрузки и допускает возврат', async t => {
    const dom = new JSDOM(source('temperature.html'), {runScripts:'outside-only', url:'https://example.test/temperature.html?tab=6'});
    t.after(() => dom.window.close());
    const {window} = dom, $ = id => window.document.getElementById(id);
    const patient = {id:'41', caseId:'51', cardId:'61', name:'Учебный пациент', room:'12', bed:'2'};
    let placement, revision = null, fail = false;
    const requests = [];
    $('placement-dialog').showModal = () => { $('placement-dialog').open = true; };
    $('placement-dialog').close = () => { $('placement-dialog').open = false; };
    window.chrome = {storage:{local:{get:async()=>({})}}, runtime:{sendMessage:async message => {
        requests.push(message);
        let result;
        if (message.op === 'settings') result = {origin:'https://bars.test', options:{path:'\\\\test\\folder',threshold:37.5}};
        else if (message.op === 'roster') result = {patients:[patient]};
        else if (message.op === 'read') result = {wardMoves:true, wardUnassign:true, layoutRevision:revision,
            placements:placement?[placement]:[], sheet:{revision:revision||'before',rows:placement?.post===0?[]:[patient]}};
        else if (['unassign-ward','move-ward'].includes(message.op)) {
            if(fail)return {ok:false,error:'Тестовая ошибка сети'};
            revision = message.revision;
            placement = {...message.patient,post:message.op==='unassign-ward'?0:2};
            result = {layoutRevision:revision};
        } else assert.fail(message.op);
        return {ok:true,result};
    }}};
    window.eval(source('temperature-core.js'));
    window.eval(source('patient-movement-core.js'));
    window.eval(source('temperature.js'));
    await until(()=>$('load').onclick);
    $('load').click();await until(()=>$('patients').querySelector('.ward-placement'));
    $('patients').querySelector('.ward-placement').click();
    assert(!$('placement-remove').disabled);
    fail = true;$('placement-remove').click();
    await until(()=>$('placement-error').textContent.includes('ошибка сети'));
    assert($('placement-dialog').open);assert($('patients').textContent.includes(patient.name));
    fail = false;$('placement-remove').click();
    await until(()=>$('status').textContent.includes('удалён из палаты'));
    assert(!$('placement-dialog').open);
    assert(!$('patients').textContent.includes(patient.name));
    assert($('unassigned').open);assert($('unassigned-list').textContent.includes(patient.name));
    assert(!$('other-posts-list').textContent.includes(patient.name));
    const removed = requests.find(message=>message.op==='unassign-ward');
    assert.equal(removed.patient.room,'');assert.equal(removed.patient.bed,'');
    assert(!Object.hasOwn(removed.patient,'name'));
    $('load').click();await until(()=>$('load').disabled===false);
    assert(!$('patients').textContent.includes(patient.name));
    $('unassigned-list').querySelector('button').click();
    assert($('placement-remove').disabled);
    $('placement-room').value='14';$('placement-bed').value='1';
    $('placement-form').dispatchEvent(new window.Event('submit',{cancelable:true}));
    await until(()=>$('status').textContent.includes('Размещение сохранено'));
    assert($('patients').textContent.includes(patient.name));
    assert($('unassigned').hidden);
    assert.equal(requests.find(message=>message.op==='move-ward').post,0);
});

test('локальная копия сохраняется при сетевом сбое и повторяется без передачи ФИО', async t => {
    const store = {};
    let reachable = false;
    let published;
    let firstPostSheet;
    const openedCards = [];
    const response = result => ({ ok: true, result });
    const fixturePatients = [
        { id: '100', caseId: '12', cardId: '34', name: 'Учебный пациент', room: 'Палата №10', bed: 'Палата №10 - 2' },
        { id: '103', name: 'Сосед по палате', room: 'Палата № 10', bed: 'Палата №10 - 3' },
        { id: '104', name: 'Пациент палаты 9', room: 'Палата №9', bed: '1' },
        { id: '101', name: 'Пациент другого поста', room: '19', bed: '1' },
        { id: '102', name: 'Пациент без палаты', room: '', bed: '' }
    ];
    function page() {
        const dom = new JSDOM(source('temperature.html'), {
            runScripts: 'outside-only', url: 'https://example.test/temperature.html?tab=6'
        });
        t.after(() => dom.window.close());
        const { window } = dom;
        Object.defineProperty(window.navigator, 'locks', { value: { request: (_, work) => work() } });
        window.chrome = {
            storage: { local: { get: async key => ({ [key]: store[key] }), set: async batch => Object.assign(store, batch) } },
            runtime: { sendMessage: async message => {
                if (message.op === 'settings') return response({
                    origin: 'http://bars.test', options: { path: '\\\\test\\folder', threshold: null }
                });
                if (message.op === 'roster') return response({ patients: fixturePatients });
                if (message.op === 'open-ward-card') {
                    openedCards.push(message);
                    return response({});
                }
                if (message.op === 'room-map') return response({
                    rooms: core.roomMap([{ savedAt: '2026-11-28T08:00:00Z',
                        rows: [{ id: '100', room: '10', evening: 38.2 }] }], ['Палата №19'], 37.5),
                    threshold: 37.5, errors: { 3: 'Сеть отключена' }
                });
                if (message.op === 'read' || message.op === 'write') {
                    if (!reachable) return { ok: false, error: 'Сеть отключена' };
                    if (message.op === 'write') {
                        assert(!Object.hasOwn(message.rows[0], 'name'));
                        const sheet = { revision: message.revision, rows: message.rows };
                        if (message.post === 1) firstPostSheet = sheet;
                        else published = sheet;
                    }
                    return response({ sheet: (message.post === 1 ? firstPostSheet : published) || null,
                        profiles: { '103': 'entChild' } });
                }
                assert.fail('Unexpected operation ' + message.op);
            } }
        };
        window.eval(source('temperature-core.js'));
        window.eval(source('patient-movement-core.js'));
        window.eval(source('temperature.js'));
        return window;
    }
    const window = page();
    const $ = id => window.document.getElementById(id);
    await until(() => $('load').onclick);
    $('load').click();
    await until(() => !$('save').disabled);
    const table = $('patients');
    assert.equal(table.tBodies.length, 1);
    const [first, second] = table.tBodies[0].rows;
    assert.equal(first.cells[0].rowSpan, 2);
    assert.equal(first.cells[1].textContent, '2');
    assert.equal(second.cells[0].textContent, '3');
    assert.equal(table.tHead.rows[0].cells[3].textContent, 'Профиль');
    const profile = first.querySelector('.ward-profile select');
    assert.equal(profile.value, '');
    profile.value = 'surgeryAdult';
    profile.dispatchEvent(new window.Event('change'));
    assert.equal(first.querySelector('.ward-profile .print-value').textContent, 'Хирургия · взрослые');
    assert.match($('unassigned-list').textContent, /без палаты/);
    const input = $('patients').querySelector('input');
    assert.equal(input.placeholder, '36,6');
    assert.equal(input.value, '');
    assert.equal(input.closest('td').querySelector('.print-value').textContent, '—');
    const secondMeasurement = first.querySelectorAll('input.measurement')[1];
    input.value = '42,9';
    input.dispatchEvent(new window.Event('input'));
    secondMeasurement.value = '31,0';
    secondMeasurement.dispatchEvent(new window.Event('input'));
    assert(!$('save').disabled);
    input.value = '43';
    input.dispatchEvent(new window.Event('input'));
    secondMeasurement.value = '30,9';
    secondMeasurement.dispatchEvent(new window.Event('input'));
    assert(secondMeasurement.closest('td').classList.contains('temperature-out-of-range'));
    secondMeasurement.value = '55.5';
    secondMeasurement.dispatchEvent(new window.InputEvent('input', { inputType: 'insertFromPaste' }));
    assert.equal(secondMeasurement.value, '55,5');
    assert.equal(table.querySelectorAll('.temperature-out-of-range').length, 2);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.match(input.closest('td').querySelector('.measurement-error').textContent, /31,0–42,9 °C/);
    assert.match($('measurement-hint').textContent, /31,0–42,9 °C/);
    assert($('save').disabled);
    await $('save').onclick();
    assert.match($('status').textContent, /Перепроверьте замер/);
    assert($('save').disabled);
    assert.deepEqual(Object.keys(store), []);
    input.value = '36,8';
    input.dispatchEvent(new window.Event('input'));
    assert(!input.hasAttribute('aria-invalid'));
    assert($('save').disabled);
    secondMeasurement.value = '';
    secondMeasurement.dispatchEvent(new window.Event('input'));
    assert(!$('save').disabled);
    input.value = '3';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(input.value, '3');
    $('save').click();
    await until(() => $('status').textContent.includes('Введите температуру в формате'));
    assert.deepEqual(Object.keys(store), []);
    input.value = '382';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(input.value, '38,2');
    const actions = [...first.querySelectorAll('button.open-chart')];
    assert.deepEqual(actions.map(button => button.textContent), ['График', 'ЛР']);
    actions[0].click();
    actions[1].click();
    await until(() => openedCards.length === 2);
    assert.deepEqual(openedCards.map(({ view, row }) => [view, row.id, row.evening]),
        [['chart', '100', '38,2'], ['register', '100', '']]);
    input.value = '38,23';
    input.dispatchEvent(new window.InputEvent('input', { inputType: 'insertFromPaste' }));
    assert.equal(input.value, '38,2');
    const inputs = second.querySelectorAll('input.measurement');
    second.querySelector('button.measurement-default').click();
    inputs[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const volume = first.querySelector('.ward-urine input');
    volume.value = '1200';
    volume.dispatchEvent(new window.Event('input'));
    assert.equal(inputs[0].value, '36,6');
    assert.equal(inputs[1].value, '36,6');
    $('save').click();
    await until(() => $('status').textContent.includes('В общую папку не отправлено'));
    const local = Object.values(store)[0];
    assert.equal(local.rows[0].name, fixturePatients[0].name);
    assert.equal(local.rows[0].evening, 38.2);
    assert.equal(local.rows[0].morning, null);
    assert.equal(local.rows[0].urine, 1200);
    assert.equal(local.rows[0].profile, 'surgeryAdult');
    assert.equal(local.rows[1].evening, 36.6);
    assert.equal(local.rows[1].morning, 36.6);
    assert.equal(local.pending, true);

    reachable = true;
    const reopened = page().document;
    const node = id => reopened.getElementById(id);
    await until(() => node('load').onclick);
    node('load').click();
    await until(() => !node('save').disabled);
    assert.equal(node('patients').querySelector('input').value, '38,2');
    assert.deepEqual([...node('patients').querySelectorAll('.ward-profile select')].map(select => select.value),
        ['surgeryAdult', 'entChild']);
    node('save').click();
    await until(() => node('status').textContent.includes('Сохранено в общей папке'));
    assert.equal(published.revision, local.localId);
    assert.equal(published.rows[0].urine, 1200);
    assert.equal(published.rows[0].profile, 'surgeryAdult');
    assert.equal(published.rows[1].profile, 'entChild');
    assert.equal(Object.values(store)[0].pending, false);

    let movementUrl;
    reopened.defaultView.chrome.runtime.getURL = name => 'chrome-extension://fixture/' + name;
    reopened.defaultView.open = url => { movementUrl = new URL(url); };
    node('open-movement').click();
    assert.equal(movementUrl.searchParams.get('date'), node('date').value);
    assert.equal(movementUrl.searchParams.get('post'), node('post').value);
    node('fill-defaults').click();
    assert.match(node('status').textContent, /36,6 °C: 1/);
    const [existing, filled] = node('patients').tBodies[0].rows[0].querySelectorAll('input.measurement');
    assert.equal(existing.value, '38,2');
    assert.equal(filled.value, '36,6');
    assert.equal(filled.closest('td').querySelector('.print-value').textContent, '36,6');
    assert.equal(published.rows[0].morning, null);
    node('save').click();
    await until(() => node('status').textContent.includes('Сохранено в общей папке'));
    assert.equal(published.rows[0].morning, 36.6);

    node('show-map').click();
    await until(() => node('map-posts').children.length === 3);
    assert(node('ward-sheet').hidden);
    assert(!node('temperature-map').hidden);
    assert.equal(node('map-posts').children[1].querySelector('.map-one strong').textContent, '1');
    assert.match(node('map-posts').children[2].textContent, /Сеть отключена/);
    const room22 = [...node('map-posts').children[2].querySelectorAll('.map-tile')]
        .find(tile => tile.querySelector('small').textContent === 'Палата 22');
    assert(room22.classList.contains('map-unknown'));
    await until(() => !node('show-map').disabled);
    node('show-map').click();
    assert(!node('ward-sheet').hidden);
    assert.equal(filled.value, '36,6');

    await until(() => !node('save').disabled);
    existing.value = '35';
    existing.dispatchEvent(new reopened.defaultView.Event('input'));
    filled.value = '36,';
    filled.dispatchEvent(new reopened.defaultView.Event('input'));
    const previousRevision = published.revision;
    node('save').click();
    await until(() => published.revision !== previousRevision && !node('save').disabled);
    assert.equal(existing.value, '35,0');
    assert.equal(filled.value, '36,0');
    assert.equal(existing.closest('td').querySelector('.print-value').textContent, '35,0');
    assert.equal(published.rows[0].evening, 35);
    assert.equal(published.rows[0].morning, 36);

    published.rows.push({ id: '104', room: 'Палата №9', bed: '1', morning: 38.5, evening: null, mode: '' });
    await until(() => !node('load').disabled);
    node('load').click();
    await until(() => !node('save').disabled);
    assert.doesNotMatch(node('patients').textContent, /Пациент палаты 9/);
    node('save').click();
    await until(() => node('status').textContent.includes('Сохранено в общей папке'));
    assert.equal(published.rows.find(row => row.id === '104').morning, 38.5);

    await until(() => !node('load').disabled);
    node('post').value = '1';
    node('load').click();
    await until(() => node('patients').textContent.includes('Пациент палаты 9'));
    const morning = node('patients').querySelectorAll('input.measurement')[1];
    assert.equal(morning.value, '38,5');
    await until(() => !node('save').disabled);
    morning.value = '';
    morning.dispatchEvent(new reopened.defaultView.Event('input'));
    node('save').click();
    await until(() => node('status').textContent.includes('Сохранено в общей папке'));
    assert.equal(firstPostSheet.rows[0].morning, null);
});
