(() => {
    'use strict';
    const profiles = Object.freeze({
        entAdult: 'ЛОР · взрослые', entChild: 'ЛОР · дети',
        surgeryAdult: 'Хирургия · взрослые', surgeryChild: 'Хирургия · дети',
        urology: 'Урология', traumaAdult: 'Травматология · взрослые',
        traumaChild: 'Травматология · дети', dayCare: 'Дневной стационар'
    });
    const types = Object.freeze({
        admit: 'Поступление', transferIn: 'Перевод из другого отделения',
        transferOut: 'Перевод в другое отделение', discharge: 'Выписка',
        death: 'Смерть', postIn: 'Принят с другого поста', postOut: 'Передан на другой пост'
    });
    const columns = Object.freeze({
        opening: 'На начало суток', admit: 'Поступило', transferIn: 'Из других отделений',
        transferOut: 'В другие отделения', discharge: 'Выписано', death: 'Умерло',
        postIn: 'С других постов', postOut: 'На другие посты', closing: 'На конец суток'
    });
    const validPost = post => [1, 2, 3].includes(post);
    const validId = id => typeof id === 'string' && /^[0-9]{1,20}$/.test(id);
    const has = (options, key) => Object.hasOwn(options, key);
    const incoming = type => ['admit', 'transferIn', 'postIn'].includes(type);
    const betweenPosts = type => type === 'postIn' || type === 'postOut';
    const validOperationCount = value => Number.isSafeInteger(value) && value >= 0;
    const clock = 'T08:00';

    function formatter(zone) {
        if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(zone)) {
            throw new Error('Укажите часовой пояс отделения в формате IANA.');
        }
        try {
            return new Intl.DateTimeFormat('sv-SE', {
                timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
            });
        } catch {
            throw new Error('Неизвестный часовой пояс отделения.');
        }
    }

    function localMinute(format, timestamp) {
        return format.format(timestamp).replace(' ', 'T');
    }

    function offsetDate(date, days) {
        return new Date(Date.parse(date + 'T00:00Z') + days * 86400000).toISOString().slice(0, 10);
    }

    function reportDateForLocal(value) {
        const date = value.slice(0, 10);
        return value.slice(10) >= clock ? offsetDate(date, 1) : date;
    }

    function shiftDates(zone, now = Date.now()) {
        const local = localMinute(formatter(zone), now);
        const current = reportDateForLocal(local);
        return { today: local.slice(0, 10), current, finished: offsetDate(current, -1) };
    }

    function wallTime(format, value) {
        const time = Date.parse(value + 'Z');
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(time) ||
            new Date(time).toISOString().slice(0, 16) !== value) throw new Error('Укажите действительные дату и время.');
        const halfDay = 43200000;
        const offsets = new Set([-halfDay * 2, -halfDay, 0, halfDay, halfDay * 2].map(delta => {
            const sample = time + delta;
            return Date.parse(localMinute(format, sample) + 'Z') - sample;
        }));
        const candidates = [...offsets].map(offset => time - offset)
            .filter(candidate => localMinute(format, candidate) === value);
        if (candidates.length !== 1) throw new Error('Местное время отсутствует или повторяется из-за смены часового пояса.');
        return candidates[0];
    }

    function period(date, zone) {
        const format = formatter(zone);
        const end = wallTime(format, date + clock);
        const start = wallTime(format, offsetDate(date, -1) + clock);
        return { start, end };
    }

    function eventTime(date, zone, value) {
        const { start, end } = period(date, zone);
        const at = wallTime(formatter(zone), value);
        if (at < start || at >= end) throw new Error('Время события вне отчётных суток. Граница 08:00 относится к новым суткам.');
        return new Date(at).toISOString();
    }

    function displayTime(zone, at) {
        return localMinute(formatter(zone), Date.parse(at)).replace('T', ' ');
    }

    function patient(raw) {
        if (!validId(raw?.id)) throw new Error('Укажите номер госпитализации БАРСа (HH_ID).');
        const name = typeof raw.name === 'string' ? raw.name.trim() : '';
        if (!name || name.length > 200) throw new Error('Укажите ФИО пациента (до 200 символов).');
        return { id: raw.id, name };
    }

    function placement(raw) {
        const result = patient(raw);
        if (!has(profiles, raw.profile) || !validPost(raw.post)) throw new Error('Выберите профиль и пост.');
        return { ...result, profile: raw.profile, post: raw.post };
    }

    function record(date, zone, raw) {
        const result = patient(raw);
        if (!has(types, raw.type)) throw new Error('Выберите событие.');
        const at = eventTime(date, zone, raw.time);
        if (!validPost(raw.post)) throw new Error('Выберите исходный пост.');
        const event = { ...(incoming(raw.type) ? placement(raw) : result), type: raw.type, at, post: raw.post };
        if (betweenPosts(raw.type)) {
            if (!validPost(raw.otherPost) || raw.post === raw.otherPost) throw new Error('Выберите другой пост для перевода.');
            event.otherPost = raw.otherPost;
        }
        return event;
    }

    function calculate(opening, events) {
        const present = new Map();
        const errors = [];
        const entries = Object.fromEntries(Object.keys(columns).map(key => [key, []]));
        const flag = (row, reason) => errors.push({ id: row.id, name: row.name, at: row.at, reason });
        for (const row of opening) {
            if (present.has(row.id)) {
                flag(row, 'Госпитализация дважды указана в начальном составе.');
                continue;
            }
            present.set(row.id, row);
            entries.opening.push(row);
        }
        const active = events.filter(row => !row.voidReason).sort((a, b) => a.at.localeCompare(b.at));
        for (const event of active) {
            const { id, type, at, post } = event;
            if (event.migrationIssue) { flag(event, event.migrationIssue); continue; }
            const current = present.get(id);
            if (incoming(type)) {
                if (current) { flag(event, 'Пациент уже числится на посту ' + current.post + '.'); continue; }
                const row = { ...placement(event), at };
                present.set(id, row);
                entries[type].push(row);
                continue;
            }
            if (!current) { flag(event, 'Пациента нет в начальном составе или среди поступивших к этому времени.'); continue; }
            if (current.post !== post) {
                flag(event, 'Указан пост ' + post + ', по журналу пациент на посту ' + current.post + '.');
                continue;
            }
            present.delete(id);
            entries[type].push({ ...current, at });
        }
        entries.closing.push(...present.values());
        return { entries, errors };
    }

    function summary(result, profile = '') {
        return Object.fromEntries(Object.entries(result.entries).map(([key, rows]) => [key,
            profile ? rows.filter(row => profile === row.profile) : rows
        ]));
    }

    // Numeric corrections never create patient identities or fictitious movement events.
    const countProfiles = { ...profiles, unknown: 'Без профиля' };
    const cells = Object.keys(countProfiles).flatMap(profile => Object.keys(columns).map(key => profile + '.' + key));

    function validateCounts(values, complete = false) {
        if (!values || typeof values !== 'object' || Array.isArray(values) ||
            (complete && Object.keys(values).length !== cells.length) ||
            Object.entries(values).some(([key, n]) => !cells.includes(key) || !validOperationCount(n))) {
            throw new Error('В таблице допустимы только целые неотрицательные числа.');
        }
        return { ...values };
    }

    function countTable(bundle, snapshots = {}, edits = bundle.day?.data.corrections || {}) {
        const { result } = report(bundle);
        const fixed = bundle.day?.confirmed;
        const entries = { ...result.entries };
        const sheet = snapshots.sheet ?? (snapshots.live === false ? snapshots.current : null);
        const previous = !fixed && !bundle.previous && !entries.opening.length && snapshots.previous;
        if (previous) entries.opening = previous;
        if (!fixed && sheet) entries.closing = sheet;
        const automatic = Object.fromEntries(cells.map(cell => [cell, 0]));
        for (const [key, rows] of Object.entries(entries)) {
            for (const row of rows) {
                const profile = has(profiles, row.profile) ? row.profile : 'unknown';
                automatic[profile + '.' + key]++;
            }
        }
        if (!fixed && snapshots.previousCounts && bundle.previous) {
            const prior = validateCounts(snapshots.previousCounts, true);
            for (const profile of Object.keys(countProfiles)) {
                automatic[profile + '.opening'] = prior[profile + '.closing'];
            }
        }
        const counts = fixed && bundle.day.data.counts ? validateCounts(bundle.day.data.counts, true)
            : { ...automatic, ...edits };
        const totals = {};
        for (const key of Object.keys(columns)) {
            totals[key] = Object.keys(countProfiles).reduce((sum, p) => sum + counts[p + '.' + key], 0);
        }
        return { automatic, counts, totals, entries, fromSheet: Boolean(!fixed && sheet), fromPrevious: Boolean(previous) };
    }

    function report(bundle) {
        const { day, previous, bootstrapDate } = bundle;
        const data = day?.data || { opening: [], events: [] };
        const initial = !previous && (day?.bootstrap || (!bundle.previousExists && (!bootstrapDate || bootstrapDate === bundle.date)));
        const canStart = !initial && bundle.canStart === true && !previous && !bundle.previousExists && !day?.confirmed && !bundle.nextConfirmed;
        const zone = previous?.data.zone || bundle.zone || data.zone || '';
        const opening = previous?.data.closing || (initial ? data.opening : []);
        return { data, initial, canStart, zone, opening, result: calculate(opening, data.events) };
    }

    function wardComparison(view, snapshots, hasPreviousReport) {
        const previous = new Map((snapshots.previous || []).map(row => [row.id, row]));
        const opening = new Set(view.opening.map(row => row.id));
        const initial = view.initial
            ? [...previous.values()].filter(row => !opening.has(row.id)) : [];
        if (!snapshots.current || (!snapshots.previous && !hasPreviousReport && !opening.size)) {
            return { initial, arrivals: [], departures: [], comparable: false };
        }
        const expected = new Map(view.result.entries.closing.map(row => [row.id, row]));
        const current = new Map(snapshots.current.map(row => [row.id, row]));
        const pendingOpening = new Set(initial.map(row => row.id));
        const arrivals = [...current.values()].filter(row => !expected.has(row.id) && !pendingOpening.has(row.id));
        const departures = [...expected.values()].filter(row => !current.has(row.id));
        return { initial, arrivals, departures, comparable: true };
    }

    function update(bundle, command, now = Date.now()) {
        if (!validPost(bundle.post)) throw new Error('Выберите пост.');
        const { data: old, initial, canStart, zone, result } = report(bundle);
        const data = { ...old, zone };
        const confirmed = Boolean(bundle.day?.confirmed);
        if (bundle.bootstrapDate && bundle.date < bundle.bootstrapDate && command.type !== 'start') throw new Error('Дата раньше первого отчёта журнала.');
        if (confirmed && command.type !== 'reopen') throw new Error('Сначала откройте отчёт для исправления.');
        if (bundle.nextConfirmed) throw new Error('Сначала откройте для исправления подтверждённые следующие сутки, начиная с последних.');
        switch (command.type) {
            case 'start':
                if (!canStart || !zone) throw new Error('Начать с нуля можно, если у поста отсутствует отчёт за предыдущие сутки.');
                break;
            case 'zone':
                if (!initial || old.zone) throw new Error('Часовой пояс уже задан для журнала.');
                period(bundle.date, command.zone);
                data.zone = command.zone;
                break;
            case 'opening-add': {
                if (!initial || !zone) throw new Error('Начало переносится из подтверждённого отчёта за предыдущие сутки.');
                const row = placement({ ...command.patient, post: bundle.post });
                if (old.opening.some(entry => entry.id === row.id)) throw new Error('Пациент уже есть в начальном составе.');
                data.opening = [...old.opening, row];
                break;
            }
            case 'opening-remove':
                if (!initial || !old.opening.some(row => row.id === command.id)) throw new Error('Пациент отсутствует в начальном составе.');
                data.reason = correctionReason(command.reason);
                data.opening = old.opening.filter(row => row.id !== command.id);
                break;
            case 'event': {
                const event = record(bundle.date, zone, { ...command.event, post: bundle.post });
                if (Date.parse(event.at) > now) throw new Error('Фактическое время события ещё не наступило.');
                data.events = [...old.events, event];
                break;
            }
            case 'void': {
                const index = command.index;
                if (!Number.isInteger(index) || !old.events[index] || old.events[index].voidReason) throw new Error('Событие уже отменено или отсутствует.');
                // Older versions also use a nonempty voidReason as the cancellation flag.
                const reason = correctionReason(command.reason == null || (typeof command.reason === 'string' && !command.reason.trim())
                    ? 'Причина не указана.' : command.reason);
                data.events = old.events.map((event, position) => position === index ? { ...event, voidReason: reason } : event);
                break;
            }
            case 'numbers':
                if (!zone) throw new Error('Сначала задайте часовой пояс отделения.');
                data.corrections = validateCounts(command.corrections);
                break;
            case 'confirm': {
                if (!zone || (!initial && !bundle.previous)) throw new Error('Подтвердите предыдущие сутки.');
                if (now < period(bundle.date, zone).end) throw new Error('Отчётные сутки ещё не закончились.');
                if (result.errors.length) throw new Error('Устраните расхождения в журнале.');
                if (command.checked !== true) throw new Error('Подтвердите сверку состава и событий.');
                const signature = typeof command.signature === 'string' ? command.signature.trim() : '';
                if (!signature || signature.length > 100) throw new Error('Укажите фамилию сестры поста.');
                if (!validOperationCount(command.plannedOperations)) throw new Error('Введите целое число пациентов, готовящихся к операции, или 0.');
                if (command.corrections) data.corrections = validateCounts(command.corrections);
                data.counts = command.counts ? validateCounts(command.counts, true) : countTable(bundle, {}, data.corrections).counts;
                if (Object.entries(data.corrections || {}).some(([key, n]) => data.counts[key] !== n)) {
                    throw new Error('Сверьте ручные исправления в таблице.');
                }
                if (data.counts['unknown.closing']) throw new Error('Распределите пациентов без профиля и обнулите их остаток.');
                data.signature = signature;
                data.plannedOperations = command.plannedOperations;
                data.closing = result.entries.closing.map(placement);
                break;
            }
            case 'reopen':
                if (!confirmed) throw new Error('Отчёт уже открыт для исправления.');
                data.reason = correctionReason(command.reason);
                delete data.closing;
                delete data.counts;
                break;
            default:
                throw new Error('Неизвестное действие журнала.');
        }
        return {
            data, confirmed: command.type === 'confirm',
            bootstrap: Boolean(bundle.day?.bootstrap || command.type === 'start'
                || (initial && ['zone', 'opening-add', 'event', 'numbers', 'confirm'].includes(command.type)))
        };
    }

    function correctionReason(value) {
        const reason = typeof value === 'string' ? value.trim() : '';
        if (!reason || reason.length > 300) throw new Error('Укажите причину исправления (до 300 символов).');
        return reason;
    }

    const api = { profiles, types, columns, validPost, validOperationCount, incoming, betweenPosts, period, eventTime, displayTime,
        reportDateForLocal, shiftDates,
        placement, record, calculate, summary, countProfiles, countTable, report, wardComparison, update };
    if (typeof module !== 'undefined') module.exports = api;
    else globalThis.FillBARSPatientMovement = api;
})();
