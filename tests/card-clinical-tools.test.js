'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { buildFixture } = require('./card-fixture');
const { tools, suggest } = require('../clinical-tools');
const { clinicalLabsFromRows, clinicalVitalsFromDiary, clinicalCoreLabs } = require('../kidney-bars-adapter');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const calculate = (id, values) => tools[id].calculate(values, tools[id].fields);
const toolScripts = ['clinical-respiratory.js', 'clinical-surgery.js', 'clinical-medicine.js', 'clinical-tools.js', 'clinical-diseases.js', 'clinical-glossary.js', 'clinical-popup.js'];
const diseases = require('../clinical-diseases')(tools);

test('vascular staging keeps incomplete findings distinct and uses the documented thresholds', () => {
    const chronic = { side: 'right', diabetes: 'no', tissue: 'no', rest: 'no', claudication: 'yes' };
    assert.deepEqual(calculate('chronic', chronic).missing, ['distance']);
    assert.match(calculate('chronic', { ...chronic, distance: 199 }).text, /IIb/);
    assert.match(calculate('chronic', { ...chronic, distance: 200 }).text, /IIa/);
    assert.deepEqual(calculate('chronic', { ...chronic, diabetes: 'yes' }).nextTool, { id: 'wifi', label: 'Перейти к WIfI' });
    assert.match(calculate('chronic', { ...chronic, tissue: 'yes' }).text, /IV/);
    assert.deepEqual(calculate('acute', { side: 'left', contracture: 'none', edema: 'no' }).missing, ['movement']);
    assert.match(calculate('acute', { side: 'left', contracture: 'none', edema: 'no', movement: 'paralysis' }).text, /2Б/);
    assert.match(calculate('acute', { side: 'left', contracture: 'distal' }).text, /3А/);
    const rutherford = { side: 'left', sensation: 'extended', motor: 'weak', artery: 'no', vein: 'yes' };
    assert.match(calculate('rutherford', rutherford).text, /IIb/);
    assert.equal(calculate('rutherford', { ...rutherford, vein: 'no' }).text, undefined);
});

test('WIfI uses measured perfusion and the SVS combination table', () => {
    const exam = { side: 'left', wound: '1', perfusionMethod: 'toe', infection: '0' };
    assert.ok(calculate('wifi', exam).missing.includes('perfusion'));
    assert.match(calculate('wifi', { ...exam, perfusion: 60 }).text, /W1 I0 fI0\. Стадия 1/);
    assert.match(calculate('wifi', { ...exam, perfusion: 40 }).text, /W1 I1 fI0\. Стадия 1/);
    assert.match(calculate('wifi', { ...exam, perfusion: 30 }).text, /W1 I2 fI0\. Стадия 2/);
    assert.match(calculate('wifi', { ...exam, perfusion: 29.9 }).text, /W1 I3 fI0\. Стадия 3/);
    assert.match(calculate('wifi', { ...exam, perfusionMethod: 'oxygen', perfusion: 38, wound: '2', infection: '1' }).text,
        /Левая нога.*W2 I2 fI1\. Стадия 4/);
    assert.match(calculate('wifi', { ...exam, perfusion: 33, wound: '0', infection: '1' }).text, /W0 I2 fI1\. Стадия 2/);
    assert.match(calculate('wifi', { ...exam, perfusion: 20, wound: '3', infection: '3' }).text, /W3 I3 fI3\. Стадия 4/);
});

test('CEAP and hernia categories preserve recurrence, laterality and exact cutoffs', () => {
    const ceap = { side: 'left', examined: 'yes', symptomatic: 'yes', signs: ['c2', 'c6'], recurrentUlcer: 'yes' };
    assert.match(calculate('ceap', ceap).text, /Левая нога.*C6rs/);
    assert.match(calculate('ceap', { ...ceap, signs: [], symptomatic: 'no' }).text, /C0a/);
    assert.deepEqual(calculate('ceap', { ...ceap, signs: ['c2'] }).missing, ['recurrentVeins']);
    assert.match(calculate('groin', { side: 'right', recurrence: 'R', type: 'F', width: 3 }).text, /RF2/);
    assert.match(calculate('groin', { side: 'right', recurrence: 'R', type: 'F', width: 3.1 }).text, /RF3/);
    assert.match(calculate('primary', { type: 'umbilical', width: 1 }).text, /малая/);
    assert.match(calculate('primary', { type: 'umbilical', width: 4 }).text, /средняя/);
    assert.match(calculate('incisional', { zones: ['M2', 'M3'], width: 10, recurrence: 'no' }).text, /M2, M3 W2/);
    assert.match(calculate('incisional', { zones: ['M3'], width: 10.1, recurrence: 'yes' }).text, /W3/);
    assert.match(calculate('hemorrhoids', { prolapse: 'III' }).text, /III/);
    assert.match(calculate('thrombosis', { inflammation: 'II' }).text, /II/);
});

test('clinical scores support separate incomplete inputs and preserve boundary values', () => {
    const pneumonia = { age: 65, confusion: 'no', respiratory: 30, systolic: 90, diastolic: 60 };
    assert.equal(calculate('pneumonia', pneumonia).text, 'CRB‑65: 3/4.');
    assert.match(calculate('pneumonia', { ...pneumonia, urea: 7 }).text, /CURB‑65: 3\/5/);
    assert.match(calculate('pneumonia', { ...pneumonia, urea: 7.1 }).text, /CURB‑65: 4\/5/);
    assert.deepEqual(calculate('severePneumonia', {}).missing, ['examined']);
    assert.match(calculate('severePneumonia', { major: ['shock'] }).text, /критерии тяжёлой ВП выполнены/i);
    const appendicitis = { temperature: 38.5, whiteCells: 15, neutrophils: 85, migration: 'yes', anorexia: 'yes',
        nausea: 'yes', tenderness: 'yes', rebound: 'yes', vomiting: 'yes', pain: 'yes', peritoneum: '3' };
    assert.equal(calculate('appendicitis', appendicitis).text, 'Альварадо: 10/10.');
    assert.match(calculate('appendicitis', { ...appendicitis, crp: 50 }).text, /AIR: 11\/12/);
    const injury = new Date(Date.now() - 3_600_000);
    const localDate = new Date(injury.getTime() - injury.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    assert.match(calculate('burns', { age: 46, weight: 75, area: 20, injury: localDate, infused: 0 }).text, /6000 мл/);
});

test('pneumonia includes separate ATS/IDSA, SMART-COP and PSI/PORT and handles threshold cases', () => {
    const exam = { age: 50, confusion: 'no', respiratory: 24, pulse: 124, systolic: 90, temperature: 39.9,
        malignancy: 'no', liverDisease: 'no', heartFailure: 'no', stroke: 'no', kidneyDisease: 'no' };
    assert.match(calculate('psi', exam).text, /класс I\b/);
    assert.ok(calculate('psi', { ...exam, pulse: 125 }).missing.includes('urea'));
    const psi = { ...exam, age: 68, sex: 'female', institution: 'no', pulse: 125, ph: 7.37, urea: 9, sodium: 131,
        glucose: 5, hematocrit: 32, saturation: 89, effusion: 'no' };
    assert.match(calculate('psi', psi).text, /78 баллов, класс III/);
    const smart = { ...exam, respiratory: 25, pulse: 125, systolic: 89, multilobar: 'yes', albumin: 34.9,
        saturation: 93, confusion: 'yes', ph: 7.34 };
    assert.match(calculate('smartCop', smart).text, /11\/11/);
    assert.match(calculate('smartCop', { ...smart, age: 51 }).text, /8\/11/);
    const ats = calculate('severePneumonia', { minor: ['respiratory'], respiratory: 30, temperature: 35.9, platelets: 99 });
    assert.match(ats.text, /3 малых.*критерии тяжёлой ВП выполнены/i);
    assert.match(calculate('severePneumonia', { major: ['ventilation'] }).text, /1 больших/);
});

test('additional surgical and medical tools yield results with the right boundaries', () => {
    const profiles = [
        ['aas', { age: 50, sex: 'female', pain: 'yes', migration: 'yes', tenderness: 'yes', guarding: '4', whiteCells: 14, neutrophils: 83, crp: 25, hours: 10 }, /23\/23/],
        ['cholecystitis', { a: 'yes', b: 'yes', c: 'yes', organChecked: 'yes', whiteCells: 18, mass: 'no', hours: 73, localSevere: 'no' }, /Степень II\./],
        ['cholangitis', { a: 'yes', b: 'yes', c: 'yes', organ: ['hepatic'] }, /Степень III/],
        ['bisap', { age: 61, urea: 9, mentalBISAP: 'yes', sirs: ['temperature', 'pulse'], effusion: 'yes' }, /5\/5/],
        ['atlanta', { failure: 'persistent' }, /тяжёлая форма/],
        ['marshall', { pfRatio: 300, creatinine: 160, circulatory: '0' }, /дыхание 2.*Критерий.*выполнен/],
        ['caprini', { age: 75, bmi: 25, surgery: '2', done: 'yes', three: ['vte'] }, /8 баллов/],
        ['clavien', { complication: 'IIIb', discharge: 'yes' }, /IIIbd/],
        ['hinchey', { stage: 'II' }, /Hinchey: II/],
        ['rcri', { procedure: 'yes', ischemic: 'no', heartFailure: 'no', stroke: 'no', insulin: 'no', creatinine: 176.8 }, /2\/6/],
        ['burnArea', { rightLeg: 50, done: 'yes' }, /9%/],
        ['lundBrowder', { age: 5, head: 100, leftShin: 50, done: 'yes' }, /15\.75%/],
        ['news2', { respiratory: 25, saturation: 95, oxygen: 'yes', scale: 'two', systolic: 90, pulse: 131, mental: 'cvpu', temperature: 35 }, /19\/20/],
        ['wellsPe', { dvtSigns: 'yes', alternative: 'no', pulse: 101, immob: 'no', history: 'no', hemoptysis: 'no', cancer: 'no' }, /4\.5\/12\.5.*вероятна/],
        ['wellsDvt', { cancer: 'no', immob: 'no', bed: 'no', tenderness: 'yes', wholeLeg: 'yes', calf: 'yes', edema: 'no', collateral: 'no', prior: 'no', alternative: 'yes' }, /1\/9.*маловероятен/],
        ['dDimer', { age: 74 }, /740/],
        ['blatchford', { sex: 'female', urea: 8, hemoglobin: 99, systolic: 90, pulse: 100, melena: 'yes', syncope: 'yes', liverDisease: 'yes', heartFailure: 'yes' }, /19\/23/],
        ['aki', { creatinine: 200, baseline7: 100, urineRate: 0.2, urineHours: 24, rrt: 'no' }, /стадия 3/],
        ['cha', { age: 75, sex: 'female', heartFailure: 'no', hypertension: 'yes', diabetes: 'no', stroke: 'yes', vascular: 'no' }, /VA: 5\/8.*VASc: 6\/9/],
        ['hasBled', { age: 65, systolic: 161, renal: 'yes', hepatic: 'no', stroke: 'no', bleeding: 'no', inr: 'no', drugs: 'no', alcohol: 'no' }, /3\/9/],
        ['nihss', Object.fromEntries(Object.keys(tools.nihss.fields).map(key => [key, '0'])), /0\/42/],
        ['mrs', { status: '6' }, /6\/6/],
        ['pf', { pao2: 75, fio2: 50 }, /150/],
        ['sofa', { pfRatio: 99, supported: 'yes', platelets: 19, bilirubin: 300, cv: '4', gcs: 3, creatinine: 500 }, /24\/24/],
        ['rass', { rass: '-3' }, /-3/],
        ['camIcu', { rass: '0', acute: 'yes', attention: 3, thinking: 2 }, /положительный/]
    ];
    for (const [id, input, pattern] of profiles) assert.match(calculate(id, input).text, pattern, id);
    for (const [id, tool] of Object.entries(tools)) {
        assert.doesNotThrow(() => calculate(id, {}), id);
        for (const link of tool.related || []) assert.ok(tools[link.id], `${id}: ${link.id}`);
    }
});

test('autofill uses dated, correctly dimensioned laboratory values and an open dated diary', () => {
    const values = clinicalLabsFromRows([
        { SVISIT_DATE: '02.10.2026', RES: 'Мочевина в моче: 50 ммоль/л; Лейкоциты: 25 кл/мкл; Нейтрофилы: 5 ×10^9/л; СРБ: 5 мг/дл' },
        { SVISIT_DATE: '01.10.2026 10:00', RES: 'Мочевина: 8,2 ммоль/л<br>Лейкоциты: 15 ×10^9/л; Нейтрофилы: 81 %; С-реактивный белок: 12 мг/л' }
    ]);
    assert.deepEqual(Object.values(values).map(item => item.value), [8.2, 15, 81, 12]);
    assert(Object.values(values).every(item => item.date === '01.10.2026 10:00'));
    assert.deepEqual(clinicalVitalsFromDiary({ VISIT_DATE: '01.10.2020', VISIT_TIME: '', THD: '30' }), {});
    const vitals = clinicalVitalsFromDiary({ VISIT_DATE: '01.10.2020', VISIT_TIME: '10:00', TEMPERATURE: '38,5', AD: '90/60', THD: '30' });
    assert.deepEqual(Object.values(vitals).map(item => item.value), [38.5, 30, 90, 60]);
    assert.equal(suggest('К40.9'), 'groin');
    assert.equal(suggest('K43.6'), '');
    const extra = clinicalLabsFromRows([{ SVISIT_DATE: '01.10.2026 10:00', RES: 'Альбумин: 31 г/л; Натрий: 125 ммоль/л; Общий билирубин: 90 мкмоль/л; HCT: 29 %; PLT: 84 ×10^9/л' }]);
    assert.equal(extra.albumin.value, 31);
    assert.equal(extra.platelets.value, 84);
    const changes = clinicalCoreLabs({ creatinine: [
        { date: '08.10.2026 10:00', value: '170', unit: 'мкмоль/л' }, { date: '07.10.2026 10:00', value: '1.5', unit: 'мг/дл' },
        { date: '02.10.2026 10:00', value: '83', unit: 'мкмоль/л' }, { date: '01.10.2026 09:59', value: '50', unit: 'мкмоль/л' }
    ] });
    assert.equal(changes.creatinine48.value, 132.60000000000002);
    assert.equal(changes.baseline7.value, 83);
});

test('popup suggests a tool and prefills data while keeping leg and patient edits separate', t => {
    const { window } = new JSDOM(read('popup.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const file of toolScripts) window.eval(read(file));
    const doc = window.document;
    const selector = doc.getElementById('clinicalToolSelect');
    const api = window.FillBARSClinicalPopup;
    const change = (name, value) => {
        const control = doc.querySelector(`#clinicalFields [name="${name}"]`);
        control.value = value;
        control.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    api.setData({ clinicalContext: { historyKey: 'one', icdCode: 'J18.9' }, clinicalLabs: {
        urea: { value: 8, date: '01.10.2026', unit: 'ммоль/л' }
    } }, 67);
    assert.equal(selector.value, 'pneumonia');
    assert.equal(doc.querySelector('[name="age"]').value, '67');
    assert.equal(doc.querySelector('[name="urea"]').value, '8');
    assert.match(doc.getElementById('clinicalFields').textContent, /01\.10\.2026/);
    selector.value = 'acute';
    selector.dispatchEvent(new window.Event('change'));
    change('side', 'right');
    change('contracture', 'distal');
    assert.match(doc.getElementById('clinicalResult').textContent, /Правая нога.*3А/);
    change('side', 'left');
    assert.equal(doc.querySelector('[name="contracture"]').value, '');
    change('side', 'right');
    assert.equal(doc.querySelector('[name="contracture"]').value, 'distal');
    api.setData({ clinicalContext: { historyKey: 'two', icdCode: 'K64.2' } }, 57);
    assert.equal(selector.value, 'hemorrhoids');
    assert.equal(doc.getElementById('clinicalCopy').disabled, true);
    api.setData({ clinicalContext: { historyKey: 'three', icdCode: 'T23.2' } }, 5);
    assert.equal(selector.value, 'lundBrowder');
    assert.equal(doc.querySelector('[name="age"]').value, '5');
});

test('BISAP counts SIRS checkboxes in the suggested card and the pancreatitis form', t => {
    const { window } = new JSDOM(read('popup.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const file of toolScripts) window.eval(read(file));
    const doc = window.document;
    const api = window.FillBARSClinicalPopup;
    api.setData({ clinicalContext: { historyKey: 'pancreatitis-test', icdCode: 'K85.9' } }, 60);
    assert.equal(doc.getElementById('clinicalToolSelect').value, 'bisap');
    const helpText = doc.getElementById('clinicalGuide').textContent;
    assert.ok(helpText.includes('SIRS (Systemic Inflammatory Response Syndrome / синдром системной воспалительной реакции)'));
    assert.ok(helpText.includes('BISAP (Bedside Index for Severity in Acute Pancreatitis / шкала ранней оценки тяжести острого панкреатита)'));
    assert.match(helpText, /ЧСС \(частота сердечных сокращений\)/);
    assert.equal((helpText.match(/SIRS \(/g) || []).length, 1);
    const result = () => doc.getElementById('clinicalResult').textContent;
    const check = (key, checked, prefix = '') => {
        const box = doc.querySelector(`[name="${prefix}sirs"][value="${key}"]`);
        box.checked = checked;
        box.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const set = (key, value) => {
        const input = doc.querySelector(`[name="${key}"]`);
        input.value = value;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    assert.equal(doc.querySelectorAll('[name="sirs"][type="checkbox"]').length, 4);
    set('urea', '8');
    set('mentalBISAP', 'no');
    set('effusion', 'no');
    check('temperature', true);
    assert.match(result(), /отмечено 1\/4/);
    assert.doesNotMatch(result(), /BISAP: \d\/5/);
    check('pulse', true);
    assert.match(result(), /BISAP: 1\/5.*отмечено 2\/4/);
    check('respiration', true);
    check('leukocytes', true);
    assert.match(result(), /BISAP: 1\/5.*отмечено 4\/4/);
    for (const key of ['temperature', 'pulse', 'respiration', 'leukocytes']) check(key, false);
    assert.doesNotMatch(result(), /BISAP: \d\/5/);
    set('sirsReviewed', 'yes');
    assert.match(result(), /BISAP: 0\/5.*отмечено 0\/4/);

    const disease = doc.getElementById('clinicalDiseaseSelect');
    disease.value = 'pancreatitis';
    disease.dispatchEvent(new window.Event('change'));
    set('urea', '8');
    set('bisap.mentalBISAP', 'no');
    set('bisap.effusion', 'no');
    check('respiration', true, 'bisap.');
    check('leukocytes', true, 'bisap.');
    assert.match(doc.getElementById('clinicalDiseaseResult-bisap').textContent, /BISAP: 1\/5.*отмечено 2\/4/);
});

test('BISAP and the subsequent Atlanta assessments append to the same open diary', async t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    const bars = new JSDOM('', { url: 'https://bars.example/', runScripts: 'outside-only' }).window;
    t.after(() => { window.close(); bars.close(); });
    const { card, openEditor, visible, saved } = buildFixture(bars);
    const ids = { AGENT: '1', PERSMEDCARD: '2', HH_ID: '3', DISEASECASE: '4', HH_DEP_ID: '5' };
    card.form = { page: { getVar: key => ids[key] } };
    bars.HTMLElement.prototype.getBoundingClientRect = function () {
        return { width: visible(this) ? 100 : 0, height: visible(this) ? 20 : 0 };
    };
    for (const script of ['diary-bars-adapter.js', 'kidney-bars-adapter.js']) bars.eval(read(script));
    const adapter = bars.FillBARSKidneyBars;
    const historyKey = adapter.readHistoryContext().historyKey;
    const editor = openEditor({ S_DNEVNIK: 'Первичный осмотр.' });
    const diary = editor.querySelector('[template_field="S_DNEVNIK"] textarea');
    let write;
    window.chrome = { runtime: { sendMessage(request) {
        assert.equal(request.type, 'fillbars-append-clinical-note');
        assert.equal(request.historyKey, historyKey);
        write = adapter.appendClinicalNote(request.historyKey, request.text);
        return write;
    } } };
    for (const script of toolScripts) window.eval(read(script));
    window.FillBARSClinicalPopup.setData({ clinicalContext: { historyKey, icdCode: 'K85.9' } }, 60);
    const doc = window.document;
    const field = (name, value) => {
        const element = doc.querySelector(`#clinicalFields [name="${name}"]`);
        element.value = value;
        element.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const copy = doc.getElementById('clinicalCopy');
    const copyResult = doc.getElementById('clinicalCopyResult');
    async function append() {
        assert.equal(copy.disabled, false);
        copy.click();
        assert.equal((await write).inserted, true);
    }

    field('urea', '9');
    field('mentalBISAP', 'no');
    field('effusion', 'no');
    field('sirsReviewed', 'yes');
    copy.click();
    const bisapWrite = write;
    [...doc.querySelectorAll('.clinical-next-tool')].find(button => button.textContent === 'Классификация Atlanta').click();
    assert.equal(doc.getElementById('clinicalToolSelect').value, 'atlanta');
    assert.equal(copy.disabled, true);
    field('failure', 'ongoing');
    assert.equal(copyResult.disabled, true);
    assert.equal(copy.disabled, true);
    assert.equal((await bisapWrite).inserted, true);
    assert.match(diary.value, /^Первичный осмотр\.\n\nBISAP: 1\/5/);
    await append();
    assert.match(diary.value, /\n\nAtlanta: предварительная оценка\..*не более 48 часов/);
    field('failure', 'transient');
    await append();
    assert.match(diary.value, /\n\nAtlanta: среднетяжёлая форма\./);
    assert.equal((diary.value.match(/BISAP: 1\/5/g) || []).length, 1);
    assert.equal(saved.length, 0);

    const disease = doc.getElementById('clinicalDiseaseSelect');
    disease.value = 'pancreatitis';
    disease.dispatchEvent(new window.Event('change'));
    field('atlanta.failure', 'ongoing');
    assert.match(doc.getElementById('clinicalResult').textContent, /карточек с результатом 0 из 3/);
    assert.equal(copy.disabled, false);
    assert.equal(copyResult.disabled, true);
});

test('the classifications group includes hernias and the perforated ulcer card recalculates PULP from ASA', t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const script of toolScripts) window.eval(read(script));
    const doc = window.document;
    const select = doc.getElementById('clinicalToolSelect');
    for (const id of ['groin', 'primary', 'incisional', 'wifi']) {
        assert.equal(select.querySelector(`option[value="${id}"]`).parentElement.label, 'Классификации');
    }

    select.value = 'perforated';
    select.dispatchEvent(new window.Event('change'));
    const status = doc.querySelector('input[name="asa"]').closest('fieldset');
    assert.equal(status.querySelector('legend').textContent, 'Физический статус ASA');
    assert.match(status.textContent, /ASA IV · \+5 к PULP.*постоянной угрозой жизни/);
    const selectField = (name, value) => {
        const field = doc.querySelector(`#clinicalFields [name="${name}"]`);
        field.value = value;
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    selectField('age', '65');
    selectField('creatinine', '130');
    for (const key of ['liver', 'cancer', 'steroids', 'pulpShock', 'admissionDelay', 'illness', 'boeyShock', 'operationDelay']) {
        selectField(key, 'no');
    }
    const result = () => doc.getElementById('clinicalResult').textContent;
    assert.doesNotMatch(result(), /PULP: \d/);
    for (const [index, points] of [0, 1, 3, 5, 7].entries()) {
        status.querySelector(`input[value="${index + 1}"]`).click();
        assert.ok(result().includes(`Boey: 0/3. PULP: ${points}/18`));
        assert.equal(status.querySelectorAll('input:checked').length, 1);
    }
    assert.match(result(), /ASA V \+7/);
    status.querySelector('input[value=""]').click();
    assert.doesNotMatch(result(), /PULP: \d/);
    assert.match(result(), /Boey: 0\/3/);
});

test('standalone workspace loads the shared form and reads the BARS source on open and refresh', async t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    let response = { ok: true, ambiguous: false };
    let calls = 0;
    window.chrome = { runtime: { sendMessage: async ({ type }) => {
        assert.equal(type, 'fillbars-read-clinical-tools');
        calls++;
        return response;
    } } };
    for (const file of ['kidney-function.js', ...toolScripts, 'clinical-tab.js']) window.eval(read(file));
    await new Promise(resolve => setImmediate(resolve));
    const doc = window.document;
    assert.equal(doc.getElementById('clinicalPanel').open, true);
    assert.match(doc.getElementById('clinicalContext').textContent, /Откройте историю болезни пациента/);
    response = { ok: true, data: { birthDate: '01.01.1960', clinicalContext: { historyKey: 'one', historyNumber: '123/26', icdCode: 'J18.9' } } };
    doc.getElementById('clinicalRefresh').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 2);
    const selector = doc.getElementById('clinicalToolSelect');
    assert.equal(selector.value, 'pneumonia');
    assert.match(doc.getElementById('clinicalContext').textContent, /123\/26/);
    const guide = doc.getElementById('clinicalGuide');
    assert.equal(guide.hidden, false);
    assert.match(guide.textContent, />7 ммоль\/л/);
    const method = guide.querySelector('h2').textContent;
    assert.ok(method.includes('CRB‑65 (Confusion, Respiratory rate, Blood pressure, age ≥65 years / нарушение сознания'));
    assert.ok(method.includes('CURB‑65 (Confusion, Urea, Respiratory rate, Blood pressure, age ≥65 years / нарушение сознания'));
    for (const [id, tool] of Object.entries(tools)) {
        selector.value = id;
        selector.dispatchEvent(new window.Event('change'));
        assert.equal(guide.querySelector('h2').textContent, window.FillBARSClinicalHelp(tool).method);
        assert.ok(guide.querySelector('div p')?.textContent.trim(), `${id} needs a visible guide`);
        assert.equal(guide.querySelector('a').href, tool.source.url);
    }
    selector.value = 'burns';
    selector.dispatchEvent(new window.Event('change'));
    assert.match(guide.textContent, /4 × масса тела/);
    selector.value = '';
    selector.dispatchEvent(new window.Event('change'));
    assert.equal(guide.hidden, true);
});

test('diabetes recommendation opens WIfI and keeps the selected leg and separate drafts', t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const file of toolScripts) window.eval(read(file));
    const doc = window.document;
    const selector = doc.getElementById('clinicalToolSelect');
    const select = id => { selector.value = id; selector.dispatchEvent(new window.Event('change')); };
    const set = (name, value) => {
        const field = doc.querySelector(`#clinicalFields [name="${name}"]`);
        field.value = value;
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    select('chronic');
    set('side', 'left');
    set('diabetes', 'yes');
    const next = doc.querySelector('.clinical-next-tool');
    assert.equal(next.textContent, 'Перейти к WIfI');
    next.click();
    assert.equal(selector.value, 'wifi');
    assert.equal(doc.querySelector('[name="side"]').value, 'left');
    assert.equal(doc.querySelector('#clinicalSources a').href, tools.wifi.source.url);
    assert.match(doc.getElementById('clinicalGuideText').textContent, /Стадия 5 означает.*сохранение стопы невозможным/);
    set('wound', '2');
    set('side', 'right');
    set('wound', '0');
    select('chronic');
    doc.querySelector('.clinical-next-tool').click();
    assert.equal(doc.querySelector('[name="side"]').value, 'left');
    assert.equal(doc.querySelector('[name="wound"]').value, '2');
});

test('favorites persist and move tools to the first group in both views without losing the form', async t => {
    const saved = { 'clinicalFavorite:unknown': true };
    const listeners = [];
    const chrome = { storage: {
        onChanged: { addListener: listener => listeners.push(listener) },
        local: {
            async get(keys) { return Object.fromEntries(keys.map(key => [key, saved[key]])); },
            async set(values) {
                const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
                Object.assign(saved, values);
                listeners.forEach(listener => listener(changes, 'local'));
            },
            async remove(key) {
                delete saved[key];
                listeners.forEach(listener => listener({ [key]: {} }, 'local'));
            }
        }
    } };
    const tick = () => new Promise(resolve => setImmediate(resolve));
    async function view(file) {
        const { window } = new JSDOM(read(file), { runScripts: 'outside-only' });
        t.after(() => window.close());
        window.chrome = chrome;
        for (const script of toolScripts) window.eval(read(script));
        await tick();
        return window;
    }
    const tab = await view('clinical-tools.html');
    const doc = tab.document;
    const selector = doc.getElementById('clinicalToolSelect');
    const star = doc.getElementById('clinicalFavorite');
    assert.equal(star.disabled, true);
    selector.value = 'news2';
    selector.dispatchEvent(new tab.Event('change'));
    const field = doc.querySelector('[name="respiratory"]');
    field.value = '24';
    field.dispatchEvent(new tab.Event('input', { bubbles: true }));
    star.click();
    await tick();
    assert.equal(star.getAttribute('aria-pressed'), 'true');
    assert.equal(selector.value, 'news2');
    assert.equal(doc.querySelector('[name="respiratory"]').value, '24');
    assert.equal(doc.querySelector('optgroup').label, 'Избранное');
    assert.equal(selector.querySelectorAll('option[value="news2"]').length, 1);
    assert.equal(saved['clinicalFavorite:news2'], true);

    const popup = await view('popup.html');
    const popupDoc = popup.document;
    const popupSelector = popupDoc.getElementById('clinicalToolSelect');
    assert.equal(popupDoc.querySelector('optgroup').label, 'Избранное');
    popupSelector.value = 'news2';
    popupSelector.dispatchEvent(new popup.Event('change'));
    popupDoc.getElementById('clinicalFavorite').click();
    await tick();
    assert.equal(saved['clinicalFavorite:news2'], undefined);
    assert.notEqual(doc.querySelector('optgroup').label, 'Избранное');
    assert.equal(star.getAttribute('aria-pressed'), 'false');
    assert.equal(doc.querySelector('[name="respiratory"]').value, '24');
});

test('the clinical workspace prefills diary measurements and sends only the selected note to that history', async t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    const { document } = window;
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const date = '01.10.2020 10:00';
    const clinicalVitals = Object.fromEntries(Object.entries({ temperature: 38.5, pulse: 107, respiratory: 26, systolic: 110,
        diastolic: 70 }).map(([field, value]) => [field, { value, date, unit: '' }]));
    const inserts = [];
    const clipboard = [];
    let response = { ok: true, inserted: true };
    window.chrome = { runtime: { async sendMessage(message) {
        if (message.type === 'fillbars-read-clinical-tools') {
            return { ok: true, data: { birthDate: '01.02.1980', clinicalContext: { historyKey: 'fixture-history' }, clinicalVitals } };
        }
        inserts.push(message);
        return response;
    } } };
    Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text) { clipboard.push(text); } } });
    for (const script of ['kidney-function.js', ...toolScripts, 'clinical-tab.js']) window.eval(read(script));
    await tick();
    const selector = document.getElementById('clinicalToolSelect');
    const choose = id => {
        selector.value = id;
        selector.dispatchEvent(new window.Event('change'));
    };
    choose('pneumonia');
    assert.equal(document.querySelector('[name="diastolic"]').value, '70');
    choose('news2');
    for (const name of ['temperature', 'pulse', 'respiratory', 'systolic']) {
        assert.equal(document.querySelector(`[name="${name}"]`).value, String(clinicalVitals[name].value));
    }
    assert.match(document.getElementById('clinicalFields').textContent, /Открытый дневник · 01\.10\.2020 10:00/);
    choose('hemorrhoids');
    const prolapse = document.querySelector('[name="prolapse"]');
    prolapse.value = 'III';
    prolapse.dispatchEvent(new window.Event('input', { bubbles: true }));
    const button = document.getElementById('clinicalCopy');
    button.click();
    await tick();
    assert.equal(inserts[0].type, 'fillbars-append-clinical-note');
    assert.equal(inserts[0].historyKey, 'fixture-history');
    assert.match(inserts[0].text, /III/);
    assert.deepEqual(clipboard, []);
    assert.match(document.getElementById('clinicalFeedback').textContent, /добавлен в конец открытого дневника/);

    response = { ok: false, message: 'Откройте дневник.' };
    button.click();
    await tick();
    assert.deepEqual(clipboard, [inserts[0].text]);
    assert.match(document.getElementById('clinicalFeedback').textContent, /Откройте дневник.*скопирована/);
});

test('a manually entered classification can be copied without an open BARS history', async t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    window.chrome = { runtime: { sendMessage: async () => ({ ok: true }) } };
    const copied = [];
    let clipboardUnavailable = false;
    Object.defineProperty(window.navigator, 'clipboard', { value: {
        async writeText(text) {
            if (clipboardUnavailable) throw new Error('clipboard unavailable');
            copied.push(text);
        }
    } });
    for (const script of ['kidney-function.js', ...toolScripts, 'clinical-tab.js']) window.eval(read(script));
    const tick = () => new Promise(resolve => setImmediate(resolve));
    await tick();
    const doc = window.document;
    assert.match(doc.getElementById('clinicalContext').textContent, /Откройте историю болезни/);
    const selector = doc.getElementById('clinicalToolSelect');
    selector.value = 'hemorrhoids';
    selector.dispatchEvent(new window.Event('change'));
    const copyResult = doc.getElementById('clinicalCopyResult');
    assert.equal(copyResult.disabled, true);
    const prolapse = doc.querySelector('[name="prolapse"]');
    prolapse.value = 'III';
    prolapse.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(copyResult.disabled, false);
    copyResult.click();
    await tick();
    doc.getElementById('clinicalCopy').click();
    await tick();
    assert.deepEqual(copied, [
        'Хронический внутренний геморрой, стадия III.',
        'Хронический внутренний геморрой, стадия III. Для вправления требуется ручное пособие'
    ]);
    clipboardUnavailable = true;
    copyResult.click();
    await tick();
    assert.equal(window.getSelection().toString(), copied[0]);
});

test('disease mode shares pneumonia inputs, restricts imported measurements by date, and copies completed assessments', async t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const script of ['kidney-function.js', ...toolScripts]) window.eval(read(script));
    const doc = window.document;
    const disease = doc.getElementById('clinicalDiseaseSelect');
    const date = doc.getElementById('clinicalDate');
    const copied = [];
    Object.defineProperty(window.navigator, 'clipboard', { value: { async writeText(text) { copied.push(text); } } });
    function setField(name, value) {
        const field = [...doc.querySelectorAll('#clinicalFields [name]')].find(item => item.name === name);
        field.value = value;
        field.dispatchEvent(new window.Event('input', { bubbles: true }));
    }
    window.FillBARSClinicalPopup.setData({ birthDate: '01.06.1960', clinicalContext: { historyKey: 'one', icdCode: 'J18.9' }, clinicalLabs: {
        urea: { value: 8, date: '01.10.2020 10:00', unit: 'ммоль/л' },
        albumin: { value: 27, date: '30.09.2020 12:00', unit: 'г/л' }
    }, clinicalVitals: { respiratory: { value: 32, date: '01.10.2020 12:00', unit: 'в мин.' } } }, 66);
    disease.value = 'pneumonia';
    disease.dispatchEvent(new window.Event('change'));
    date.value = '2020-10-01';
    date.dispatchEvent(new window.Event('change'));
    assert.equal(doc.getElementById('clinicalToolSelect').value, '');
    assert.equal(doc.querySelectorAll('#clinicalFields [name="respiratory"]').length, 1);
    assert.equal(doc.querySelector('[name="age"]').value, '60');
    assert.equal(doc.querySelector('[name="urea"]').value, '8');
    assert.equal(doc.querySelector('[name="albumin"]').value, '');
    setField('confusion', 'yes');
    setField('multilobar', 'yes');
    setField('systolic', '105');
    setField('diastolic', '70');
    const result = doc.getElementById('clinicalResult');
    assert.match(result.querySelector('#clinicalDiseaseResult-pneumonia').textContent, /CURB‑65: 3\/5/);
    assert.match(result.querySelector('#clinicalDiseaseResult-severePneumonia').textContent, /4 малых/);
    assert.match(result.querySelector('#clinicalDiseaseResult-smartCop').textContent, /Укажите.*Альбумин/);
    assert.match(result.querySelector('h2').textContent, /01\.10\.2020.*2 из 4/);
    doc.getElementById('clinicalCopyResult').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(copied[0], /Внебольничная пневмония.*01\.10\.2020/);
    assert.match(copied[0], /CURB‑65.*\nАТО\/АОИБ/);
    assert.doesNotMatch(copied[0], /SMART‑COP/);
    date.value = '2020-09-30';
    date.dispatchEvent(new window.Event('change'));
    assert.equal(doc.querySelector('[name="confusion"]').value, '');
    assert.equal(doc.querySelector('[name="albumin"]').value, '27');
    date.value = '2020-10-01';
    date.dispatchEvent(new window.Event('change'));
    assert.equal(doc.querySelector('[name="confusion"]').value, 'yes');
});

test('combined assessments keep clinically distinct inputs separate and pass derived values between scales', () => {
    const af = diseases.af.fields;
    assert.ok(af['cha.stroke'] && af['hasBled.stroke']);
    const appendicitis = diseases.appendicitis.fields;
    assert.ok(appendicitis['appendicitis.nausea'] && appendicitis['ripasa.nausea']);
    const adultBurns = diseases.burns.evaluate({ 'burnArea.rightLeg': 50, 'burnArea.done': 'yes', age: 48, weight: 80 });
    assert.equal(adultBurns[1].values.area, 9);
    assert.deepEqual(Object.keys(diseases.acuteIschemia.fields.side.options), ['right', 'left']);
    assert.equal(new Set(Object.values(diseases).flatMap(disease => disease.ids)).size, Object.keys(tools).length);
    for (const [id, disease] of Object.entries(diseases)) assert.doesNotThrow(() => disease.evaluate({}), id);
});

test('disease help is discoverable on hover, focus and press and exposes its source link', t => {
    const { window } = new JSDOM(read('clinical-tools.html'), { runScripts: 'outside-only' });
    t.after(() => window.close());
    for (const script of toolScripts) window.eval(read(script));
    const doc = window.document;
    const disease = doc.getElementById('clinicalDiseaseSelect');
    disease.value = 'pneumonia';
    disease.dispatchEvent(new window.Event('change'));
    assert.equal(doc.querySelectorAll('.clinical-help-button').length, 4);
    const button = doc.querySelector('#clinicalDiseaseResult-smartCop .clinical-help-button');
    const panel = doc.getElementById(button.getAttribute('aria-controls'));
    assert.equal(panel.hidden, true);
    button.parentElement.dispatchEvent(new window.Event('pointerenter'));
    assert.equal(panel.hidden, false);
    assert.match(panel.textContent, /максимум 11 баллов/);
    assert.ok(panel.textContent.includes('SMART‑COP (Systolic blood pressure, Multilobar involvement'));
    assert.ok(panel.textContent.includes('SpO₂ (Peripheral oxygen saturation / насыщение крови кислородом'));
    assert.equal(panel.querySelector('a').href, tools.smartCop.source.url);
    button.parentElement.dispatchEvent(new window.Event('pointerleave'));
    assert.equal(panel.hidden, true);
    button.focus();
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    panel.querySelector('a').focus();
    assert.equal(panel.hidden, false);
    panel.querySelector('a').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(panel.hidden, true);
    assert.equal(doc.activeElement, button);
    button.click();
    assert.equal(panel.hidden, false);
    disease.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    assert.equal(panel.hidden, true);
});

test('the history launch button is placed by the history number and follows BARS rerenders', async t => {
    const { window } = new JSDOM('<div class="healing_emp"></div>', { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const doc = window.document;
    const sent = [];
    window.HTMLElement.prototype.getClientRects = function () { return this.hidden ? [] : [{}]; };
    window.chrome = { runtime: { sendMessage: async message => { sent.push({ ...message }); return { ok: true }; } } };
    const run = () => window.eval(read('clinical-history.js'));
    const tick = () => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    const launch = '[data-fillbars-clinical-history]';
    run();
    assert.equal(doc.querySelector(launch), null);
    const card = doc.createElement('section');
    card.className = 'hosp_history_new';
    card.innerHTML = '<span name="PAT_FIO">Тестовый пациент</span><span name="HH_PREF_NUMB">Учебная история</span>'
        + '<button data-fillbars-clinical-history disabled>f</button>';
    const stale = card.querySelector(launch);
    doc.body.append(card);
    await tick();
    assert.equal(doc.querySelector('[name="HH_PREF_NUMB"]').nextElementSibling, doc.querySelector(launch));
    run();
    assert.equal(doc.querySelectorAll(launch).length, 1);
    const button = doc.querySelector(launch);
    assert.notEqual(button, stale);
    button.click();
    await tick();
    assert.deepEqual(sent, [{ type: 'fillbars-open-clinical-tools', fromHistory: true }]);
    assert.equal(button.disabled, false);
    const another = card.cloneNode(false);
    card.after(another);
    await tick();
    assert.equal(doc.querySelector(launch), null);
    card.hidden = true;
    await tick();
    assert.ok(another.querySelector(launch));
});

test('doctor and duty doctor diaries get an independent f button beside Save', async t => {
    const { window } = new JSDOM('', { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const doc = window.document;
    const { openEditor, visible, saved } = buildFixture(window);
    const tick = () => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    window.HTMLElement.prototype.getClientRects = function () { return visible(this) ? [{}] : []; };
    const sent = [];
    window.chrome = { runtime: { async sendMessage(request) { sent.push({ ...request }); return { ok: true }; } } };
    window.eval(read('clinical-history.js'));
    const historyButton = doc.querySelector('[data-fillbars-clinical-history]');
    const selector = '[data-fillbars-clinical-diary]';
    assert.ok(historyButton);
    assert.equal(doc.querySelector(selector), null);

    const diary = openEditor({ S_DNEVNIK: 'Черновик осмотра' });
    await tick();
    const button = diary.querySelector(selector);
    const save = diary.querySelector('[name="Btn_SaveClose"]');
    assert.ok(button);
    assert.equal(save.nextElementSibling, button);
    assert.notEqual(button, historyButton);
    button.click();
    await tick();
    assert.deepEqual(sent, [{ type: 'fillbars-open-clinical-tools', fromHistory: true }]);
    assert.equal(diary.querySelector('[template_field="S_DNEVNIK"] textarea').value, 'Черновик осмотра');
    assert.equal(saved.length, 0);

    const service = diary.querySelector('[name="Ctrl_SERVICE"] input');
    service.value = 'Осмотр хирурга';
    service.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick();
    assert.equal(diary.querySelector(selector), null);
    service.value = 'Дневник дежурного врача';
    service.dispatchEvent(new window.Event('change', { bubbles: true }));
    await tick();
    assert.equal(diary.querySelectorAll(selector).length, 1);
    diary.querySelector(selector).click();
    await tick();
    assert.deepEqual(sent[1], { type: 'fillbars-open-clinical-tools', fromHistory: true });
    assert.equal(diary.querySelector('[template_field="S_DNEVNIK"] textarea').value, 'Черновик осмотра');
    assert.equal(saved.length, 0);
    diary.closest('.window').remove();
    await tick();
    assert.equal(doc.querySelector(selector), null);
    assert.equal(doc.querySelector('[data-fillbars-clinical-history]'), historyButton);
});

test('individual and grouped BARS examinations open scales and accept the conclusion in the active record', async t => {
    const { window } = new JSDOM('', { url: 'https://bars.example/', runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    const { card, openEditor, visible, saved } = buildFixture(window);
    card.form = { page: { getVar: key => ({ AGENT: '1', PERSMEDCARD: '2', HH_ID: '3', DISEASECASE: '4', HH_DEP_ID: '5' })[key] } };
    window.HTMLElement.prototype.getClientRects = function () { return visible(this) ? [{}] : []; };
    window.HTMLElement.prototype.getBoundingClientRect = function () {
        return { width: visible(this) ? 100 : 0, height: visible(this) ? 20 : 0 };
    };
    const sent = [];
    window.chrome = { runtime: { async sendMessage(request) { sent.push({ ...request }); return { ok: true }; } } };
    for (const script of ['clinical-history.js', 'diary-bars-adapter.js', 'kidney-bars-adapter.js']) window.eval(read(script));
    const adapter = window.FillBARSKidneyBars;
    const historyKey = adapter.readHistoryContext().historyKey;
    const tick = () => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    const examinations = [
        'Осмотр лечащим врачом',
        'Осмотр врачом‑специалистом',
        'Осмотр заведующим отделением',
        'Осмотр лечащим врачом совместно с врачом-специалистом',
        'Осмотр лечащим врачом совместно с заведующим отделением',
        'Осмотр лечащим врачом, врачом-специалистом, заведующим отделением, лечащим врачом совместно с врачом-специалистом, лечащим врачом совместно с заведующим отделением'
    ];
    for (const service of examinations) {
        const form = openEditor({ S_DNEVNIK: 'Текст осмотра.', STAC_PLAN: 'План обследования.' });
        form.querySelector('[name="Ctrl_SERVICE"] input').value = service;
        const note = form.querySelector('[template_field="S_DNEVNIK"] textarea');
        if (service.includes(',')) {
            form.querySelector('[template_field="S_DNEVNIK"]').remove();
            const justification = window.document.createElement('table');
            justification.setAttribute('cmptype', 'FillingTextArea');
            justification.setAttribute('template_field', 'OBOSN_DIAG_763');
            justification.setAttribute('readonly', 'true');
            justification.insertRow().insertCell().append(note);
            justification.hidden = true; // The «Основное» tab is open.
            form.append(justification);
            note.readOnly = true;
            assert.equal((await adapter.appendClinicalNote(historyKey, 'BISAP: 1/5.')).code, 'readonly');
            note.readOnly = false;
        }
        await tick();
        const button = form.querySelector('[data-fillbars-clinical-diary]');
        assert.ok(button, service);
        assert.equal(form.querySelector('[name="Btn_SaveClose"]').nextElementSibling, button);
        button.click();
        assert.equal((await adapter.appendClinicalNote(historyKey, 'BISAP: 1/5.')).inserted, true, service);
        assert.equal(note.value, 'Текст осмотра.\n\nBISAP: 1/5.');
        assert.equal(form.querySelector('[template_field="STAC_PLAN"] textarea').value, 'План обследования.');
        form.closest('.window').remove();
    }
    assert.deepEqual(sent, examinations.map(() => ({ type: 'fillbars-open-clinical-tools', fromHistory: true })));
    assert.equal(saved.length, 0);

    const unsupported = openEditor({ S_DNEVNIK: 'Текст осмотра.' });
    unsupported.querySelector('[name="Ctrl_SERVICE"] input').value = 'Осмотр лечащим врачом, консультация';
    await tick();
    assert.equal(unsupported.querySelector('[data-fillbars-clinical-diary]'), null);
    assert.equal((await adapter.appendClinicalNote(historyKey, 'BISAP: 1/5.')).code, 'wrong_service');
    assert.equal(unsupported.querySelector('[template_field="S_DNEVNIK"] textarea').value, 'Текст осмотра.');
});

test('the history button can relaunch after an unsuccessful tab open', async t => {
    const { window } = new JSDOM('<div class="hosp_history_new"></div>', { runScripts: 'outside-only', pretendToBeVisual: true });
    t.after(() => window.close());
    window.HTMLElement.prototype.getClientRects = () => [{}];
    let ok = false;
    window.chrome = { runtime: { sendMessage: async () => ({ ok }) } };
    window.eval(read('clinical-history.js'));
    const button = window.document.querySelector('[data-fillbars-clinical-history]');
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.textContent, 'f!');
    assert.match(button.getAttribute('aria-label'), /Обновите вкладку БАРС/);
    assert.equal(button.disabled, false);
    ok = true;
    button.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.textContent, 'f');
    assert.equal(button.getAttribute('aria-label'), 'Шкалы, формулы и классификации');
});

test('the history launcher registers for granted sites and removes registration when permission is revoked', async () => {
    const events = {};
    const listen = name => ({ addListener: listener => { events[name] = listener; } });
    const allowed = 'https://bars.example/*';
    let origins = ['https://*/*'];
    let script;
    const injections = [];
    const chrome = {
        runtime: { onMessage: listen('message'), onStartup: listen('startup'), onInstalled: listen('installed') },
        storage: { local: { get: async () => ({}) } },
        permissions: { getAll: async () => ({ origins }), onAdded: listen('added'), onRemoved: listen('removed') },
        tabs: { query: async ({ url }) => { assert.equal(url[0], allowed); return [{ id: 8 }]; } },
        scripting: {
            getRegisteredContentScripts: async ({ ids } = {}) => ids && script ? [script] : [],
            registerContentScripts: async ([entry]) => { script = entry; },
            unregisterContentScripts: async () => { script = undefined; },
            executeScript(options, callback) { injections.push(options); callback([]); }
        }
    };
    vm.runInNewContext(read('background.js'), { chrome, URL, importScripts() {} });
    const tick = () => new Promise(resolve => setImmediate(resolve));
    await tick();
    assert.equal(script, undefined);
    origins = [allowed];
    events.added();
    await tick();
    assert.deepEqual([...script.matches], [allowed]);
    assert.deepEqual([...script.js], ['clinical-history.js']);
    assert.equal(injections[0].target.tabId, 8);
    origins = [];
    events.removed();
    await tick();
    assert.equal(script, undefined);
});

test('the clinical workspace reads only its permitted original BARS tab and rejects ambiguous cases', async () => {
    const messages = [];
    const calls = [];
    const source = { id: 8, windowId: 2, url: 'https://bars.example/index.php' };
    const chrome = {
        runtime: { id: 'fixture', getURL: name => `chrome-extension://fixture/${name}`,
            onMessage: { addListener: listener => messages.push(listener) },
            onStartup: { addListener() {} }, onInstalled: { addListener() {} } },
        storage: { local: { get: async () => ({}) } },
        permissions: { contains: async () => true },
        tabs: { create: async options => calls.push(options), query: async () => [source],
            get: async id => { assert.equal(id, 8); return source; } },
        scripting: { getRegisteredContentScripts: async () => [], executeScript(options, callback) {
            calls.push(options);
            callback(options.files ? [] : (options.args?.length === 3 ? [{ result: { ok: true, inserted: true } }] : results));
        } }
    };
    let results = [{ result: { historyFound: true, weight: 80, clinicalContext: { historyKey: 'case' }, hemoglobin: 120 } }];
    vm.runInNewContext(read('background.js'), { chrome, URL, importScripts() {} });
    const send = (type, sender, payload = {}) => new Promise(resolve => messages[0]({ type, ...payload }, { id: 'fixture', ...sender }, resolve));
    assert.equal((await send('fillbars-open-clinical-tools', { tab: source, url: source.url })).ok, true);
    assert.equal(calls[0].openerTabId, source.id);
    const reader = { url: calls[0].url, tab: { id: 9, openerTabId: 8 } };
    const readout = await send('fillbars-read-clinical-tools', reader);
    assert.equal(readout.data.weight, 80);
    assert.equal(readout.data.hemoglobin, undefined);
    assert.equal(calls[1].target.tabId, 8);
    assert.equal(calls[2].args[0], 'https://bars.example');
    assert.equal((await send('fillbars-open-clinical-tools', { url: 'chrome-extension://fixture/popup.html' })).ok, true);
    assert.equal(calls[3].openerTabId, source.id);
    assert.equal((await send('fillbars-read-clinical-tools', { ...reader, url: calls[3].url })).ok, true);
    assert.equal(calls[5].args[0], null);
    assert.equal((await send('fillbars-open-clinical-tools', { tab: source, url: source.url, frameId: 7, documentId: 'original-card-frame' }, { fromHistory: true })).ok, true);
    assert.equal(new URL(calls[6].url).searchParams.get('frame'), '7');
    assert.equal((await send('fillbars-read-clinical-tools', { ...reader, url: calls[6].url })).data.weight, 80);
    assert.deepEqual([...calls[7].target.documentIds], ['original-card-frame']);
    assert.deepEqual([...calls[8].target.documentIds], ['original-card-frame']);
    const embeddedSender = { tab: source, url: 'about:blank', origin: 'https://bars.example', frameId: 7, documentId: 'embedded-card' };
    assert.equal((await send('fillbars-open-clinical-tools', embeddedSender, { fromHistory: true })).ok, true);
    const embeddedReader = { ...reader, url: calls[9].url };
    assert.equal(new URL(embeddedReader.url).searchParams.get('origin'), embeddedSender.origin);
    assert.equal((await send('fillbars-read-clinical-tools', embeddedReader)).data.weight, 80);
    const readEmbedded = calls[11].func.toString();
    const embeddedContext = { origin: embeddedSender.origin, location: { origin: 'null' },
        FillBARSKidneyBars: { read: () => ({ historyFound: true }) } };
    assert.equal(vm.runInNewContext(`(${readEmbedded})("https://bars.example").historyFound`, embeddedContext), true);
    assert.equal(vm.runInNewContext(`(${readEmbedded})("https://unrelated.example")`, embeddedContext), null);
    delete source.url;
    assert.equal((await send('fillbars-open-clinical-tools', embeddedSender, { fromHistory: true })).ok, true);
    const maskedReader = { ...reader, url: calls[12].url };
    assert.equal(new URL(maskedReader.url).searchParams.has('source'), false);
    assert.equal((await send('fillbars-read-clinical-tools', maskedReader)).data.weight, 80);
    assert.deepEqual([...calls[13].target.documentIds], ['embedded-card']);
    assert.equal((await send('fillbars-open-clinical-tools', { ...embeddedSender, origin: 'null' }, { fromHistory: true })).ok, false);
    source.url = 'https://bars.example/index.php';
    results = [...results, ...results];
    assert.equal((await send('fillbars-read-clinical-tools', reader)).ambiguous, true);
    source.url = 'https://other.example/';
    assert.equal((await send('fillbars-read-clinical-tools', reader)).ok, false);
    source.url = 'https://bars.example/index.php';
    results = [{ frameId: 7, documentId: 'original-card-frame', result: { historyFound: true, historyKey: 'case' } }];
    const note = { historyKey: 'case', text: 'Оценка для дневника' };
    assert.equal((await send('fillbars-append-clinical-note', reader, note)).inserted, true);
    assert.deepEqual([...calls.at(-1).target.documentIds], ['original-card-frame']);
    assert.deepEqual([...calls.at(-1).args], ['https://bars.example', 'case', note.text]);
    assert.equal((await send('fillbars-append-clinical-note', { url: 'chrome-extension://fixture/popup.html' }, note)).inserted, true);
    assert.deepEqual([...calls.at(-1).args], [null, 'case', note.text]);
    assert.equal((await send('fillbars-append-clinical-note', reader, { ...note, historyKey: 'different' })).ok, false);
    assert.equal(calls.at(-1).args.length, 1);
    results = [...results, ...results];
    assert.equal((await send('fillbars-append-clinical-note', reader, note)).ok, false);
    assert.equal(calls.at(-1).args.length, 1);
});
