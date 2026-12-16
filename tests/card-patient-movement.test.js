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
        if (!bundle.bootstrapDate || bundle.date < bundle.bootstrapDate) bundle.bootstrapDate = bundle.date;
        bundle.zone = updated.data.zone;
    }
}

test('границы суток и переходы часового пояса', () => {
    assert.deepEqual(core.shiftDates(zone, Date.parse('2026-12-12T21:59Z')),
        { today: '2026-12-13', current: '2026-12-13', finished: '2026-12-12' });
    assert.deepEqual(core.shiftDates(zone, Date.parse('2026-12-12T22:00Z')),
        { today: '2026-12-13', current: '2026-12-14', finished: '2026-12-13' });
    assert.equal(core.reportDateForLocal('2026-12-31T18:34'), '2027-01-01');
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

test('отмена без причины сохраняется, исключает событие из итогов и не меняет правила других исправлений', async t => {
    const bundle = { date, zone, post:1 };
    apply(bundle, { type:'opening-add', patient:patient(1) });
    apply(bundle, { type:'event', event:event(1, 'discharge', '10:00') });
    for (const reason of [undefined, '   ']) {
        const copy = structuredClone(bundle);
        apply(copy, { type:'void', index:0, reason });
        assert.equal(core.countTable(copy).totals.discharge, 0);
    }
    const source = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
    const {window} = new JSDOM(source('patient-movement.html'), {
        url:'https://extension.invalid/patient-movement.html?post=1&tab=7&date=' + date, runScripts:'outside-only'
    });
    t.after(() => window.close());
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    window.chrome = {runtime:{async sendMessage(message) {
        if (message.op === 'movement-ward') return {ok:true, result:{}};
        if (message.op === 'movement-write') apply(bundle, message.command);
        return {ok:true, result:structuredClone(bundle)};
    }}};
    for (const file of ['temperature-core.js','patient-movement-core.js','patient-movement-form.js','patient-movement.js']) {
        window.eval(source(file));
    }
    const find = selector => window.document.querySelector(selector);
    await new Promise(resolve => setImmediate(resolve));
    find('#events-list button').click();
    assert.equal(find('#reason').required, false);
    find('#reason-form').requestSubmit();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(find('#events-list').textContent, /Отменено. Причина не указана/);
    assert.equal(core.countTable(bundle).totals.closing, 1);
    assert.throws(() => apply(bundle, {type:'void', index:0}), /уже отменено/);
    find('#initial-list button').click();
    assert.equal(find('#reason').required, true);
});

test('после пропуска отчёта пост начинает с ручного состава и переносит новый остаток', () => {
    const gap = { date: '2026-12-03', post: 1, bootstrapDate: date, zone, canStart: true, previousExists: false };
    const confirm = { type: 'confirm', checked: true, signature, plannedOperations: 0 };
    assert.throws(() => core.update({ ...gap, previousExists: true }, { type: 'start' }, now), /отсутствует отчёт/);
    assert.throws(() => core.update({ ...gap, nextConfirmed: true }, { type: 'start' }, now), /следующие сутки/);
    assert.throws(() => core.update(gap, confirm, now), /предыдущие сутки/);
    apply(gap, { type: 'start' });
    assert.equal(gap.bootstrapDate, date);
    assert.equal(core.report(gap).initial, true);
    apply(gap, { type: 'opening-add', patient: patient(9) });
    gap.day = { ...gap.day, ...core.update(gap, confirm, Date.parse('2026-12-04T00:00Z')) };
    assert.deepEqual(gap.day.data.closing, [patient(9)]);
    assert.deepEqual(core.report({ ...gap, date: '2026-12-04', day: null, previous: gap.day }).opening, [patient(9)]);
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

test('днём журнал сохраняет события текущей смены, а утром открывает тот же отчёт для сдачи', async t => {
    const source = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
    const { window } = new JSDOM(source('patient-movement.html'), {
        url: 'https://extension.invalid/patient-movement.html?tab=7&post=1', runScripts: 'outside-only'
    });
    t.after(() => window.close());
    let time = Date.parse('2026-12-01T08:34Z');
    window.Date.now = () => time;
    const shiftDate = '2026-12-02';
    const active = { date: shiftDate, post: 1, zone, previousExists: true };
    const writes = [];
    window.chrome = { runtime: { async sendMessage(message) {
        if (message.op === 'movement-ward') return { ok: true, result: {} };
        const bundle = message.date === shiftDate ? active : { date: message.date, post: 1, zone, previousExists: true };
        if (message.op === 'movement-write') {
            writes.push(message);
            apply(bundle, message.command);
        }
        return { ok: true, result: structuredClone(bundle) };
    } } };
    for (const file of ['temperature-core.js', 'patient-movement-core.js', 'patient-movement-form.js', 'patient-movement.js']) {
        window.eval(source(file));
    }
    const $ = id => window.document.getElementById(id);
    const tick = () => new Promise(resolve => setImmediate(resolve));
    await tick();
    assert.equal($('date').value, shiftDate);
    assert.match($('report-source').textContent, /Движения можно вносить сейчас/);
    $('kind').value = 'discharge';
    $('kind').dispatchEvent(new window.Event('change'));
    $('time').value = '2026-12-01T18:34';
    $('patient-id').value = patient(1).id;
    $('name').value = patient(1).name;
    $('entry-form').requestSubmit();
    await tick();
    assert.equal(writes[0].date, shiftDate);
    assert.match($('events-title').textContent, /1$/);
    assert.equal($('google-form').hidden, true);

    $('name').value = 'Пробный ввод';
    $('name').dispatchEvent(new window.Event('input', { bubbles:true }));
    time = Date.parse('2026-12-01T22:05Z');
    active.previous = { revision: 'previous', data: { zone, closing: [patient(1)] } };
    $('current-shift').click();
    await tick();
    assert.equal($('date').value, '2026-12-03');
    assert.equal($('name').value, '');
    const close = new window.Event('beforeunload', { cancelable:true });
    window.dispatchEvent(close);
    assert.ok(close.defaultPrevented);
    $('finished-shift').click();
    await tick();
    assert.equal($('date').value, shiftDate);
    assert.match($('events-title').textContent, /1$/);
    assert.equal($('confirm-report').disabled, false);
    assert.equal($('name').value, 'Пробный ввод');
    assert.equal(writes.length, 1);
    window.confirm = () => true;
    $('clear-entry').click();
    assert.equal($('name').value, '');
    $('operations-count').value = '0';
    $('signature').value = signature;
    $('checked').checked = true;
    $('confirm-form').requestSubmit();
    await tick();
    assert.equal(writes[1].date, shiftDate);
    assert.equal(writes[1].command.type, 'confirm');
    assert.equal($('google-form').hidden, false);
});

test('сверка подставляет сохранённые профили и пересчитывает движения после записи медсестрой', async t => {
    const source = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
    const { window } = new JSDOM(source('patient-movement.html'), {
        url: 'https://extension.invalid/patient-movement.html?tab=7&post=1&date=' + date,
        runScripts: 'outside-only'
    });
    t.after(() => window.close());
    window.Date.now = () => now;
    const staying = patient(1);
    const leaving = patient(2);
    const arriving = patient(3, 1, 'urology');
    const bundle = { date, post: 1, zone, previousExists: true,
        previous: { revision: 'previous', data: { zone, closing: [staying, leaving] } } };
    const snapshots = { previous: [staying, leaving], current: [staying, arriving], live: true };
    const writes = [];
    window.chrome = { runtime: { async sendMessage(message) {
        if (message.op === 'movement-ward') return { ok: true, result: snapshots };
        if (message.op === 'roster') return { ok: true, result: { patients: [staying, arriving, arriving] } };
        if (message.op === 'movement-write') {
            writes.push(message.command);
            apply(bundle, message.command);
        }
        return { ok: true, result: structuredClone(bundle) };
    } } };
    for (const file of ['temperature-core.js', 'patient-movement-core.js', 'patient-movement-form.js', 'patient-movement.js']) {
        window.eval(source(file));
    }
    const $ = id => window.document.getElementById(id);
    const tick = () => new Promise(resolve => setImmediate(resolve));
    await tick();
    $('load-roster').click();
    await tick();
    assert.equal(writes.length, 0);
    assert.match($('ward-comparison-status').textContent, /прибытие: 1, выбытие: 1/);
    assert.equal($('roster-patients').children.length, 3);
    const candidate = label => [...$('roster-patients').children].find(item => item.textContent.includes(label))?.querySelector('button');
    candidate('Проверить прибытие').click();
    assert.equal($('patient-id').value, arriving.id);
    assert.equal($('name').value, arriving.name);
    assert.equal($('profile').value, 'urology');
    assert.equal($('kind').value, '');
    assert.equal($('time').value, '');
    $('kind').value = 'postIn';
    $('kind').dispatchEvent(new window.Event('change'));
    $('other-post').value = '2';
    $('time').value = date + 'T18:34';
    $('entry-form').requestSubmit();
    assert.match($('entry-feedback').textContent, /откройте отчёт за 02\.12\.2026/);
    assert.equal($('entry-feedback').hasAttribute('data-error'), true);
    assert.equal(writes.length, 0);
    assert.equal($('patient-id').value, arriving.id);
    assert.equal($('time').max, date + 'T07:59');
    $('time').value = '2026-11-30T09:00';
    $('entry-form').requestSubmit();
    await tick();
    assert.equal(writes[0].event.type, 'postIn');
    assert.equal(writes[0].event.profile, 'urology');
    assert.match($('entry-feedback').textContent, /Запись добавлена/);
    assert.equal(candidate('Проверить прибытие'), undefined);
    candidate('Проверить выбытие').click();
    assert.equal($('patient-id').value, leaving.id);
    assert.equal($('other-post').value, '');
    assert.equal($('kind').value, '');
    $('kind').value = 'discharge';
    $('kind').dispatchEvent(new window.Event('change'));
    $('time').value = '2026-11-30T11:00';
    $('entry-form').requestSubmit();
    await tick();
    assert.equal(writes[1].event.type, 'discharge');
    assert.match($('ward-comparison-status').textContent, /прибытие: 0, выбытие: 0/);
    assert.equal(candidate('Проверить выбытие'), undefined);
    assert.equal($('roster-patients').children.length, 2);
    const totals = [...$('summary').querySelectorAll('.movement-total button')].map(button => Number(button.textContent));
    assert.deepEqual(totals, [2, 0, 0, 0, 1, 0, 1, 0, 2]);
});

test('первый отчёт предлагает начальный состав из предыдущей ведомости и без основания не предполагает поступления', () => {
    const opening = patient(1);
    const arrival = patient(2);
    const view = core.report({ date, post: 1, zone });
    const snapshots = { previous: [opening], current: [opening, arrival] };
    assert.deepEqual(core.wardComparison(view, snapshots, false),
        { initial: [opening], arrivals: [arrival], departures: [], comparable: true });
    assert.deepEqual(core.wardComparison(view, { previous: null, current: [opening, arrival] }, false),
        { initial: [], arrivals: [], departures: [], comparable: false });
});

test('пациент ДН автоматически учитывается в журнале и в поле дневного стационара Google Формы', async () => {
    const source = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
    const { window } = new JSDOM(source('patient-movement.html'), {
        url: 'https://extension.invalid/patient-movement.html?tab=7&post=1&date=' + date,
        runScripts: 'outside-only'
    });
    window.Date.now = () => now;
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    const bundle = { date, post: 1, bootstrapDate: '2026-11-28', zone, canStart: true, previousExists: false };
    const requests = [];
    window.chrome = { runtime: { async sendMessage(message) {
        requests.push(message);
        if (message.op === 'movement-write') apply(bundle, message.command);
        if (message.op === 'movement-ward') return { ok: true, result: { current: [patient(5, 1, 'urology')] } };
        if (message.op === 'roster') return { ok: true, result: { patients: [
            { ...patient(4), dayCare: true, unassigned: true }, { id: '5', name: patient(5).name }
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
        assert.equal($('start-report').hidden, false);
        $('start-report').click();
        await tick();
        assert.equal(requests.at(-1).command.type, 'start');
        assert.equal($('start-report').hidden, true);
        assert.equal($('kind').value, 'opening-add');
        assert.equal(window.document.querySelectorAll('#confirm-form input[maxlength="100"]').length, 1);
        assert.equal(requests.some(message => message.op === 'roster'), false);
        $('roster-details').open = true;
        await new Promise(resolve => $('roster-details').addEventListener('toggle', resolve, { once: true }));
        await tick();
        assert.equal(requests.filter(message => message.op === 'roster').length, 1);
        assert.match($('roster-status').textContent, /Госпитализаций: 2/);
        const rosterButtons = [...$('roster-patients').querySelectorAll('button')];
        assert.equal(rosterButtons.length, 2);
        assert.equal(rosterButtons[0].textContent, 'Редактировать');
        const writesBefore = requests.filter(message => message.op === 'movement-write').length;
        rosterButtons[1].click();
        assert.equal($('patient-id').value, '5');
        assert.equal($('profile').value, 'urology');
        rosterButtons[0].click();
        assert.equal($('patient-id').value, '4');
        assert.equal($('name').value, patient(4).name);
        assert.equal($('profile').value, 'dayCare');
        assert.equal($('profile').disabled, true);
        assert.equal(window.document.activeElement, $('name'));
        assert.equal($('kind').value, 'opening-add');
        assert.equal(requests.filter(message => message.op === 'movement-write').length, writesBefore);
        $('name').value = 'Исправлено медсестрой';
        assert.match($('roster-patients').children[0].textContent, /Пост не назначен/);
        $('entry-form').requestSubmit();
        await tick();
        assert.equal(requests.at(-1).command.type, 'opening-add');
        assert.equal(requests.at(-1).command.patient.profile, 'dayCare');
        assert.equal($('profile').disabled, false);
        const openingCount = $('summary').querySelector('.movement-total button');
        assert.equal(openingCount.textContent, '1');
        openingCount.click();
        assert.equal($('list-dialog').open, true);
        assert.match($('list-items').textContent, /Исправлено медсестрой.*Дневной стационар.*08:00/);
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
        assert.equal($('roster-patients').querySelector('button').disabled, true);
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

test('цифры из ведомости сохраняются с ручной правкой и переходят в Google Форму и следующую смену', async t => {
    const source = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8');
    const {window} = new JSDOM(source('patient-movement.html'), {
        url: 'https://extension.invalid/patient-movement.html?tab=7&post=1&date=' + date, runScripts: 'outside-only'
    });
    t.after(() => window.close());
    window.Date.now = () => now;
    const bundle = { date, zone, post:1 };
    const sheet = [patient(1), patient(2, 1, 'urology'), patient(3, 1, 'dayCare')];
    const snapshots = { sheet, previous:[patient(1)], current:[patient(8)], live:true };
    const writes = [];
    window.chrome = {runtime:{async sendMessage(message) {
        if (message.op === 'movement-ward') return {ok:true, result:structuredClone(snapshots)};
        if (message.op === 'movement-write') {
            writes.push(message.command);
            apply(bundle, message.command);
        }
        return {ok:true, result:structuredClone(bundle)};
    }}};
    for (const file of ['temperature-core.js','patient-movement-core.js','patient-movement-form.js','patient-movement.js']) {
        window.eval(source(file));
    }
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const $ = id => window.document.getElementById(id);
    const field = key => $('summary').querySelector('[data-cell="' + key + '"]');
    const total = key => Number($('summary').querySelector('[data-total="' + key + '"]').textContent);
    function edit(key, value) {
        field(key).value = String(value);
        field(key).dispatchEvent(new window.Event('input', {bubbles:true}));
    }
    await tick();
    assert.equal(total('opening'), 1);
    assert.equal(total('closing'), 3);
    assert.equal(field('dayCare.closing').value, '1');
    assert.equal(field('urology.closing').value, '1');
    assert.equal(total('admit'), 0);
    assert.equal(writes.length, 0);
    for (const invalid of [-1, 1.5, '']) {
        edit('urology.closing', invalid);
        assert.equal($('save-counts').disabled, true);
    }
    edit('urology.closing', 0);
    edit('dayCare.admit', 1);
    assert.equal(total('closing'), 2);
    assert.equal($('counts-check').textContent, '');
    $('save-counts').click();
    await tick();
    assert.equal(writes[0].type, 'numbers');
    assert.equal(bundle.day.data.corrections['urology.closing'], 0);
    assert.equal(bundle.day.data.events.length, 0);
    sheet.push(patient(4));
    $('open-day').requestSubmit();
    await tick();
    assert.equal(field('urology.closing').value, '0');
    assert.equal(field('surgeryAdult.closing').value, '2');
    assert.equal(total('closing'), 3);
    edit('surgeryAdult.admit', 1);
    $('operations-count').value = '0';
    $('signature').value = signature;
    $('checked').checked = true;
    $('confirm-form').requestSubmit();
    await tick();
    assert.equal(bundle.day.confirmed, true);
    assert.equal(field('urology.closing'), null);
    assert.equal(total('closing'), 3);
    const args = new URL(google.link(bundle)).searchParams;
    assert.equal(args.get('entry.2062772892'), '3');
    assert.equal(args.get('entry.676252912'), '0');
    assert.equal(args.get('entry.596344940'), '2');
    assert.equal(args.get('entry.2067993382'), '1');
    assert.equal(args.get('entry.1225608451'), '1');
    assert.equal(core.countTable(bundle, {sheet:[]}).totals.closing, 3);
    const tomorrow = {date:'2026-12-02', post:1, zone, previous:bundle.day};
    assert.equal(core.countTable(tomorrow, {previousCounts:bundle.day.data.counts}).totals.opening, 3);
    apply(bundle, {type:'reopen', reason:'Сверка с листом'});
    assert.equal(bundle.day.data.counts, undefined);
    assert.equal(core.countTable(bundle, snapshots).counts['urology.closing'], 0);
    apply(bundle, {type:'numbers', corrections:{}});
    assert.equal(core.countTable(bundle, snapshots).totals.closing, 4);
});

test('без профиля, неверный ввод и защита подписанного отчёта', () => {
    const bundle = {date, post:1, zone};
    const view = core.countTable(bundle, {sheet:[{id:'100', profile:''}]});
    assert.equal(view.counts['unknown.closing'], 1);
    assert.equal(view.totals.closing, 1);
    const confirm = {type:'confirm', checked:true, plannedOperations:0, signature};
    assert.throws(() => apply(bundle, {...confirm, counts:view.counts}), /без профиля/);
    for (const corrections of [{'urology.admit':-1},{'urology.admit':2.2},{'wrong.admit':0},{'urology.closing':'3'}]) {
        assert.throws(() => apply(bundle, {type:'numbers', corrections}), /целые/);
    }
    apply(bundle, confirm);
    assert.throws(() => apply(bundle, {type:'numbers', corrections:{}}), /для исправления/);
});
