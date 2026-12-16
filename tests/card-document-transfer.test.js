'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const session = require('./document-session');

function setup(t) {
    const {window} = new JSDOM('', {url:'https://extension.invalid/', runScripts:'outside-only'});
    t.after(() => window.close());
    const data = session(window);
    return {window, data, api:window.FillBARSDocuments};
}

test('Временные данные бланка доступны только нужному типу документа и удаляются после чтения', async t => {
    const {window, data, api} = setup(t);
    const payload = { patient:{fullName:'Учебный пример'} };
    let url;
    window.chrome.tabs = { async create(options) { url = new URL(options.url); } };
    for (const prefix of ['barsPrintPayload:', 'barsBloodRequestPayload:', 'barsTransfusionPayload:', 'fillbars-medical-']) {
        await api.open(prefix, 'test.html?payload=', payload);
        const key = url.searchParams.get('payload');
        assert.equal(await api.take(key, 'other'), null);
        assert.equal(window.localStorage.length, 0);
        assert.equal(await api.take(key, prefix), payload);
        assert.equal(await api.take(key, prefix), null);
        assert.deepEqual(Object.keys(data), []);
    }
});

test('Ошибка создания вкладки и истечение 10 минут не оставляют доступного бланка', async t => {
    const {window, data, api} = setup(t);
    window.chrome.tabs = { async create() { throw Error('failed'); } };
    await assert.rejects(api.open('barsPrintPayload:', 'print.html?payload=', {}), /failed/);
    assert.deepEqual(Object.keys(data), []);
    data['barsPrintPayload:old'] = {created:Date.now()-600001,payload:{}};
    assert.equal(await api.take('barsPrintPayload:old','barsPrintPayload:'), null);
    window.localStorage.setItem('barsBloodRequestPayload:legacy','{}');
    window.localStorage.setItem('profiles','ok');
    data['fillbars-medical-expired'] = {created:Date.now()-600001};
    data['other'] = {created:0};
    await api.cleanup();
    assert.deepEqual(Object.keys(data), ['other']);
    assert.equal(window.localStorage.length, 1);
    assert.equal(window.localStorage.getItem('profiles'),'ok');
});

test('Утренняя дата назначения соответствует местному дню во Владивостоке', t => {
    const {api} = setup(t);
    const morning = new Date('2026-12-14T07:15:00+10:00');
    morning.getTimezoneOffset = () => -600;
    assert.equal(api.localDate(morning), '2026-12-14');
});
