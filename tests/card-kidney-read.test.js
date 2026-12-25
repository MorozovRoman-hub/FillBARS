'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { buildFixture } = require('./card-fixture');

function fixture(t, options = {}) {
    const dom = new JSDOM('<div class="hosp_history_new"></div><div class="wrap_analyses"></div><div class="labmed_analize_new"><input value="unsaved order"></div>',
        { url: 'https://bars.example/mis/index.php', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    t.after(() => w.close());
    const vars = { AGENT: '7', PERSMEDCARD: '11', HH_ID: '19', DISEASECASE: '31', HH_DEP_ID: '23' };
    const history = w.document.querySelector('.hosp_history_new');
    history.getBoundingClientRect = () => ({ width: 0, height: 0 }); // Hidden under the order dialog.
    history.form = { page: { getVar: key => vars[key], getCaption: key => ({ PAT_SEX: 'Женский', PAT_BDATE: '02.03.1980' })[key] || '' } };
    const visibleLab = w.document.querySelector('.wrap_analyses');
    visibleLab.form = { page: { getVar: key => vars[key], getDataSet: () => ({ data: [{ DISEASECASE: '31', HH_DEP: '23', RES: 'Гемоглобин: 999 г/л' }] }),
        setVar() { assert.fail('must not change the visible laboratory filter'); } } };
    w.openWindow = () => assert.fail('must not mount BARS forms or run their selectAction/onshow');
    w.closeWindow = () => assert.fail('must not close the user laboratory order');
    const requests = [];
    const definitions = {
        DS_CONSITUTION_SPS: { form: 'ArmPatientsInDep/patients_information', vars: { AGENT: 'agent_g0' } },
        DS_ANALYSES: { form: 'ArmPatientsInDep/Wrappers/analyses', vars: { DISEASECASE: 'DIS_g0', HH_DEP_ID: 'HH_DEP_ID_g1' } }
    };
    const labRows = '<row><DISEASECASE>999</DISEASECASE><HH_DEP>23</HH_DEP><RES>Гемоглобин: 999 г/л</RES></row>'
        + '<row><DISEASECASE>31</DISEASECASE><HH_DEP>20</HH_DEP><SVISIT_DATE>24.10.2026</SVISIT_DATE><RES>Гемоглобин: 129 г/л; Креатинин: 61 мкмоль/л; Глюкоза: 6,4 ммоль/л</RES></row>'
        + '<row><DISEASECASE>31</DISEASECASE><HH_DEP>18</HH_DEP><SVISIT_DATE>22.10.2026</SVISIT_DATE><RES>Гемоглобин: 145 г/л; Креатинин: 88 мкмоль/л</RES></row>';
    w.fetch = async (url, request) => {
        const params = Object.fromEntries(request.body);
        requests.push({ url, params, request });
        assert.equal(request.method, 'POST');
        assert.equal(request.credentials, 'same-origin');
        assert.equal(url.origin, w.location.origin);
        if (url.pathname.endsWith('/getform.php')) {
            const [name, def] = Object.entries(definitions).find(([, def]) => def.form === url.searchParams.get('Form'));
            const bindings = Object.entries(def.vars).map(([src, get]) => `<var src="${src}" get="${get}"></var>`).join('');
            return { ok: true, headers: { get: () => 'form-cache' }, text: async () =>
                `<div cmptype="sysinfo"><dataset name="${name}">${options.badBindings && name === 'DS_ANALYSES' ? '' : bindings}</dataset></div><script>throw new Error('form scripts must stay inert')</script>` };
        }
        if (options.switchCase) vars.DISEASECASE = '32';
        const rows = params.DataSet === 'DS_ANALYSES' ? labRows
            : '<row><ANTHROP_NAME>Масса тела</ANTHROP_NAME><A_VALUE>75</A_VALUE><MEAS>кг</MEAS></row><row><ANTHROP_NAME>Рост</ANTHROP_NAME><A_VALUE>175</A_VALUE><MEAS>см</MEAS></row>';
        return { ok: true, text: async () => options.failConstitution && params.DataSet === 'DS_CONSITUTION_SPS'
            ? '<ERROR_REQUEST>ORA-01403</ERROR_REQUEST>' : `<DataSet name="${params.DataSet}">${rows}</DataSet>` };
    };
    w.eval(fs.readFileSync(path.join(__dirname, '../kidney-bars-adapter.js'), 'utf8'));
    return { w, vars, requests, read: w.FillBARSKidneyBars.read };
}

test('popup reads all departments and trends without opening forms over an existing laboratory order', async t => {
    const { w, vars, requests, read } = fixture(t);
    const before = w.document.body.innerHTML;
    const result = await read();
    assert.equal(result.creatinine, '61');
    assert.equal(result.hemoglobin, '129');
    assert.equal(result.glucose, '6.4');
    assert.equal(result.weight, '75');
    assert.equal(result.height, '175');
    assert.equal(result.labHistoryRowCount, 2);
    assert.deepEqual(Array.from(result.labHistory.hemoglobin, row => row.value), ['129', '145']);
    assert.deepEqual(Array.from(result.labHistory.creatinine, row => row.value), ['61', '88']);
    const labs = requests.find(({ params }) => params.DataSet === 'DS_ANALYSES');
    assert.equal(labs.params.DIS_g0, '31');
    assert.equal(labs.params.HH_DEP_ID_g1, '');
    assert.equal(labs.params._c, '100');
    assert.equal(labs.url.searchParams.get('FormCache'), 'form-cache');
    assert.equal(requests.find(({ params }) => params.DataSet === 'DS_CONSITUTION_SPS').params.agent_g0, '7');
    assert.equal(vars.HH_DEP_ID, '23');
    assert.equal(w.document.body.innerHTML, before);
});

test('an anthropometry error becomes a local warning while valid lab readings still load', async t => {
    const { read } = fixture(t, { failConstitution: true });
    const result = await read();
    assert.equal(result.hemoglobin, '129');
    assert.equal(result.weight, undefined);
    assert.ok(result.warnings.some(value => value.startsWith('DS_CONSITUTION_SPS:')));
});

test('the open duty doctor diary supplies vital signs and accepts a verified clinical note without saving', async t => {
    const { w, vars, read } = fixture(t);
    const original = w.document.querySelector('.hosp_history_new');
    const { card, openEditor, visible, saved } = buildFixture(w);
    card.form = original.form;
    original.remove();
    w.HTMLElement.prototype.getBoundingClientRect = function () {
        return { width: visible(this) ? 100 : 0, height: visible(this) ? 20 : 0 };
    };
    w.eval(fs.readFileSync(path.join(__dirname, '../diary-bars-adapter.js'), 'utf8'));
    const api = w.FillBARSKidneyBars;
    const historyKey = api.readHistoryContext().historyKey;
    const snippet = 'NEWS2: 5/20.\nЧДД 26/мин.';
    assert.equal((await api.appendClinicalNote(historyKey, snippet)).code, 'no_editor');

    const form = openEditor({ VISIT_DATE: '01.10.2020', VISIT_TIME: '10:00', TEMPERATURE: '38,5 °C',
        AD: '110/70 мм рт. ст.', THSS: '107 уд/мин', THD: '26 в мин.', S_DNEVNIK: 'Осмотрен хирургом.  ' });
    const service = form.querySelector('[name="Ctrl_SERVICE"] input');
    service.value = 'Осмотр хирурга';
    assert.equal((await api.appendClinicalNote(historyKey, snippet)).code, 'wrong_service');
    service.value = 'Дневник дежурного врача';
    form.querySelector('[template_field="RECOMEND_CONS"]').remove();
    const data = await read();
    assert.deepEqual(Object.fromEntries(Object.entries(data.clinicalVitals).map(([field, reading]) => [field, reading.value])),
        { temperature: 38.5, respiratory: 26, pulse: 107, systolic: 110, diastolic: 70 });
    assert.equal(data.clinicalVitals.pulse.date, '01.10.2020 10:00');
    const field = form.querySelector('[template_field="S_DNEVNIK"] textarea');
    const plan = form.querySelector('[template_field="STAC_PLAN"] textarea');
    const beforePlan = plan.value;
    assert.equal((await api.appendClinicalNote(data.clinicalContext.historyKey, snippet)).inserted, true);
    assert.equal(field.value, 'Осмотрен хирургом.  \n\n' + snippet);
    assert.equal((await api.appendClinicalNote(historyKey, snippet)).alreadyPresent, true);
    assert.equal(plan.value, beforePlan);
    assert.equal(saved.length, 0);

    const previous = field.value;
    field.maxLength = previous.length;
    assert.equal((await api.appendClinicalNote(historyKey, 'Вторая оценка')).code, 'note_limit');
    vars.DISEASECASE = '32';
    assert.equal((await api.appendClinicalNote(historyKey, 'Чужая оценка')).ok, false);
    vars.DISEASECASE = '31';
    form.querySelector('[name="Ctrl_DISEASECASES"] input').value = 'Другая история № 999';
    assert.equal((await api.appendClinicalNote(historyKey, 'Чужая оценка')).code, 'editor_patient');
    assert.equal(field.value, previous);
    assert.equal(saved.length, 0);
});

test('unconfirmed dataset bindings fail closed without falling back to opening a native form', async t => {
    const { read, requests } = fixture(t, { badBindings: true });
    const result = await read();
    assert.equal(result.hemoglobin, undefined);
    assert.ok(result.warnings.some(value => value.startsWith('DS_ANALYSES:')));
    assert.equal(requests.filter(({ params }) => params.DataSet === 'DS_ANALYSES').length, 0);
});

test('popup discards data when the active patient episode changes during the request', async t => {
    const { read } = fixture(t, { switchCase: true });
    await assert.rejects(read(), /Пациент изменился/);
});
