(() => {
    'use strict';
    const core = globalThis.FillBARSPatientMovement;
    const google = globalThis.FillBARSPatientMovementForm;
    const calendar = globalThis.FillBARSTemperatureCore;
    const query = new URLSearchParams(location.search);
    const $ = id => document.getElementById(id);
    const post = Number(query.get('post'));
    const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    let bundle;
    let roster = null;
    let ward;
    let wardRequest;
    let reasonCommand;
    let busy = false;
    const drafts = new Map();
    const draftFields = ['kind', 'time', 'patient-id', 'name', 'profile', 'other-post', 'signature', 'operations-count'];
    let entryDirty = false;
    let reportDirty = false;
    let corrections = {};
    let numbersDirty = false;
    const dirty = () => entryDirty || reportDirty || numbersDirty;
    function rememberDraft() {
        if (!bundle) return;
        if (!dirty()) return drafts.delete(bundle.date);
        drafts.set(bundle.date, {
            values: Object.fromEntries(draftFields.map(id => [id, $(id).value])),
            entryDirty, reportDirty, numbersDirty, corrections: { ...corrections }, revision: bundle.day?.revision
        });
    }
    window.addEventListener('beforeunload', event => {
        if (dirty() || drafts.size) { event.preventDefault(); event.returnValue = ''; }
    });
    $('entry-form').addEventListener('input', () => { entryDirty = true; });
    for (const id of ['signature', 'operations-count']) $(id).addEventListener('input', () => { reportDirty = true; });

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

    async function run(job, reportError = message => status(message, true)) {
        if (busy) return;
        busy = true;
        const sections = [$('open-day'), $('report'), $('reason-form')];
        for (const section of sections) section.inert = true;
        try {
            await job();
        } catch (error) {
            reportError(error.message);
        } finally {
            for (const section of sections) section.inert = false;
            busy = false;
        }
    }

    function requestReason(title, command) {
        reasonCommand = command;
        $('reason-title').textContent = title;
        const optional = command.type === 'void';
        $('reason').required = !optional;
        $('reason-label').textContent = optional ? 'Причина (необязательно)' : 'Причина';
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
        if (command.type === 'numbers' || command.type === 'confirm') {
            numbersDirty = false;
            corrections = { ...bundle.day.data.corrections };
        }
        render();
    }

    function title(row) {
        return (row.name || 'Госпитализация') + ' · № ' + row.id;
    }

    function displayPatient(row) {
        return title(row) + ' · ' + (core.profiles[row.profile] || 'Без профиля') + ' · пост ' + (row.post || post);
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

    function numbers() {
        return core.countTable(bundle, ward || {}, corrections);
    }

    function updateTotals() {
        const { totals, counts } = numbers();
        const invalid = $('summary').querySelector('input:invalid');
        for (const cell of $('summary').querySelectorAll('[data-total]')) {
            cell.textContent = invalid ? '—' : totals[cell.dataset.total];
        }
        const warnings = [];
        if (invalid) warnings.push('Введите целые числа от нуля. Пустая ячейка не равна нулю.');
        else {
            if (counts['unknown.closing']) warnings.push('Без профиля на конец суток — ' + counts['unknown.closing'] +
                '. Распределите по профилям и обнулите остаток в строке «Без профиля».');
            const balance = totals.opening + totals.admit + totals.transferIn + totals.postIn
                - totals.transferOut - totals.discharge - totals.death - totals.postOut;
            if (balance !== totals.closing) warnings.push('По движениям на конец суток получается ' + balance +
                ', в таблице — ' + totals.closing + '. Проверьте поступления, выбытия и переводы.');
        }
        $('counts-check').textContent = warnings.join(' ');
        $('counts-state').textContent = numbersDirty ? 'Есть несохранённые изменения' :
            Object.keys(corrections).length ? 'Ручные поправки сохранены' : '';
        $('save-counts').disabled = !numbersDirty || Boolean(invalid) || !ward;
        $('reset-counts').disabled = !Object.keys(corrections).length && !numbersDirty;
    }

    function renderSummary(zone, editable) {
        const { automatic, counts, entries, fromSheet, fromPrevious } = numbers();
        const confirmed = bundle.day?.confirmed;
        $('number-actions').hidden = !editable;
        if (!zone && !confirmed) $('report-source').textContent += ' Для ввода цифр подтвердите часовой пояс.';
        $('counts-source').textContent = confirmed ? 'Подтверждённая сводка. Для изменения откройте отчёт для исправления.' :
            (!ward ? 'Загрузка температурной ведомости… ' : ward.error ? ward.error + ' Итоги рассчитаны по журналу. ' :
                (fromPrevious ? 'Начало — предыдущий температурный лист. ' : 'Начало — журнал движения. ') +
                (fromSheet ? 'Конец — сохранённый температурный лист за ' + displayDate(bundle.date) + '. ' :
                    'Нет сохранённого листа за выбранную дату. Конец рассчитан по журналу. ') +
                (ward.previousUnavailable ? 'Вчерашний лист недоступен. ' : '') +
                'Движения — по записям журнала. ') +
            (editable ? 'Введите число в ячейку. Жёлтым отмечены поправки. Списки пациентов при этом не меняются.' : '');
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
        for (const [profile, label] of [...Object.entries(core.countProfiles), ['', 'Итого по посту']]) {
            if (profile === 'unknown' && !columns.some(([key]) => automatic['unknown.' + key] || counts['unknown.' + key])) continue;
            const row = body.insertRow();
            row.classList.toggle('movement-total', !profile);
            if (profile === 'unknown') row.dataset.unknown = '';
            const th = element('th', label);
            th.scope = 'row';
            row.append(th);
            for (const [key, column] of columns) {
                const cell = row.insertCell();
                const id = profile + '.' + key;
                if (!profile || !editable) {
                    const rows = entries[key].filter(r => !profile || (core.profiles[r.profile] ? r.profile : 'unknown') === profile);
                    const count = button(String(counts[id] ?? rows.length), () =>
                        showPatients(label + ' · ' + column + ' · поимённых записей ' + rows.length, rows, key, zone));
                    count.className = 'movement-count';
                    count.title = 'Показать поимённые записи без числовых поправок';
                    if (!profile) count.dataset.total = key;
                    cell.append(count);
                    continue;
                }
                const input = document.createElement('input');
                input.type = 'number';
                input.min = '0';
                input.max = String(Number.MAX_SAFE_INTEGER);
                input.step = '1';
                input.required = true;
                input.disabled = !ward;
                input.inputMode = 'numeric';
                input.dataset.cell = id;
                input.setAttribute('aria-label', label + ' · ' + column);
                input.title = 'Автоматически — ' + automatic[id] + '. Чтобы снять поправку, введите это число.';
                input.value = counts[id];
                input.toggleAttribute('data-manual', Object.hasOwn(corrections, id));
                input.onfocus = () => input.select();
                input.oninput = () => {
                    numbersDirty = true;
                    $('checked').checked = false;
                    if (input.validity.valid) {
                        if (input.valueAsNumber === automatic[id]) delete corrections[id];
                        else corrections[id] = input.valueAsNumber;
                    }
                    input.toggleAttribute('data-manual', Object.hasOwn(corrections, id));
                    updateTotals();
                };
                cell.append(input);
            }
        }
        updateTotals();
    }

    $('save-counts').onclick = () => run(async () => {
        await save({ type:'numbers', corrections });
        status('Цифры за ' + displayDate(bundle.date) + ' сохранены в общей папке.');
    });
    $('reset-counts').onclick = () => {
        if (!confirm('Снять все числовые поправки за эти сутки? Чтобы сохранить результат, нажмите «Сохранить цифры».')) return;
        corrections = {};
        numbersDirty = true;
        $('checked').checked = false;
        render();
    };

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

    function fillPatient(row) {
        entryDirty = true;
        entryFeedback();
        $('patient-id').value = row.id;
        $('name').value = row.name;
        syncRosterProfile();
        if (!$('profile').disabled) $('profile').value = row.profile || '';
    }

    function fillCandidate(row, direction) {
        $('kind').value = direction === 'opening' ? 'opening-add' : '';
        fillPatient(row);
        $('time').value = $('other-post').value = '';
        syncEntry();
        $(direction === 'opening' ? (row.name ? 'profile' : 'name') : 'kind').focus();
    }

    function renderWardComparison(comparison, available) {
        const status = $('ward-comparison-status');
        if (!ward?.current && !ward?.previous) {
            status.textContent = ward ? ward.error || 'Нет сохранённых ведомостей для сверки. Движение можно внести вручную.'
                : 'Сверяю списки пациентов…';
            return;
        }
        const previous = ward.previous ? 'В предыдущей ведомости: ' + ward.previous.length + '.' : 'Предыдущая ведомость не найдена.';
        const current = ward.current ? (ward.live ? 'В текущем списке БАРСа: ' : 'В сохранённой ведомости выбранных суток: ') + ward.current.length + '.'
            : 'Ведомость выбранных суток не найдена.';
        const totals = available && comparison.comparable
            ? ' Проверить прибытие: ' + comparison.arrivals.length + ', выбытие: ' + comparison.departures.length + '.' : '';
        const note = ward.live ? ' Текущий список отражает момент загрузки. Сверяйте фактическое время с границами отчётных суток.' :
            ' Сохранённая ведомость может содержать архивные строки. Проверьте фактический состав поста.';
        status.textContent = previous + ' ' + current + totals + note;
    }

    function renderRoster(view) {
        const available = Boolean(view.zone && (view.initial || bundle.previous));
        const comparison = core.wardComparison(view, ward || {}, Boolean(bundle.previous));
        renderWardComparison(comparison, available);
        const known = new Map();
        for (const row of [
            ...(ward?.previous || []), ...view.opening, ...view.data.events.filter(row => !row.voidReason),
            ...(ward?.current || []), ...(roster || [])
        ]) {
            const existing = known.get(row.id);
            known.set(row.id, { ...row, name: row.name || existing?.name || '', profile: row.profile || existing?.profile || '' });
        }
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
            if (!$('profile').disabled) $('profile').value = patient?.profile || '';
        };
        syncRosterProfile();

        const rows = new Map();
        const list = $('roster-patients');
        const add = (row, label = '', direction = '') => {
            if (!rows.has(row.id)) rows.set(row.id, { row, label, direction });
        };
        if (available) {
            for (const row of comparison.initial) add(row, 'Из предыдущей ведомости', 'opening');
            for (const row of comparison.arrivals) add(row, 'Проверить прибытие', 'arrival');
            for (const row of comparison.departures) add(row, 'Проверить выбытие', 'departure');
        }
        const expected = new Set(view.result.entries.closing.map(row => row.id));
        for (const row of roster || []) {
            const label = row.unassigned ? 'Пост не назначен' : available && !expected.has(row.id)
                ? 'В БАРСе, требуется сверка с журналом' : '';
            add(row, label);
        }
        if (available && roster) {
            const live = new Set(roster.map(row => row.id));
            for (const row of view.result.entries.closing) {
                if (!live.has(row.id)) add(row, 'В расчётном остатке, требуется сверка с БАРСом');
            }
        }
        list.replaceChildren(...[...rows.values()].map(({ row, label, direction }) => {
            const patient = known.get(row.id) || row;
            const profile = core.profiles[patient.dayCare ? 'dayCare' : patient.profile];
            const caption = patient.name ? title(patient) : 'Госпитализация № ' + patient.id;
            const item = element('li', [caption, profile, label].filter(Boolean).join(' · '));
            const edit = button('Редактировать', () => {
                if (direction) return fillCandidate(patient, direction);
                fillPatient(patient);
                $('name').focus();
            });
            edit.className = 'movement-cancel';
            edit.setAttribute('aria-label', 'Редактировать: ' + caption);
            edit.disabled = $('edit').hidden;
            item.append(edit);
            return item;
        }));
        list.hidden = !list.children.length;
    }

    async function loadRoster() {
        const refresh = $('load-roster');
        if (refresh.disabled) return;
        const status = $('roster-status');
        refresh.disabled = true;
        status.textContent = 'Загружаю список пациентов из БАРСа…';
        try {
            const { patients } = await call('roster');
            roster = patients;
            status.textContent = patients.length ? 'Госпитализаций: ' + patients.length + '. Обновлено ' + new Date().toLocaleString('ru-RU') + '.'
                : 'Список пациентов этого поста пуст.';
            if (bundle) renderRoster(core.report(bundle));
        } catch (error) {
            status.textContent = (roster ? 'Показан ранее загруженный список. ' : '') + error.message;
        } finally {
            refresh.disabled = false;
        }
    }

    function syncEntry() {
        const type = $('kind').value;
        const opening = type === 'opening-add';
        $('time').required = !$('time-field').toggleAttribute('hidden', opening);
        $('entry-period').hidden = opening;
        $('profile').required = !$('profile-field').toggleAttribute('hidden', !opening && !core.incoming(type));
        $('other-post').required = !$('other-post-field').toggleAttribute('hidden', !core.betweenPosts(type));
        $('other-post-label').textContent = type === 'postIn' ? 'С поста' : 'На пост';
        $('add-record').textContent = opening ? 'Добавить в начальный состав' : 'Добавить в журнал';
    }

    function entryFeedback(message = '', error = false) {
        const feedback = $('entry-feedback');
        feedback.textContent = message;
        feedback.hidden = !message;
        feedback.toggleAttribute('data-error', error);
    }

    const displayDate = date => date.split('-').reverse().join('.');

    function configureEntryPeriod(date, zone, previous) {
        const time = $('time');
        const { start, end } = zone ? core.period(date, zone) : {};
        const localInput = at => core.displayTime(zone, new Date(at).toISOString()).replace(' ', 'T');
        time.min = zone ? localInput(start) : '';
        time.max = zone ? localInput(end - 60000) : '';
        $('entry-period').textContent = 'Для этого отчёта укажите время с ' + displayDate(previous) + ' 08:00 до ' +
            displayDate(date) + ' 08:00. События с 08:00 входят в следующие сутки.';
    }

    function render() {
        const view = core.report(bundle);
        const { data, initial, canStart, zone, result } = view;
        const confirmed = Boolean(bundle.day?.confirmed);
        const beforeFirst = bundle.bootstrapDate && bundle.date < bundle.bootstrapDate;
        const editable = Boolean(zone && !confirmed && !bundle.nextConfirmed && !beforeFirst);
        const available = Boolean(zone && (initial || bundle.previous));
        const ended = zone && Date.now() >= core.period(bundle.date, zone).end;
        const prev = calendar.offset(bundle.date, -1);
        $('report').hidden = false;
        $('report-title').textContent = 'Пост ' + post + ' · ' + prev + ' 08:00 — ' + bundle.date + ' 08:00' + (zone ? ' · ' + zone : '');
        $('report-source').textContent = (bundle.previous ? 'Начальный состав из подтверждённого отчёта за ' + prev + '.' :
            initial ? 'Сверьте начальный состав своего поста на ' + prev + ' 08:00.' :
                canStart ? 'За ' + prev + ' у этого поста нет отчёта. Можно задать начальный состав вручную.' :
                beforeFirst ? 'Первый отчёт журнала за ' + bundle.bootstrapDate + '.' :
                'Движения можно вносить сейчас. Для подтверждения закройте отчёт за ' + prev + '.') +
            (!bundle.previous && !initial && typeof bundle.canStart !== 'boolean'
                ? ' Для начала с нуля обновите компонент обмена Windows.' : '') +
            (bundle.nextConfirmed ? ' Для исправления откройте следующие подтверждённые сутки.' : '') +
            (data.reason ? ' Последнее исправление: ' + data.reason : '');
        status(confirmed ? 'Отчёт поста ' + post + ' подтверждён · ' + data.signature :
            zone ? (ended ? 'Сутки завершились. Сверьте записи перед подтверждением.' : 'Сутки открыты для записи движений.') +
                (bundle.day ? ' Черновик сохранён в общей папке.' : '') :
                'Откройте дату первого отчёта и задайте согласованный часовой пояс отделения.');
        $('zone-form').hidden = Boolean(zone || !initial);
        if (!zone && !$('zone').value) $('zone').value = localZone;
        $('start-report').hidden = !zone || !canStart;
        $('edit').hidden = !editable;
        $('reopen-report').hidden = !confirmed || bundle.nextConfirmed;
        $('google-form').hidden = !confirmed;
        $('plan-operations').hidden = !confirmed && (!editable || !available);
        $('operations-count').readOnly = confirmed && core.validOperationCount(data.plannedOperations);
        $('confirm-form').hidden = !editable || !available;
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
        configureEntryPeriod(bundle.date, zone, prev);
        syncEntry();
        renderRoster(view);
        renderHistory(data, zone, editable, initial);
        renderSummary(zone, editable);
    }

    async function loadDay(mode) {
        if (!core.validPost(post)) throw new Error('Выберите свой пост в температурном листе и откройте журнал.');
        const currentZone = (bundle && core.report(bundle).zone) || localZone;
        let date = mode ? core.shiftDates(currentZone)[mode] : $('date').value;
        status('Читаю отчётные сутки из общей папки…');
        let next = await call('movement-read', { date });
        const zone = core.report(next).zone || currentZone;
        if (mode) {
            const dateInWardZone = core.shiftDates(zone)[mode];
            if (date !== dateInWardZone) {
                date = dateInWardZone;
                next = await call('movement-read', { date });
            }
        }
        rememberDraft();
        const draft = drafts.get(date);
        if (draft && (draft.revision !== next.day?.revision || next.day?.confirmed || next.nextConfirmed) &&
            !confirm('Отчёт изменился. Удалить незавершённый ввод за ' + displayDate(date) + ' и загрузить новые данные?')) {
            $('date').value = bundle.date;
            drafts.delete(bundle.date);
            render();
            return;
        }
        drafts.delete(date);
        entryDirty = reportDirty = false;
        $('date').value = date;
        const comparison = call('movement-ward', { date, zone, previousRevision:next.previous?.revision })
            .then(result => result || {}, error => ({ error: 'Сверка с ведомостью недоступна. ' + error.message }));
        if (bundle?.date !== date || draft) {
            $('time').value = '';
            $('patient-id').value = $('name').value = '';
            $('zone-form').reset();
            $('google-form').reset();
            $('kind').value = 'admit';
            $('profile').value = $('other-post').value = '';
        }
        bundle = next;
        corrections = { ...next.day?.data.corrections };
        numbersDirty = false;
        entryFeedback();
        ward = null;
        wardRequest = comparison;
        $('signature').value = bundle.day?.data.signature || '';
        $('operations-count').value = bundle.day?.data.plannedOperations ?? '';
        $('checked').checked = false;
        render();
        if (draft && draft.revision === next.day?.revision && !next.day?.confirmed && !next.nextConfirmed) {
            for (const id of draftFields) $(id).value = draft.values[id];
            entryDirty = draft.entryDirty;
            reportDirty = draft.reportDirty;
            numbersDirty = draft.numbersDirty;
            corrections = draft.corrections;
            renderSummary(zone, !$('edit').hidden);
            syncRosterProfile();
            syncEntry();
            entryFeedback('Восстановлен незавершённый ввод за эти сутки. Сверьте данные перед добавлением.');
        }
        void comparison.then(result => {
            if (wardRequest !== comparison) return;
            ward = result;
            render();
        });
    }

    const requestedDate = query.get('date');
    $('date').value = requestedDate || core.shiftDates(localZone).current;
    const chooseMovement = new Option('Выберите вид движения', '');
    chooseMovement.hidden = true;
    $('kind').append(chooseMovement, new Option('Начальный состав', 'opening-add'),
        ...Object.entries(core.types).map(([key, label]) => new Option(label, key)));
    $('kind').value = 'admit';
    $('profile').append(new Option('Выберите профиль', ''), ...Object.entries(core.profiles).map(([key, label]) => new Option(label, key)));
    $('other-post').append(new Option('Выберите пост', ''),
        ...[1, 2, 3].filter(other => other !== post).map(other => new Option('Пост ' + other, other)));
    $('clear-entry').onclick = () => {
        if (entryDirty && !confirm('Очистить незавершённую запись о движении?')) return;
        $('entry-form').reset();
        $('kind').value = 'admit';
        entryDirty = false;
        syncRosterProfile();
        syncEntry();
        entryFeedback();
    };
    $('kind').onchange = () => { entryDirty = true; syncEntry(); };
    $('date').oninput = () => { $('report').hidden = bundle?.date !== $('date').value; };
    $('open-day').onsubmit = event => { event.preventDefault(); void run(loadDay); };
    $('current-shift').onclick = () => run(() => loadDay('current'));
    $('finished-shift').onclick = () => run(() => loadDay('finished'));
    $('start-report').onclick = () => run(async () => {
        await save({ type: 'start' });
        $('kind').value = 'opening-add';
        syncEntry();
        $('patient-id').focus();
    });
    $('zone-form').onsubmit = event => {
        event.preventDefault();
        void run(() => save({ type: 'zone', zone: $('zone').value.trim() }));
    };
    $('load-roster').onclick = loadRoster;
    $('roster-details').ontoggle = () => {
        if ($('roster-details').open) void loadRoster();
    };
    $('entry-form').onsubmit = event => {
        event.preventDefault();
        entryFeedback();
        void run(async () => {
            const type = $('kind').value;
            syncRosterProfile();
            const patient = { id: $('patient-id').value.trim(), name: $('name').value, profile: $('profile').value };
            const row = { ...patient, type, time: $('time').value, otherPost: Number($('other-post').value) };
            await save(type === 'opening-add' ? { type, patient } : { type: 'event', event: row });
            entryDirty = false;
            $('patient-id').value = $('name').value = '';
            syncRosterProfile();
            entryFeedback(type === 'opening-add' ? 'Пациент добавлен в начальный состав.' : 'Запись добавлена в журнал.');
            $('patient-id').focus();
        }, message => entryFeedback(message, true));
    };
    $('entry-form').oninput = () => entryFeedback();
    $('entry-form').addEventListener('invalid', event => {
        const field = event.target;
        if ($('entry-form').querySelector(':invalid') !== field) return;
        if (field.id === 'time' && (field.validity.rangeUnderflow || field.validity.rangeOverflow)) {
            const reportDate = core.reportDateForLocal(field.value);
            entryFeedback('Время события вне этих отчётных суток. Для этого события откройте отчёт за ' +
                displayDate(reportDate) + '.', true);
        } else {
            const label = field.labels?.[0]?.firstChild?.textContent.trim();
            entryFeedback((label ? label + '. ' : '') + field.validationMessage, true);
        }
    }, true);
    $('confirm-form').onsubmit = event => {
        event.preventDefault();
        if (!$('operations-count').reportValidity()) return;
        if (entryDirty) {
            entryFeedback('Завершите запись о движении или очистите её перед подтверждением.', true);
            $('patient-id').focus();
            return;
        }
        const invalid = $('summary').querySelector('input:invalid');
        if (invalid) return invalid.reportValidity();
        if (!ward) return status('Дождитесь загрузки ведомости.', true);
        if (ward.error && !confirm('Не удалось получить ведомость. Подтвердить сводку по журналу и ручным поправкам?')) return;
        void run(() => save({ type: 'confirm', corrections, counts:numbers().counts, checked: $('checked').checked, signature: $('signature').value,
            plannedOperations: $('operations-count').valueAsNumber }).then(() => { reportDirty = false; }));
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
    void run(() => loadDay(requestedDate ? undefined : 'current'));
})();
