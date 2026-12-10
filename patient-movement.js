(() => {
    'use strict';
    const core = globalThis.FillBARSPatientMovement;
    const google = globalThis.FillBARSPatientMovementForm;
    const calendar = globalThis.FillBARSTemperatureCore;
    const query = new URLSearchParams(location.search);
    const $ = id => document.getElementById(id);
    const post = Number(query.get('post'));
    let bundle;
    let roster = null;
    let reasonCommand;
    let busy = false;

    function element(tag, text) {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    }

    function button(text, click) {
        const node = element('button', text);
        node.type = 'button';
        node.onclick = click;
        return node;
    }

    function status(text, error = false) {
        $('status').textContent = text;
        $('status').toggleAttribute('data-error', error);
    }

    async function call(op, options = {}) {
        const response = await chrome.runtime.sendMessage({
            type: 'fillbars-temperature', tabId: Number(query.get('tab')), op, post, ...options
        });
        if (!response?.ok) throw new Error(response?.error || 'Нет ответа от «БАРСука».');
        return response.result;
    }

    async function run(job) {
        if (busy) return;
        busy = true;
        const sections = [$('open-day'), $('report'), $('reason-form')];
        for (const section of sections) section.inert = true;
        try {
            await job();
        } catch (error) {
            status(error.message, true);
        } finally {
            for (const section of sections) section.inert = false;
            busy = false;
        }
    }

    function requestReason(title, command) {
        reasonCommand = command;
        $('reason-title').textContent = title;
        $('reason').value = '';
        $('reason-dialog').showModal();
    }

    async function save(command) {
        core.update(bundle, command);
        const request = {
            date: bundle.date, revision: crypto.randomUUID(), baseRevision: bundle.day?.revision ?? null,
            previousRevision: bundle.previous?.revision ?? null, command
        };
        try {
            bundle = await call('movement-write', request);
        } catch (error) {
            // A response can time out after an atomic network write.
            const latest = await call('movement-read', { date: request.date }).catch(() => null);
            if (latest?.day?.revision !== request.revision) throw error;
            bundle = latest;
        }
        render();
    }

    function title(row) {
        return row.name + ' · № ' + row.id;
    }

    function displayPatient(row) {
        return title(row) + ' · ' + core.profiles[row.profile] + ' · пост ' + row.post;
    }

    function showPatients(label, rows, key, zone) {
        $('list-title').textContent = label;
        const previous = calendar.offset(bundle.date, -1);
        $('list-items').replaceChildren(...(rows.length ? rows.map(row => {
            const time = key === 'opening' ? previous + ' 08:00' :
                key === 'closing' ? bundle.date + ' 08:00' : core.displayTime(zone, row.at);
            return element('li', displayPatient(row) + ' · ' + time);
        }) : [element('li', 'Записей нет.')]));
        $('list-dialog').showModal();
    }

    function renderSummary(result, zone, available) {
        const columns = Object.entries(core.columns);
        const table = $('summary');
        table.tHead.replaceChildren();
        const header = table.tHead.insertRow();
        for (const label of ['Профиль', ...columns.map(([, label]) => label)]) {
            const th = element('th', label);
            th.scope = 'col';
            header.append(th);
        }
        const body = table.tBodies[0];
        body.replaceChildren();
        for (const [profile, label] of [...Object.entries(core.profiles), ['', 'Итого по посту']]) {
            const filtered = core.summary(result, profile);
            const row = body.insertRow();
            row.classList.toggle('movement-total', !profile);
            const th = element('th', label);
            th.scope = 'row';
            row.append(th);
            for (const [key, column] of columns) {
                const cell = row.insertCell();
                if (!available) { cell.textContent = '—'; continue; }
                const count = button(String(filtered[key].length), () => showPatients(label + ' · ' + column, filtered[key], key, zone));
                count.className = 'movement-count';
                count.setAttribute('aria-label', label + ' · ' + column + ' · ' + filtered[key].length);
                cell.append(count);
            }
        }
    }

    function renderHistory(data, zone, editable, initial) {
        $('initial-entries').hidden = !initial;
        $('initial-list').replaceChildren(...data.opening.map(row => {
            const item = element('li', displayPatient(row));
            const remove = button('Исправить', () => requestReason('Удалить из начального состава', { type: 'opening-remove', id: row.id }));
            remove.className = 'movement-cancel';
            item.append(remove);
            return item;
        }));
        $('events-title').textContent = 'Записи журнала · ' + data.events.length;
        $('events-list').replaceChildren(...data.events.map((event, index) => {
            const counterpart = event.otherPost ? ' · пост ' + event.otherPost : '';
            const profile = event.profile ? ' · ' + core.profiles[event.profile] : '';
            const cancellation = event.voidReason ? ' · Отменено. ' + event.voidReason : '';
            const item = element('li', core.displayTime(zone, event.at) + ' · ' + title(event) +
                ' · ' + core.types[event.type] + counterpart + profile + cancellation);
            if (!event.voidReason && editable) {
                const cancel = button('Отменить запись', () => requestReason('Отменить запись', { type: 'void', index }));
                cancel.className = 'movement-cancel';
                item.append(cancel);
            }
            return item;
        }));
    }

    function syncRosterProfile() {
        const select = $('profile');
        const id = $('patient-id').value.trim();
        const dayCare = (roster || []).some(row => row.id === id && row.dayCare);
        if (dayCare) select.value = 'dayCare';
        else if (select.disabled) select.value = '';
        select.disabled = dayCare;
    }

    function renderRoster(view) {
        const known = new Map();
        for (const row of [...view.opening, ...view.data.events]) known.set(row.id, row);
        for (const row of roster || []) known.set(row.id, row);
        $('known-patients').replaceChildren(...[...known.values()]
            .sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(row => {
                const option = element('option', (row.dayCare ? 'ДН · ' : '') + row.name);
                option.value = row.id;
                return option;
            }));
        $('patient-id').oninput = () => {
            const patient = known.get($('patient-id').value);
            $('name').value = patient?.name || '';
            syncRosterProfile();
        };
        syncRosterProfile();
        const differences = $('roster-differences');
        differences.replaceChildren();
        if (!roster || (!view.initial && !bundle.previous)) return;
        const current = new Map(roster.map(row => [row.id, row]));
        const expected = new Map(view.result.entries.closing.map(row => [row.id, row]));
        for (const row of expected.values()) {
            if (!current.has(row.id)) differences.append(element('li', 'Есть в расчётном остатке · ' + title(row)));
        }
        for (const row of roster) {
            if (!row.unassigned && !expected.has(row.id)) differences.append(element('li', 'Есть в текущем списке БАРСа · ' + title(row)));
        }
        if (!differences.children.length) differences.append(element('li', 'Списки совпадают по номерам госпитализаций.'));
    }

    function syncEntry() {
        const type = $('kind').value;
        const opening = type === 'opening-add';
        $('time').required = !$('time-field').toggleAttribute('hidden', opening);
        $('profile').required = !$('profile-field').toggleAttribute('hidden', !opening && !core.incoming(type));
        $('other-post').required = !$('other-post-field').toggleAttribute('hidden', !core.betweenPosts(type));
        $('other-post-label').textContent = type === 'postIn' ? 'С поста' : 'На пост';
        $('add-record').textContent = opening ? 'Добавить в начальный состав' : 'Добавить в журнал';
    }

    function render() {
        const view = core.report(bundle);
        const { data, initial, zone, result } = view;
        const confirmed = Boolean(bundle.day?.confirmed);
        const beforeFirst = bundle.bootstrapDate && bundle.date < bundle.bootstrapDate;
        const editable = Boolean(zone && !confirmed && !bundle.nextConfirmed && !beforeFirst);
        const available = Boolean(zone && (initial || bundle.previous));
        const prev = calendar.offset(bundle.date, -1);
        $('report').hidden = false;
        $('report-title').textContent = 'Пост ' + post + ' · ' + prev + ' 08:00 — ' + bundle.date + ' 08:00' + (zone ? ' · ' + zone : '');
        $('report-source').textContent = (bundle.previous ? 'Начальный состав из подтверждённого отчёта за ' + prev + '.' :
            beforeFirst ? 'Первый отчёт журнала за ' + bundle.bootstrapDate + '.' :
                initial ? 'Сверьте начальный состав своего поста на ' + prev + ' 08:00.' :
                'Для баланса нужен подтверждённый отчёт за ' + prev + '.') +
            (bundle.nextConfirmed ? ' Для исправления откройте следующие подтверждённые сутки.' : '') +
            (data.reason ? ' Последнее исправление: ' + data.reason : '');
        status(confirmed ? 'Отчёт поста ' + post + ' подтверждён · ' + data.signature :
            zone ? 'Черновик' + (bundle.day ? ' сохранён в общей папке.' : '.') :
                'Откройте дату первого отчёта и задайте согласованный часовой пояс отделения.');
        $('zone-form').hidden = Boolean(zone || !initial);
        $('edit').hidden = !editable;
        $('reopen-report').hidden = !confirmed || bundle.nextConfirmed;
        $('google-form').hidden = !confirmed;
        $('plan-operations').hidden = !confirmed && (!editable || !available);
        $('operations-count').readOnly = confirmed && core.validOperationCount(data.plannedOperations);
        $('confirm-form').hidden = !editable || !available;
        const ended = zone && Date.now() >= core.period(bundle.date, zone).end;
        $('confirm-report').disabled = Boolean(!ended || result.errors.length);
        $('confirm-report').title = !ended ? 'Отчётные сутки ещё не закончились.' :
            result.errors.length ? 'Сначала устраните расхождения.' : '';
        $('check-text').textContent = initial ? 'Сверены начальный и конечный состав, события и профили поста.' :
            'Сверены конечный состав, события и профили поста.';
        $('issues').hidden = !available || !result.errors.length;
        $('issues-list').replaceChildren(...result.errors.map(row => element('li',
            title(row) + (row.at ? ' · ' + core.displayTime(zone, row.at) : '') + ' · ' + row.reason)));
        $('kind').querySelector('[value="opening-add"]').hidden = !initial;
        if (!initial && $('kind').value === 'opening-add') $('kind').value = 'admit';
        syncEntry();
        renderRoster(view);
        renderHistory(data, zone, editable, initial);
        renderSummary(result, zone, available);
    }

    async function loadDay() {
        if (!core.validPost(post)) throw new Error('Выберите свой пост в температурном листе и откройте журнал.');
        const date = $('date').value;
        status('Читаю отчётные сутки из общей папки…');
        const next = await call('movement-read', { date });
        if (bundle?.date !== date) {
            $('time').value = '';
            $('patient-id').value = $('name').value = '';
            $('zone-form').reset();
            $('google-form').reset();
        }
        bundle = next;
        $('signature').value = bundle.day?.data.signature || '';
        $('operations-count').value = bundle.day?.data.plannedOperations ?? '';
        $('checked').checked = false;
        render();
    }

    $('date').value = query.get('date') || calendar.day();
    $('kind').append(new Option('Начальный состав', 'opening-add'),
        ...Object.entries(core.types).map(([key, label]) => new Option(label, key)));
    $('profile').append(new Option('Выберите профиль', ''), ...Object.entries(core.profiles).map(([key, label]) => new Option(label, key)));
    $('other-post').append(new Option('Выберите пост', ''),
        ...[1, 2, 3].filter(other => other !== post).map(other => new Option('Пост ' + other, other)));
    $('kind').onchange = syncEntry;
    $('date').oninput = () => { $('report').hidden = bundle?.date !== $('date').value; };
    $('open-day').onsubmit = event => { event.preventDefault(); void run(loadDay); };
    $('zone-form').onsubmit = event => {
        event.preventDefault();
        void run(() => save({ type: 'zone', zone: $('zone').value.trim() }));
    };
    $('load-roster').onclick = () => run(async () => {
        const { patients } = await call('roster');
        roster = patients;
        $('roster-status').textContent = 'Список получен ' + new Date().toLocaleString('ru-RU') +
            ' · госпитализаций: ' + patients.length + '. Чтобы подставить ФИО, выберите госпитализацию из списка.';
        renderRoster(core.report(bundle));
    });
    $('entry-form').onsubmit = event => {
        event.preventDefault();
        void run(async () => {
            const type = $('kind').value;
            syncRosterProfile();
            const patient = { id: $('patient-id').value.trim(), name: $('name').value, profile: $('profile').value };
            const row = { ...patient, type, time: $('time').value, otherPost: Number($('other-post').value) };
            await save(type === 'opening-add' ? { type, patient } : { type: 'event', event: row });
            $('patient-id').value = $('name').value = '';
            syncRosterProfile();
            $('patient-id').focus();
        });
    };
    $('confirm-form').onsubmit = event => {
        event.preventDefault();
        if (!$('operations-count').reportValidity()) return;
        void run(() => save({ type: 'confirm', checked: $('checked').checked, signature: $('signature').value,
            plannedOperations: $('operations-count').valueAsNumber }));
    };
    $('reopen-report').onclick = () => requestReason('Открыть отчёт для исправления', { type: 'reopen' });
    $('google-form').onsubmit = event => {
        event.preventDefault();
        if (!$('operations-count').reportValidity()) return;
        try {
            const url = google.link(bundle, $('operations-count').valueAsNumber);
            window.open(url, '_blank', 'noopener,noreferrer');
        } catch (error) {
            status(error.message, true);
        }
    };
    $('cancel-reason').onclick = () => $('reason-dialog').close();
    $('reason-form').onsubmit = event => {
        event.preventDefault();
        const reason = $('reason').value;
        $('reason-dialog').close();
        void run(async () => {
            await save({ ...reasonCommand, reason });
            $('checked').checked = false;
        });
    };
    void run(loadDay);
})();
