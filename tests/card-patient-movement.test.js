'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const core = require('../patient-movement-core');
const google = require('../patient-movement-form');
const date = '2026-12-01';
const zone = 'Asia/Vladivostok';
const now = Date.parse('2026-12-02T00:00Z');
const patient = (id, post = 1, profile = 'surgeryAdult') => ({ id: String(id), name: 'Тестовый пациент ' + id, post, profile });
const event = (id, type, time, options = {}) => ({ ...patient(id), type, time: '2026-11-30T' + time, ...options });
const signature = 'Тестова';

function apply(bundle, command) {
    const updated = core.update(bundle, command, now);
    bundle.day = { ...updated, date: bundle.date, revision: String(Number(bundle.day?.revision || 0) + 1) };
    if (updated.bootstrap) {
        bundle.bootstrapDate = bundle.date;
        bundle.zone = updated.data.zone;
    }
}

test('границы суток и переходы часового пояса', () => {
    assert.equal(core.eventTime(date, 'Etc/GMT-11', '2026-11-30T08:00'), '2026-11-29T21:00:00.000Z');
    assert.equal(core.eventTime(date, zone, '2026-11-30T08:00'), '2026-11-29T22:00:00.000Z');
    assert.equal(core.eventTime(date, 'Etc/GMT-10', '2026-12-01T07:59'), '2026-11-30T21:59:00.000Z');
    assert.throws(() => core.eventTime(date, zone, '2026-12-01T08:00'), /вне отчётных суток/);
    assert.throws(() => core.eventTime(date, zone, '2026-11-30T07:59'), /вне отчётных суток/);
    assert.throws(() => core.eventTime('2026-03-08', 'America/New_York', '2026-03-08T02:30'), /отсутствует или повторяется/);
    assert.throws(() => core.eventTime('2026-11-01', 'America/New_York', '2026-11-01T01:30'), /отсутствует или повторяется/);
    assert.throws(() => core.period('2026-02-31', zone), /действительные дату/);
});

test('перевод меняет остатки постов, отдельно от переводов между отделениями', () => {
    const opening = [patient(1), patient(2, 2, 'entChild'), patient(5)];
    const records = [
        event(3, 'discharge', '11:00'),
        event(3, 'admit', '08:00'),
        event(1, 'postOut', '09:00', { otherPost: 2 }),
        event(1, 'postIn', '09:00', { post: 2, otherPost: 1 }),
        event(2, 'transferOut', '11:00', { post: 2 }),
        event(4, 'transferIn', '12:00', { post: 3, profile: 'dayCare' }),
        event(5, 'death', '14:00')
    ].map(row => core.record(date, zone, row));
    const results = [1, 2, 3].map(post => core.calculate(
        opening.filter(row => row.post === post), records.filter(row => row.post === post)));
    assert.deepEqual(results.flatMap(result => result.errors), []);
    assert.deepEqual(results.flatMap(result => result.entries.closing.map(row => row.id)), ['1', '4']);
    assert.equal(core.summary(results[0], 'surgeryAdult').postOut.length, 1);
    assert.equal(core.summary(results[0], 'surgeryAdult').transferOut.length, 0);
    assert.equal(core.summary(results[1], 'surgeryAdult').postIn.length, 1);
    assert.equal(core.summary(results[1], 'surgeryAdult').transferIn.length, 0);
    assert.equal(core.summary(results[1], 'entChild').transferOut.length, 1);
    for (const result of results) {
        for (const profile of ['', ...Object.keys(core.profiles)]) {
            const counts = Object.fromEntries(Object.entries(core.summary(result, profile)).map(([key, rows]) => [key, rows.length]));
            assert.equal(counts.opening + counts.admit + counts.transferIn + counts.postIn -
                counts.transferOut - counts.postOut - counts.discharge - counts.death, counts.closing);
        }
    }
});

test('подтверждение, история отмены, наследование остатка и блокировка пропуска суток', () => {
    const first = { date, post: 1 };
    apply(first, { type: 'zone', zone });
    apply(first, { type: 'opening-add', patient: patient(1) });
    assert.throws(() => apply(first, { type: 'opening-add', patient: patient(1) }), /уже есть/);
    apply(first, { type: 'event', event: event(9, 'discharge', '10:00') });
    const confirm = { type: 'confirm', checked: true, signature, plannedOperations: 0 };
    assert.equal(core.report(first).result.errors[0].id, '9');
    assert.throws(() => apply(first, confirm), /расхождения/);
    apply(first, { type: 'void', index: 0, reason: 'Учебная ошибка' });
    assert.equal(first.day.data.events[0].voidReason, 'Учебная ошибка');
    assert.throws(() => core.update(first, confirm, Date.parse('2026-11-30T20:59Z')), /ещё не закончились/);
    assert.throws(() => apply(first, { ...confirm, checked: false }), /сверку/);
    assert.throws(() => apply(first, { ...confirm, plannedOperations: 1.5 }), /целое число/);
    apply(first, confirm);
    assert.deepEqual(first.day.data.closing, [patient(1)]);
    assert.equal(first.day.data.plannedOperations, 0);
    const next = { date: '2026-12-02', post: 1, previous: first.day, bootstrapDate: date, zone };
    assert.deepEqual(core.report(next).opening, [patient(1)]);
    assert.throws(() => apply(next, { type: 'opening-add', patient: patient(2) }), /предыдущие сутки/);
    assert.throws(() => apply({ date: '2026-12-03', post: 1, bootstrapDate: date, zone }, confirm), /предыдущие сутки/);
    const reopen = { type: 'reopen', reason: 'Повторная сверка' };
    assert.throws(() => apply({ ...first, nextConfirmed: true }, reopen), /с последних/);
    apply(first, reopen);
    assert.equal(first.day.confirmed, false);
    assert.equal(first.day.bootstrap, true);
    assert.equal(first.day.data.reason, reopen.reason);
    assert.equal(first.day.data.closing, undefined);
});

test('каждый пост подтверждает свою смену независимо с одной подписью', () => {
    const first = { date, post: 1, zone };
    const second = { date, post: 2, zone };
    apply(first, { type: 'opening-add', patient: patient(1) });
    apply(first, { type: 'event', event: event(1, 'postOut', '09:00', { otherPost: 2 }) });
    apply(first, { type: 'confirm', checked: true, signature, plannedOperations: 0 });
    assert.equal(first.day.confirmed, true);
    assert.deepEqual(first.day.data.closing, []);
    assert.equal(second.day, undefined);
    apply(second, { type: 'event', event: event(1, 'postIn', '09:00', { otherPost: 1 }) });
    apply(second, { type: 'confirm', checked: true, signature: 'Проверочная', plannedOperations: 3 });
    assert.deepEqual(second.day.data.closing, [patient(1, 2)]);
    assert.equal(second.day.data.signature, 'Проверочная');
});

test('Google Форма получает остатки и внешнее движение без списка пациентов и межпостовых переводов', () => {
    const bundle = { date, post: 1, zone };
    const add = row => apply(bundle, { type: 'event', event: row });
    apply(bundle, { type: 'opening-add', patient: patient(1) });
    add(event(1, 'postOut', '09:00', { otherPost: 2 }));
    add(event(2, 'postIn', '10:00', { otherPost: 2 }));
    add(event(3, 'transferIn', '11:00'));
    add(event(4, 'admit', '12:00'));
    add(event(4, 'discharge', '13:00'));
    add(event(3, 'transferOut', '14:00'));
    assert.throws(() => google.link(bundle), /подтвердите отчёт/);
    apply(bundle, { type: 'confirm', checked: true, signature, plannedOperations: 2 });
    assert.throws(() => google.link({ ...bundle, post: 0 }), /Откройте отчёт поста/);
    for (const [post, floor] of [[1, '5 этаж'], [2, '4 этаж'], [3, '3 этаж']]) {
        assert.equal(new URL(google.link({ ...bundle, post })).searchParams.get('entry.599446628'), floor);
    }
    const url = new URL(google.link(bundle));
    const args = url.searchParams;
    assert.equal(url.origin, 'https://docs.google.com');
    assert.equal(args.get('entry.599446628'), '5 этаж');
    assert.equal(args.get('entry.1172739080'), date);
    assert.equal(args.get('entry.196599506'), signature);
    assert.equal(args.get('entry.2062772892'), '1');
    assert.equal(args.get('entry.596344940'), '1');
    assert.equal(args.get('entry.2067993382'), '1');
    assert.equal(args.get('entry.1293226367'), '1');
    assert.equal(args.get('entry.577474561'), '1');
    assert.equal(args.get('entry.1045204079'), '1');
    assert.equal(args.get('entry.1286960867'), '0');
    assert.equal(args.get('entry.2069753495'), '0');
    assert.equal(args.get('entry.729950831'), '2');
    assert.equal(args.has('entry.638584647'), false);
    assert.equal([...args.keys()].length, 33);
    assert.doesNotMatch([...args.values()].join(' '), /пациент/i);
    delete bundle.day.data.plannedOperations;
    assert.throws(() => google.link(bundle), /целое число/);
    assert.equal(new URL(google.link(bundle, 0)).searchParams.get('entry.729950831'), '0');
});

test('пациент ДН автоматически учитывается в журнале и в поле дневного стационара Google Формы', async () => {
    const source = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
    const { window } = new JSDOM(source('patient-movement.html'), {
        url: 'https://extension.invalid/patient-movement.html?tab=7&post=1&date=' + date,
        runScripts: 'outside-only'
    });
    window.Date.now = () => now;
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    const bundle = { date, post: 1 };
    apply(bundle, { type: 'zone', zone });
    const requests = [];
    window.chrome = { runtime: { async sendMessage(message) {
        requests.push(message);
        if (message.op === 'movement-write') apply(bundle, message.command);
        if (message.op === 'roster') return { ok: true, result: { patients: [
            { ...patient(4), dayCare: true, unassigned: true }, patient(5)
        ] } };
        return { ok: true, result: structuredClone(bundle) };
    } } };
    try {
        for (const file of ['temperature-core.js', 'patient-movement-core.js', 'patient-movement-form.js', 'patient-movement.js']) {
            window.eval(source(file));
        }
        const $ = id => window.document.getElementById(id);
        const tick = () => new Promise(resolve => setImmediate(resolve));
        await tick();
        assert.equal($('report').hidden, false);
        assert.match($('report-title').textContent, /Пост 1/);
        assert.equal(window.document.querySelectorAll('#confirm-form input[maxlength="100"]').length, 1);
        $('load-roster').click();
        await tick();
        $('patient-id').value = '4';
        $('patient-id').dispatchEvent(new window.Event('input'));
        assert.equal($('name').value, patient(4).name);
        assert.equal($('profile').value, 'dayCare');
        assert.equal($('profile').disabled, true);
        assert.doesNotMatch($('roster-differences').textContent, /Тестовый пациент 4/);
        $('entry-form').requestSubmit();
        await tick();
        assert.equal(requests.at(-1).command.type, 'opening-add');
        assert.equal(requests.at(-1).command.patient.profile, 'dayCare');
        assert.equal($('profile').disabled, false);
        const openingCount = $('summary').querySelector('.movement-total button');
        assert.equal(openingCount.textContent, '1');
        openingCount.click();
        assert.equal($('list-dialog').open, true);
        assert.match($('list-items').textContent, /Тестовый пациент 4.*Дневной стационар.*08:00/);
        assert.equal($('google-form').hidden, true);
        $('signature').value = signature;
        $('checked').checked = true;
        $('confirm-form').requestSubmit();
        await tick();
        assert.equal($('google-form').hidden, true);
        $('operations-count').value = '5';
        $('confirm-form').requestSubmit();
        await tick();
        assert.equal($('google-form').hidden, false);
        assert.equal(bundle.day.data.plannedOperations, 5);
        assert.equal($('operations-count').readOnly, true);
        let opened;
        window.open = url => { opened = new URL(url); };
        assert.equal($('form-floor'), null);
        $('google-form').requestSubmit();
        assert.equal(opened.searchParams.get('entry.599446628'), '5 этаж');
        assert.equal(opened.searchParams.get('entry.2069753495'), '1');
        assert.equal(opened.searchParams.get('entry.729950831'), '5');
        assert.match(source('patient-movement.css'), /@media print\s*\{\s*#plan-operations\s*\{\s*display:\s*none\s*!important/);
    } finally {
        window.close();
    }
});
