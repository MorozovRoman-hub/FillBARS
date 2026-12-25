(() => {
    'use strict';
    const core = globalThis.FillBARSTemperatureCore;
    const profiles = globalThis.FillBARSPatientMovement.profiles;
    const query = new URLSearchParams(location.search);
    const suggestedTemperature = '36,6';
    const { min, max } = core.wardTemperatureLimits;
    const temperatureRange = core.format(min) + '–' + core.format(max) + ' °C';
    const rangeNotice = 'Вне диапазона ввода ' + temperatureRange + '. Перепроверьте замер.';
    const tabId = Number(query.get('tab'));
    const $ = id => document.getElementById(id);
    const controls = ['load', 'save', 'post', 'date', 'settings', 'check', 'path', 'path-history', 'departments',
        'use-network', 'show-map', 'refresh-map'];
    let config;
    let current;
    let changed = false;
    let busy = false;
    let mapOpen = false;
    let previousStatus;

    function status(text, error = false) {
        $('status').textContent = text;
        $('status').toggleAttribute('data-error', error);
    }

    async function call(op, args = {}) {
        const response = await chrome.runtime.sendMessage({ type: 'fillbars-temperature', op, tabId, ...args });
        if (!response?.ok) throw new Error(response?.error || 'Нет ответа от «БАРСука».');
        return response.result;
    }

    function updateSaveButton() {
        $('save').disabled = busy || !current || Boolean($('patients').querySelector('.temperature-out-of-range'));
    }

    function syncOverlayControl() {
        const toggle = $('enable');
        toggle.checked = config?.overlay?.enabled === true;
        toggle.disabled = busy || (!toggle.checked && !config?.options.path);
        toggle.title = toggle.disabled && !busy ? 'Сначала сохраните сетевую папку.' : '';
    }

    function lockUi(value) {
        busy = value;
        for (const name of controls) $(name).disabled = value;
        syncOverlayControl();
        updateSaveButton();
        $('fill-defaults').disabled = value || !current?.fields.length;
        for (const field of current?.fields || []) {
            field.evening.disabled = field.morning.disabled = field.mode.disabled = field.urine.disabled = value;
            field.profile.disabled = value || field.fixedProfile;
        }
        for (const button of $('patients').querySelectorAll('.measurement-default')) {
            button.disabled = value || button.hasAttribute('data-filled');
        }
    }

    async function action(job) {
        if (busy) return;
        lockUi(true);
        try { await job(); } catch (error) { status(error.message, true); } finally { lockUi(false); }
    }

    function ensureSaved() {
        if (changed) throw new Error('Сначала сохраните изменения открытой ведомости.');
    }

    function displayDate(date) {
        return date.split('-').reverse().join('.');
    }

    function getRandomTemperature() {
        // Диапазон 36,3–36,7 с шагом 0,1, оба края включительно
         const min = 36.3;
         const max = 36.7;
         const step = 0.1;
         const steps = Math.round((max - min) / step); // 4 варианта: 36.3, 36.4, 36.5, 36.6, 36.7
         const value = min + Math.floor(Math.random() * (steps + 1)) * step;
         return value.toFixed(1); // строка вида "36.4" — удобно для input
    }


    function applySuggestedTemperature(input) {
        if (input.value.trim()) return false;
        input.value = getRandomTemperature();
        input.dispatchEvent(new Event('input'));
        return true;
    }

    function fillDefaultTemperatures() {
        if (busy || !current) return;
        let filled = 0;
        for (const { evening, morning } of current.fields) {
            filled += Number(applySuggestedTemperature(evening)) + Number(applySuggestedTemperature(morning));
        }
        status(filled ? 'Заполнено значением 36,6 °C: ' + filled + '. Проверьте ведомость перед сохранением.' :
            'Пустых полей температуры нет.');
    }

    function mapNode(tag, text, className) {
        const element = document.createElement(tag);
        element.className = className || '';
        if (text) element.textContent = text;
        return element;
    }

    function renderPostMap(post, rooms, error) {
        const ranges = ['1–9', '10–18', '19–' + core.lastRoom];
        const block = mapNode('section', '', 'map-post');
        block.append(mapNode('h3', 'Пост ' + post + ' · палаты ' + ranges[post - 1]));
        if (rooms.length) {
            const plan = mapNode('div', '', 'map-plan');
            const upper = mapNode('div', '', 'map-row');
            const lower = mapNode('div', '', 'map-row map-bottom');
            const corridor = mapNode('div', '', 'map-corridor');
            corridor.append(mapNode('span', 'Коридор'), mapNode('strong', 'Пост ' + post));
            const service = label => mapNode('div', label, 'map-service');
            const tile = room => {
                const cell = mapNode('div', '', 'map-tile map-' + room.tone);
                const count = room.tone === 'unknown' ? '—' : String(room.high);
                const name = 'Палата ' + room.key.toUpperCase();
                cell.title = name + ' · ' + (room.tone === 'unknown' ? 'нет оценки' :
                    'с повышением: ' + count) + ' · пациентов с замерами: ' + room.measured;
                cell.append(mapNode('small', name), mapNode('strong', count));
                return cell;
            };
            const bottomCount = Math.min(2, Math.floor(rooms.length / 2));
            const split = rooms.length - bottomCount;
            upper.append(service('Лестница'), service('Туалет'), service('Ординаторская'),
                ...rooms.slice(0, split).map(tile));
            lower.append(service('Хоз. помещение'), service('Кухня'),
                ...rooms.slice(split).reverse().map(tile), service('Хоз. помещение'), service('Лестница'));
            plan.append(upper, corridor, lower);
            block.append(plan);
        } else {
            block.append(mapNode('p', 'Номера палат пока не найдены в списке БАРСа или в ведомости.', 'map-post-note'));
        }
        if (error) block.append(mapNode('p', 'Ведомость недоступна. ' + error, 'map-post-note'));
        return block;
    }

    async function refreshMap() {
        const date = $('date').value;
        if (!/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(date)) throw new Error('Выберите дату утренней сдачи.');
        $('map-period').textContent = 'Вечер ' + displayDate(core.offset(date, -1)) + ' · Утро ' + displayDate(date);
        $('map-posts').replaceChildren();
        status('Читаю сохранённые ведомости всех постов…');
        const { rooms, errors, threshold } = await call('room-map', { date });
        if (threshold != null) $('map-period').textContent += ' · Порог от ' + core.format(threshold) + ' °C';
        $('map-posts').replaceChildren(...[1, 2, 3].map(post =>
            renderPostMap(post, rooms.filter(room => room.post === post), errors[post])));
        const failed = Object.keys(errors).length;
        const problems = [];
        if (threshold == null) problems.push('Задайте порог повышения в настройках обмена.');
        if (failed) problems.push('Недоступно ведомостей: ' + failed + ' из 3. Причины указаны под схемами постов.');
        status(problems.join(' ') || 'Показаны сохранённые вечерние и утренние замеры.', Boolean(problems.length));
    }

    async function toggleMap() {
        mapOpen = !mapOpen;
        $('ward').toggleAttribute('data-map-open', mapOpen);
        $('show-map').setAttribute('aria-expanded', String(mapOpen));
        $('show-map').textContent = mapOpen ? 'К ведомости' : 'Температурная карта отделения';
        $('refresh-map').hidden = !mapOpen;
        $('temperature-map').hidden = !mapOpen;
        $('ward-sheet').hidden = mapOpen || !current;
        $('print').disabled = mapOpen || !current;
        if (mapOpen) {
            previousStatus = [$('status').textContent, $('status').hasAttribute('data-error')];
            await refreshMap();
        } else if (previousStatus) {
            status(...previousStatus);
        }
    }

    function attachTemperatureMask(input) {
        let last = input.value;
        let selection = [last.length, last.length];
        input.addEventListener('beforeinput', () => {
            selection = [input.selectionStart, input.selectionEnd];
        });
        input.addEventListener('input', event => {
            const raw = input.value;
            const deleting = event.inputType?.startsWith('delete');
            const masked = core.maskTemperature(raw) ??
                (deleting ? core.maskTemperature(raw.replace(',', '')) : null);
            if (masked == null) {
                input.value = last;
                input.setSelectionRange(...selection);
                event.stopImmediatePropagation();
                return;
            }
            if (masked !== raw) {
                const prefix = raw.slice(0, input.selectionStart);
                const digits = prefix.replace(/\D/g, '').length;
                const afterComma = digits > 2 || (digits === 2 &&
                    (/[,.]\s*$/.test(prefix) || event.inputType === 'deleteContentForward'));
                input.value = masked;
                const position = digits + (masked[2] === ',' && afterComma ? 1 : 0);
                input.setSelectionRange(position, position);
            }
            last = masked;
            selection = [input.selectionStart, input.selectionEnd];
        });
    }

    function inputCell(tr, label, value, type, patientId) {
        const cell = tr.insertCell();
        const input = document.createElement('input');
        const measurement = type === 'evening' || type === 'morning';
        input.setAttribute('aria-label', label);
        if (!measurement) input.maxLength = type === 'urine' ? 5 : 100;
        if (type === 'urine') {
            input.inputMode = 'numeric';
            cell.className = 'ward-urine';
        }
        const printed = document.createElement('span');
        printed.className = 'print-value';
        input.value = value;
        printed.textContent = value || '—';
        let accept, rangeWarning;
        const syncRange = () => {
            const outOfRange = core.wardTemperatureOutOfRange(input.value);
            cell.classList.toggle('temperature-out-of-range', outOfRange);
            rangeWarning.textContent = outOfRange ? rangeNotice : '';
            input.setAttribute('aria-describedby', outOfRange ? 'measurement-hint ' + rangeWarning.id : 'measurement-hint');
            if (outOfRange) input.setAttribute('aria-invalid', 'true');
            printed.textContent = outOfRange ? '—' : input.value || '—';
        };
        const syncSuggestion = () => {
            const filled = Boolean(input.value.trim());
            accept.toggleAttribute('data-filled', filled);
            accept.disabled = filled || busy;
        };
        if (measurement) {
            input.inputMode = 'decimal';
            input.className = 'measurement';
            attachTemperatureMask(input);
            input.placeholder = suggestedTemperature;
            accept = document.createElement('button');
            accept.type = 'button';
            accept.className = 'measurement-default';
            accept.textContent = '✓';
            accept.title = 'Подтвердить 36,6 °C';
            accept.setAttribute('aria-label', label + ' · подтвердить 36,6 °C');
            const confirm = () => {
                if (!busy && applySuggestedTemperature(input)) input.focus();
            };
            input.addEventListener('keydown', event => {
                if (event.key !== 'Enter' || input.value.trim()) return;
                event.preventDefault();
                confirm();
            });
            accept.addEventListener('click', confirm);
            syncSuggestion();
            const entry = document.createElement('div');
            entry.className = 'measurement-entry';
            entry.append(input, accept);
            rangeWarning = document.createElement('span');
            rangeWarning.id = 'temperature-error-' + patientId + '-' + type;
            rangeWarning.className = 'measurement-error';
            rangeWarning.setAttribute('role', 'status');
            cell.append(entry, rangeWarning);
            syncRange();
        } else {
            cell.append(input);
        }
        input.addEventListener('input', () => {
            changed = true;
            input.removeAttribute('aria-invalid');
            if (accept) {
                syncSuggestion();
                syncRange();
                updateSaveButton();
            } else {
                printed.textContent = input.value.trim() || '—';
            }
        });
        cell.append(printed);
        return input;
    }

    function placementButton(patient) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ward-placement';
        button.textContent = 'Изменить палату';
        button.setAttribute('aria-label', button.textContent + ' · ' + patient.name);
        button.disabled = !current.wardMoves;
        if (button.disabled) button.title = 'Для переноса обновите компонент обмена Windows и откройте ведомость заново.';
        button.onclick = () => {
            if (busy) return;
            const sheet = current;
            const dialog = $('placement-dialog');
            $('placement-patient').textContent = patient.name;
            const previousRoom = core.roomKey(patient.room);
            const previousBed = core.bedNumber(patient.bed, patient.room);
            $('placement-room').value = previousRoom;
            $('placement-bed').value = previousBed;
            $('placement-room').onchange = () => {
                if (core.roomKey($('placement-room').value) !== previousRoom && $('placement-bed').value === previousBed)
                    $('placement-bed').value = '';
            };
            $('placement-error').textContent = '';
            const remove = $('placement-remove');
            remove.disabled = !sheet.wardUnassign || !core.station(patient.room);
            remove.title = !sheet.wardUnassign ? 'Обновите компонент обмена Windows для удаления из палаты.' : '';
            const changePlacement = removing => {
                if (busy || sheet !== current) return;
                void action(async () => {
                    const room = removing ? '' : core.roomKey($('placement-room').value);
                    const destination = core.station(room);
                    if (!removing && !destination) {
                        $('placement-error').textContent = 'Укажите палату с 1 по 26.';
                        $('placement-room').focus();
                        return;
                    }
                    $('placement-save').disabled = $('placement-cancel').disabled = remove.disabled = true;
                    $('placement-error').textContent = '';
                    try {
                        if (changed || current.pending) {
                            await save();
                            if (changed || current.pending) {
                                throw new Error('Ведомость не отправлена в общую папку. Повторите сохранение перед переносом.');
                            }
                        }
                        const { id, caseId, cardId, dayCare } = patient;
                        const bed = removing ? '' : $('placement-bed').value.trim();
                        await call(removing ? 'unassign-ward' : 'move-ward', { date: sheet.date, post: core.station(patient.room),
                            base: sheet.layoutRevision, revision: crypto.randomUUID(), patient: { id, caseId, cardId, room, bed, dayCare } });
                    } catch (error) {
                        $('placement-error').textContent = error.message;
                        return;
                    } finally {
                        $('placement-save').disabled = $('placement-cancel').disabled = false;
                        remove.disabled = !sheet.wardUnassign || !core.station(patient.room);
                    }
                    dialog.close();
                    $('post').value = String(sheet.post);
                    $('date').value = sheet.date;
                    await loadWard();
                    if (removing) $('unassigned').open = true;
                    status(removing ? patient.name + ' · удалён из палаты, перенесён в список «Без палаты».'
                        : patient.name + ' · пост ' + destination + ', палата ' + room + '. Размещение сохранено.');
                });
            };
            $('placement-form').onsubmit = event => { event.preventDefault(); changePlacement(false); };
            remove.onclick = () => { if (!remove.disabled) changePlacement(true); };
            dialog.showModal();
            $('placement-room').focus();
        };
        return button;
    }

    function renderOtherPosts(patients, post) {
        const collator = new Intl.Collator('ru');
        const others = patients.filter(patient => core.station(patient.room) && core.station(patient.room) !== post)
            .sort((left, right) => collator.compare(left.name, right.name));
        $('other-posts').hidden = !others.length;
        $('other-posts-title').textContent = 'Пациенты с других постов · ' + others.length;
        $('other-posts-list').replaceChildren(...others.map(patient => {
            const source = core.station(patient.room);
            const item = document.createElement('li');
            if (patient.dayCare) item.append(dayCareMark());
            item.append(patient.name + (source ? ' · пост ' + source + ', палата ' + core.roomKey(patient.room) : ' · пост не назначен'),
                ' ', placementButton(patient));
            return item;
        }));
    }

    function dayCareMark() {
        const mark = document.createElement('span');
        mark.className = 'day-care-mark';
        mark.textContent = 'ДН';
        mark.title = 'Дневной стационар';
        return mark;
    }

    function profileCell(tr, patient, assigned) {
        const cell = tr.insertCell();
        cell.className = 'ward-profile';
        const select = document.createElement('select');
        select.setAttribute('aria-label', patient.name + ' · профиль');
        select.append(new Option('—', ''), ...Object.entries(profiles).map(([code, label]) => new Option(label, code)));
        const printed = document.createElement('span');
        printed.className = 'print-value';
        select.value = Object.hasOwn(profiles, assigned) ? assigned : '';
        select.toggleAttribute('data-profile-assigned', assigned === '' || Boolean(select.value));
        printed.textContent = profiles[select.value] || '—';
        select.addEventListener('change', () => {
            select.setAttribute('data-profile-assigned', '');
            printed.textContent = profiles[select.value] || '—';
            changed = true;
        });
        cell.append(select, printed);
        return select;
    }

    function renderWard(patients, previous, carriedProfiles) {
        const table = $('patients');
        const useCurrentDepartment = current.date === core.day();
        for (const body of [...table.tBodies]) body.remove();
        const saved = new Map(previous.map(row => [row.id, row]));
        const roster = new Map(patients.map(patient => [patient.id, patient]));
        for (const row of previous) {
            if (!roster.has(row.id)) roster.set(row.id, {
                id: row.id, name: row.name || 'Пациент из сохранённой ведомости · ИБ ' + row.id,
                caseId: row.caseId, cardId: row.cardId, room: row.room, bed: row.bed
            });
        }
        const collator = new Intl.Collator('ru', { numeric: true });
        const sorted = [...roster.values()].map(patient => ({
            patient, room: core.roomKey(patient.room), bed: core.bedNumber(patient.bed, patient.room)
        })).sort((a, b) => Boolean(!a.room) - Boolean(!b.room) ||
            collator.compare(a.room, b.room) || collator.compare(a.bed, b.bed) || collator.compare(a.patient.name, b.patient.name));
        const rooms = new Map();
        for (const entry of sorted) {
            if (!rooms.has(entry.room)) rooms.set(entry.room, []);
            rooms.get(entry.room).push(entry);
        }
        current.fields = [...rooms.values()].flatMap(group => {
            const body = table.createTBody();
            return group.map(({ patient, bed }, index) => {
                const row = saved.get(patient.id);
                const tr = body.insertRow();
                if (index === 0) {
                    const room = document.createElement('th');
                    room.className = 'ward-room';
                    room.scope = 'rowgroup';
                    room.rowSpan = group.length;
                    room.textContent = patient.room || 'Без палаты';
                    tr.append(room);
                }
                tr.insertCell().textContent = bed || '—';
                const cell = tr.insertCell();
                const mark = dayCareMark();
                const name = document.createElement('span');
                name.textContent = patient.name;
                cell.append(name);
                const value = slot => row?.[slot] == null ? '' : core.format(row[slot]);
                const recordedDayCare = useCurrentDepartment ? patient.dayCare ?? row?.dayCare : row?.dayCare ?? patient.dayCare;
                const field = { patient,
                    fixedProfile: recordedDayCare === true,
                    profile: profileCell(tr, patient, recordedDayCare === true ? 'dayCare' : row?.profile ?? carriedProfiles[patient.id]),
                    evening: inputCell(tr, patient.name + ' · вечер', value('evening'), 'evening', patient.id),
                    morning: inputCell(tr, patient.name + ' · утро', value('morning'), 'morning', patient.id),
                    mode: inputCell(tr, patient.name + ' · режим', row?.mode || '', 'mode'),
                    urine: inputCell(tr, patient.name + ' · суточный объём мочи, мл', row?.urine ?? '', 'urine') };
                field.dayCare = () => recordedDayCare ?? (field.profile.value === 'dayCare' ? true : undefined);
                const syncDayCare = () => {
                    const selected = field.dayCare() === true;
                    if (selected) name.before(mark);
                    else mark.remove();
                };
                field.profile.addEventListener('change', syncDayCare);
                syncDayCare();
                const openDetails = (view, preview) => {
                    const { id, name, room, age, admission, agent, cardId } = patient;
                    void call('open-ward-card', { view, date: current.date, row: { id, name, room, age, admission, agent, cardId,
                        evening: preview ? field.evening.value : '',
                        morning: preview ? field.morning.value : '' } }).catch(error => status(error.message, true));
                };
                const patientActions = document.createElement('span');
                patientActions.className = 'ward-patient-actions';
                for (const [view, label, title] of [
                    ['chart', 'График', 'График температуры'],
                    ['register', 'ЛР', 'Лист регистрации показателей жизненно важных функций']
                ]) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'open-chart';
                    button.textContent = label;
                    button.title = title;
                    button.setAttribute('aria-label', title + ' · ' + patient.name);
                    button.onclick = () => openDetails(view, view === 'chart' && (changed || current.pending));
                    patientActions.append(button);
                }
                cell.append(' ', patientActions);
                cell.append(' ', placementButton(patient));
                return field;
            });
        });
        $('ward-title').textContent = 'Пост ' + current.post + ' · ' + displayDate(current.date);
        $('evening-label').textContent = 'Вечер ' + displayDate(core.offset(current.date, -1));
        $('morning-label').textContent = 'Утро ' + displayDate(current.date);
        $('print').disabled = false;
        $('ward-sheet').hidden = false;
    }

    function sameFolder(local) {
        return !local.path || local.path.toLowerCase() === (config.options.path || '').toLowerCase();
    }

    async function legacyRoomNine(date) {
        const scope = 'temperature-ward:' + config.origin + ':2:' + date;
        const [{ [scope]: local }, remote] = await Promise.all([
            chrome.storage.local.get(scope),
            call('read', { post: 2, date }).catch(() => undefined)
        ]);
        if (local?.pending && sameFolder(local)) return local.rows.filter(core.isRoomNine);
        const copy = remote ? remote.sheet : local && sameFolder(local) ? local : null;
        return (copy?.rows || []).filter(core.isRoomNine);
    }

    async function loadWard() {
        ensureSaved();
        const post = Number($('post').value);
        const date = $('date').value;
        if (!/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(date)) throw new Error('Выберите дату утренней сдачи.');
        status('Загружаю ведомость и список пациентов из БАРСа…');
        const scope = 'temperature-ward:' + config.origin + ':' + post + ':' + date;
        const { [scope]: local } = await chrome.storage.local.get(scope);
        let remote, remoteLayout, remoteError, patients, rosterError, legacy = [];
        await Promise.all([
            call('read', { post, date }).then(value => { remote = value.sheet; remoteLayout = value; }, error => { remoteError = error; }),
            call('roster').then(value => { patients = value.patients; }, error => { rosterError = error; }),
            post === 1 && legacyRoomNine(date).then(rows => { legacy = rows; })
        ]);
        if (!patients && !remote && !local && !legacy.length) throw rosterError;
        const pending = local?.pending && sameFolder(local);
        const copy = pending ? local : remote || (remoteError && local);
        let layout = remoteLayout?.placements || (local && sameFolder(local) ? local.placements : []) || [];
        if (remoteError || remoteLayout?.layoutUnavailable) {
            const yesterday = core.offset(date,-1);
            const copies = await Promise.all([1,2,3].map(async station=>{
                const key = 'temperature-ward:' + config.origin + ':' + station + ':' + yesterday;
                const cached = (await chrome.storage.local.get(key).catch(()=>({})))[key];
                return cached?.date === yesterday && cached.post === station &&
                    (cached.path || '').toLowerCase() === (config.options.path || '').toLowerCase() ? cached : null;
            }));
            layout = core.wardLayout(date,[...copies,copy],layout);
        }
        const placements = new Map(layout.map(placement => [placement.id, placement]));
        let inherited = 0;
        patients = patients?.map(patient => {
            const placement = placements.get(patient.id);
            if (!core.matchingPlacement(patient,placement)) {
                placements.delete(patient.id);
                return patient;
            }
            if (placement.fromDate && placement.fromDate !== date && placement.post === post) inherited++;
            return { ...patient, room: placement.room, bed: placement.bed };
        });
        const filtered = patients?.filter(patient => core.station(patient.room) === post);
        const unassigned = patients?.filter(patient => !core.station(patient.room)) || [];
        const previous = copy?.rows || [];
        const keptInArchive = row => (post === 2 && core.isRoomNine(row)) ||
            (post === 3 && core.isOutsideDepartment(row));
        const retained = previous.filter(keptInArchive);
        const ownIds = new Set(previous.map(row => row.id));
        const savedRows = [...previous.filter(row => !keptInArchive(row) && (placements.get(row.id)?.post ?? post) === post),
            ...legacy.filter(row => !ownIds.has(row.id) && (placements.get(row.id)?.post ?? post) === post)];
        current = { post, date, scope, base: pending ? local.base : copy?.revision || null,
            localId: local?.localId || null, pending: pending ? local : null,
            wardMoves: remoteLayout?.wardMoves === true,
            wardUnassign: remoteLayout?.wardUnassign === true,
            layoutRevision: remoteLayout?.layoutRevision ?? null, placements: [...placements.values()],
            retained,
            roomNineOverrides: new Set(post === 1 ? savedRows.filter(core.isRoomNine).map(row => row.id) : []),
            fields: [] };
        const localNames = new Map(local?.rows.map(row => [row.id, row.name]));
        renderWard(filtered || [], savedRows.map(row => ({ ...row, name: row.name || localNames.get(row.id) })),
            remoteLayout?.profiles || {});
        renderOtherPosts(patients || [], post);
        $('unassigned').hidden = !unassigned.length;
        $('unassigned-title').textContent = 'Без палаты / пост не определён · ' + unassigned.length;
        $('unassigned-list').replaceChildren(...unassigned.map(patient => {
            const item = document.createElement('li');
            if (patient.dayCare) item.append(dayCareMark());
            item.append(patient.name + (patient.room ? ' · палата ' + patient.room : ' · без палаты'),
                ' ', placementButton(patient));
            return item;
        }));
        $('conflict').hidden = true;
        if (local?.pending && !sameFolder(local)) {
            current.foreignCopy = true;
            status('Есть неотправленная локальная копия для другой сетевой папки. Верните прежний путь, чтобы открыть её.', true);
        } else if (pending) {
            if (remote && remote.revision !== local.base && remote.revision !== local.localId) {
                showConflict(local, remote);
            } else {
                status('Открыта неотправленная локальная копия. Нажмите «Сохранить», чтобы повторить отправку.', true);
            }
        } else if (remoteError || rosterError) {
            status([remoteError && 'Сетевая копия недоступна. ' + remoteError.message,
                rosterError && 'Список БАРСа недоступен. Показаны сохранённые строки.'].filter(Boolean).join(' '), true);
        } else {
            const notice = remoteLayout?.layoutUnavailable ? ' Не удалось проверить предыдущую ведомость в общей папке. Проверьте палаты.' : '';
            status('Пациентов в ведомости: ' + current.fields.length + '.' +
                (inherited ? ' Размещение за ' + displayDate(core.offset(date,-1)) + ' учтено для ' + inherited + '.' : '') + notice, !!notice);
        }
    }

    function showConflict(draft, remote) {
        const remoteRows = new Map(remote.rows.map(row => [row.id, row]));
        const localRows = new Map(draft.rows.map(row => [row.id, row]));
        const describe = row => [profiles[row?.profile] || '—', core.format(row?.evening), core.format(row?.morning), row?.mode || '—',
            row?.urine == null ? '—' : row.urine + ' мл'].join(' / ');
        $('differences').replaceChildren();
        for (const id of new Set([...remoteRows.keys(), ...localRows.keys()])) {
            const local = localRows.get(id), network = remoteRows.get(id);
            if (describe(local) === describe(network)) continue;
            const tr = $('differences').insertRow();
            for (const value of [local?.name || 'Госпитализация ' + id, describe(local), describe(network)]) {
                tr.insertCell().textContent = value;
            }
        }
        $('conflict').hidden = false;
        $('conflict').open = true;
        current.conflict = { draft, remote };
        status('Сетевая ведомость изменилась. Сверьте версии. Локальные значения сохранены на этом компьютере.', true);
    }

    async function useNetwork() {
        ensureSaved();
        if (!current?.conflict) return;
        const { draft, remote } = current.conflict;
        const { scope } = current;
        await navigator.locks.request(scope, async () => {
            const { [scope]: last } = await chrome.storage.local.get(scope);
            if (last?.localId !== draft.localId) throw new Error('Локальная версия уже изменилась в другом окне.');
            const localId = crypto.randomUUID();
            const names = new Map(draft.rows.map(row => [row.id, row.name]));
            await chrome.storage.local.set({
                [scope + ':archive:' + draft.localId]: draft,
                [scope]: { ...remote, localId, path: draft.path, pending: false, placements: current.placements,
                    rows: remote.rows.map(row => ({ ...row, name: names.get(row.id) })) }
            });
        });
        await loadWard();
    }

    function readRows() {
        let invalid;
        const rows = current.fields.map(({ patient, profile, evening, morning, mode, urine, dayCare }) => {
            const values = [evening, morning].map(input => {
                const value = core.parseWardTemperature(input.value);
                if (Number.isNaN(value)) {
                    input.setAttribute('aria-invalid', 'true');
                    invalid ||= input;
                } else if (value != null) {
                    const formatted = core.format(value);
                    if (input.value !== formatted) {
                        input.value = formatted;
                        input.dispatchEvent(new Event('input'));
                    }
                }
                return value;
            });
            const urineVolume = core.parseUrine(urine.value);
            if (Number.isNaN(urineVolume)) {
                urine.setAttribute('aria-invalid', 'true');
                invalid ||= urine;
            }
            const dayStation = dayCare();
            return { id: patient.id, caseId: patient.caseId || '', cardId: patient.cardId || '',
                name: patient.name, room: patient.room, bed: patient.bed,
                ...(profile.hasAttribute('data-profile-assigned') ? { profile: profile.value } : {}),
                ...(dayStation == null ? {} : { dayCare: dayStation }),
                evening: values[0], morning: values[1], mode: mode.value.trim(), urine: urineVolume };
        });
        if (invalid) {
            invalid.focus();
            if (invalid.closest('.ward-urine')) throw new Error('Укажите суточный объём мочи целым числом в миллилитрах.');
            if (core.wardTemperatureOutOfRange(invalid.value)) throw new Error(rangeNotice);
            throw new Error('Введите температуру в формате 00,0.');
        }
        return rows;
    }

    async function save() {
        if (!current) return;
        if (current.foreignCopy) throw new Error('Верните прежнюю сетевую папку и откройте ведомость заново.');
        const { scope, post, date, base } = current;
        const formRows = readRows();
        if (!current.fields.length) throw new Error('В ведомости нет пациентов.');
        const placed = new Set(current.placements.map(placement => placement.id));
        const hasValues = row => row.evening != null || row.morning != null || row.mode || row.urine != null ||
            row.profile != null || row.dayCare === true || placed.has(row.id);
        const retained = new Map(current.retained.map(row => [row.id, row]));
        for (const row of formRows) if (hasValues(row)) retained.delete(row.id);
        const rows = [...formRows.filter(row => !retained.has(row.id)), ...retained.values()];
        const localId = !changed && current.pending ? current.pending.localId : crypto.randomUUID();
        const draft = { post, date, base, localId, path: config.options.path, rows, pending: true, placements: current.placements,
            savedAt: new Date().toISOString() };
        await navigator.locks.request(scope, async () => {
            const { [scope]: last } = await chrome.storage.local.get(scope);
            if ((last?.localId || null) !== current.localId) {
                throw new Error('Ведомость изменена в другом окне. Сохраните введённые значения отдельно и откройте её заново.');
            }
            await chrome.storage.local.set({ [scope]: draft });
            current.localId = localId;
            current.pending = draft;
            current.retained = [...retained.values()];
            if (post === 1) {
                for (const row of rows) if (core.isRoomNine(row) && hasValues(row)) current.roomNineOverrides.add(row.id);
            }
            changed = false;
            // An assigned bed is part of the shared roster even before measurements are entered.
            if (!config.options.path) {
                status('Сохранено на этом компьютере. Укажите общую папку для отправки.', true);
                return;
            }
            const shared = rows.filter(row => core.station(row.room) === post || hasValues(row) || current.roomNineOverrides.has(row.id))
                .map(({ name, ...row }) => row);
            try {
                const result = await call('write', { post, date, base, revision: localId, rows: shared });
                await chrome.storage.local.set({ [scope]: { ...draft, revision: result.sheet.revision, pending: false } });
                current.base = result.sheet.revision;
                current.pending = null;
                current.conflict = null;
                $('conflict').hidden = true;
                status('Сохранено в общей папке. Локальная копия сохранена на этом компьютере.');
            } catch (error) {
                status('Сохранено на этом компьютере. В общую папку не отправлено. ' + error.message, true);
                const latest = await call('read', { post, date }).catch(() => null);
                if (latest?.sheet && latest.sheet.revision !== base && latest.sheet.revision !== localId) {
                    showConflict(draft, latest.sheet);
                }
            }
        });
    }

    function renderChart(days, urineByDay) {
        if (!days.size) return;
        const ordered = [...days.keys()].sort();
        let portion = [];
        function append(date, values) {
            portion.push([date, values]);
            if (portion.length === 10) {
                drawChartPage(portion, urineByDay);
                portion = [];
            }
        }
        let previous;
        for (const date of ordered) {
            if (previous && core.offset(previous, 10) >= date) {
                for (let missing = core.offset(previous, 1); missing < date; missing = core.offset(missing, 1)) {
                    append(missing, {});
                }
            } else if (portion.length) {
                drawChartPage(portion, urineByDay);
                portion = [];
            }
            append(date, days.get(date));
            previous = date;
        }
        if (portion.length) drawChartPage(portion, urineByDay);
    }

    function drawChartPage(series, urineByDay) {
        const canvas = document.createElement('canvas');
        const columnWidth = 55, left = 155, header = 58, chartHeight = 265;
        const width = left + series.length * columnWidth;
        const urineLabel = 'Суточный объём мочи, мл';
        const details = ['Дыхание', 'Вес', 'Выпито жидкости', urineLabel, 'Стул', 'Ванна'];
        const detailHeight = 20;
        const urineTop = header + chartHeight + details.indexOf(urineLabel) * detailHeight;
        canvas.width = 720;
        canvas.height = header + chartHeight + details.length * detailHeight + 1;
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'График температуры с красной линией на уровне 37 °C. Числовые значения приведены в таблице ниже.');
        $('chart').append(canvas);
        const context = canvas.getContext('2d');
        const values = series.flatMap(([, value]) => Object.values(value));
        const top = Math.max(41, Math.ceil(Math.max(...values)));
        const bottom = Math.min(35, Math.floor(Math.min(...values)));
        const y = value => header + (top - value) * (chartHeight - 8) / (top - bottom) + 4;
        const x = (index, slot) => left + (index + (slot === 'evening' ? .75 : .25)) * columnWidth;
        const line = (fromX, fromY, toX, toY, color = '#90999a') => {
            context.strokeStyle = color;
            context.beginPath();
            context.moveTo(fromX, fromY);
            context.lineTo(toX, toY);
            context.stroke();
        };
        context.font = '11px Arial';
        context.fillStyle = '#202a2c';
        const temperatureScale = { 41: [140, 200], 40: [120, 175], 39: [100, 150],
            38: [90, 125], 37: [80, 100], 36: [70, 75], 35: [60, 50] };
        for (const [label, x, y] of [['Дата', 6, 13], ['День болезни', 6, 27],
            ['День пребывания в стационаре', 6, 41], ['П', 20, 54], ['АД', 67, 54], ['Т', 115, 54]]) {
            context.fillText(label, x, y);
        }
        for (const row of [0, 15, 29, 43, header, header + chartHeight]) line(0, row + .5, width, row + .5);
        for (const x of [0, 49, 101, left]) line(x + .5, x === 0 || x === left ? 0 : 43, x + .5, header + chartHeight);
        for (let degree = top; degree >= bottom; degree--) {
            line(0, y(degree), width, y(degree), '#b9c0c2');
            context.fillText(degree + ' °C', 111, y(degree) + 12);
            const scale = temperatureScale[degree];
            if (scale) {
                context.fillText(scale[0], 15, y(degree) + 12);
                context.fillText(scale[1], 65, y(degree) + 12);
            }
        }
        details.forEach((label, index) => {
            const yy = header + chartHeight + index * detailHeight;
            context.fillText(label, 6, yy + 14);
            line(0, yy + detailHeight + .5, width, yy + detailHeight + .5);
        });
        line(.5, header + chartHeight, .5, canvas.height);
        line(width + .5, 0, width + .5, canvas.height);
        series.forEach(([date], index) => {
            const start = left + index * columnWidth;
            const middle = start + columnWidth / 2;
            line(start + .5, 0, start + .5, canvas.height);
            line(middle, 43, middle, urineTop, '#cad1d2');
            line(middle, urineTop + detailHeight, middle, canvas.height, '#cad1d2');
            context.fillText(displayDate(date).slice(0, 5), start + 12, 13);
            context.fillText('У', x(index, 'morning') - 4, 54);
            context.fillText('В', x(index, 'evening') - 4, 54);
        });
        context.save();
        context.textAlign = 'center';
        series.forEach(([date], index) => {
            const urine = urineByDay.get(date);
            if (urine != null) context.fillText(String(urine), left + (index + .5) * columnWidth, urineTop + 14);
        });
        context.restore();
        context.save();
        context.lineWidth = 1.5;
        line(left, y(37), width, y(37), '#b71c1c');
        context.restore();
        let previous;
        series.forEach(([date, slots], index) => {
            for (const slot of ['morning', 'evening']) {
                const px = x(index, slot);
                const value = slots[slot];
                if (value == null) { previous = null; continue; }
                const py = y(value);
                if (previous && (previous.date === date || core.offset(previous.date, 1) === date)) {
                    line(previous.x, previous.y, px, py, '#1f6270');
                }
                context.fillStyle = '#1f6270';
                context.beginPath();
                context.arc(px, py, 3.4, 0, Math.PI * 2);
                context.fill();
                previous = { x: px, y: py, date };
            }
        });
    }

    function renderVitalsRegister(card, measurements) {
        const container = $('vitals-register');
        container.replaceChildren();
        const columnsPerPage = 18;
        const rows = [
            ['Сутки пребывания в стационаре, дневном стационаре', measurement => measurement.day],
            ['Дата', measurement => {
                const date = document.createElement('time');
                date.dateTime = measurement.date;
                const [day, month, year] = displayDate(measurement.date).split('.');
                date.append(day + '.' + month + '.', document.createElement('br'), year);
                return date;
            }],
            ['Время', measurement => measurement.time],
            // The supplied intervals omit exactly 41.0. Record it in the temperature row.
            ['Температура тела, (°С)', ({ value }) => value === 41 ? core.format(value) : '', true],
            ['выше 41', ({ value }) => value > 41 ? core.format(value) : '', true],
            ...[40, 39, 38, 37, 36, 35].map(lower => [
                lower + '–' + lower + ',9',
                ({ value }) => value >= lower && value < lower + 1 ? core.format(value) : '', true
            ]),
            ['ниже 35', ({ value }) => value < 35 ? core.format(value) : '', true],
            ['Частота дыхания'], ['SpO2, %'], ['Масса тела (кг)'], ['Выпито жидкости (мл)'],
            ['Введено жидкостей (в мл) парентерально'],
            ['Суточный объем мочи (мл)', measurement => measurement.urine ?? '', true],
            ['Стул']
        ];
        const age = /^\d{1,3}$/.test(String(card.age ?? '').trim()) ? String(card.age).trim() : '';
        const height = String(card.height ?? '').replace('.', ',');
        const field = value => {
            const span = document.createElement('span');
            span.className = 'vitals-field';
            span.textContent = value || '\u00a0';
            return span;
        };
        for (let first = 0; first < Math.max(1, measurements.length); first += columnsPerPage) {
            const page = document.createElement('section');
            page.className = 'vitals-page';
            const title = document.createElement('h2');
            title.textContent = 'ЛИСТ РЕГИСТРАЦИИ ПОКАЗАТЕЛЕЙ ЖИЗНЕННО ВАЖНЫХ ФУНКЦИЙ ОРГАНИЗМА';
            const details = document.createElement('p');
            details.append('Фамилия, имя, отчество (при наличии) ', field(card.name),
                ', возраст ', field(age), ', рост пациента, см ', field(height));
            const table = document.createElement('table');
            const columnGroup = document.createElement('colgroup');
            columnGroup.append(document.createElement('col'));
            const measurementColumns = document.createElement('col');
            measurementColumns.span = columnsPerPage;
            columnGroup.append(measurementColumns);
            table.append(columnGroup);
            const body = table.createTBody();
            for (const [label, valueFor, bold] of rows) {
                const row = body.insertRow();
                const heading = document.createElement('th');
                heading.scope = 'row';
                heading.textContent = label;
                row.append(heading);
                for (let column = 0; column < columnsPerPage; column++) {
                    const cell = row.insertCell();
                    const measurement = measurements[first + column];
                    if (!measurement || !valueFor) continue;
                    const value = valueFor(measurement);
                    if (value === '') continue;
                    if (bold) {
                        const strong = document.createElement('strong');
                        strong.textContent = value;
                        cell.append(strong);
                    } else {
                        cell.append(value);
                    }
                }
            }
            page.append(title, details, table);
            container.append(page);
        }
    }

    async function showCard(token) {
        const card = await call('card', { token });
        const registerView = query.get('view') === 'register';
        const switchView = $('switch-card-view');
        switchView.elements.namedItem('card').value = token;
        if (registerView) {
            switchView.elements.namedItem('view').disabled = true;
            switchView.querySelector('button').textContent = 'Температурный график №004/у';
        }
        switchView.hidden = false;
        const measurements = core.registerMeasurements(card.recordedEntries || [], card.admission, card.recordedUrine);
        const printVitals = $('print-vitals');
        printVitals.hidden = false;
        printVitals.disabled = !measurements.length;
        const noMeasurements = 'В общей папке нет сохранённых замеров для этого пациента.';
        if (!measurements.length) printVitals.title = noMeasurements;
        printVitals.onclick = () => {
            if (!measurements.length) return;
            if (!registerView) renderVitalsRegister(card, measurements);
            document.body.classList.add('print-vitals-register');
            window.print();
        };
        if (registerView) {
            document.title = 'Лист регистрации · БАРСук';
            $('page-title').textContent = 'Лист регистрации';
            $('print').hidden = true;
            renderVitalsRegister(card, measurements);
            document.body.classList.add('view-vitals-register', 'print-vitals-register');
            const notice = card.warning || (!measurements.length && noMeasurements);
            if (notice) status(notice, Boolean(card.warning));
            else $('status').hidden = true;
            return;
        }
        document.body.classList.add('print-temperature-graph');
        const days = new Map();
        $('patient-name').textContent = card.name;
        $('patient-reference').textContent = [card.number && 'Номер ИБ ' + card.number,
            card.room && 'Палата ' + card.room].filter(Boolean).join(' · ');
        $('individual').hidden = false;
        for (const entry of card.entries) {
            if (!days.has(entry.date)) days.set(entry.date, {});
            days.get(entry.date)[entry.slot] = entry.value;
        }
        const urineByDay = new Map((card.recordedUrine || []).map(({ date, value }) => [date, value]));
        for (const date of urineByDay.keys()) {
            if (!days.has(date)) days.set(date, {});
        }
        for (const date of [...days.keys()].sort()) {
            const { morning, evening } = days.get(date);
            const row = $('history').insertRow();
            for (const value of [displayDate(date), core.format(morning), core.format(evening), urineByDay.get(date) ?? '—']) {
                row.insertCell().textContent = value;
            }
        }
        renderChart(days, urineByDay);
        $('print').disabled = !days.size;
        let summary = 'Замеры в общей папке не найдены.';
        if (card.entries.length) summary = 'У — утро, В — вечер.';
        else if (urineByDay.size) summary = 'Температурных замеров нет. Показан суточный объём мочи.';
        else if (measurements.length) summary = 'Температурных замеров нет. Доступна печать листа регистрации.';
        status([
            summary,
            card.local && 'График включает данные из открытой ведомости.',
            card.warning
        ].filter(Boolean).join(' '), Boolean(card.warning));
    }

    function renderExchangeSettings() {
        const { path, paths = [], departments = [] } = config.options;
        const history = $('path-history');
        $('path').value = path;
        history.replaceChildren(new Option('Выберите папку', ''), ...paths.map(value => new Option(value, value)));
        history.value = path;
        $('path-history-label').hidden = !paths.length;
        $('departments').value = departments.join(', ');
    }

    async function start() {
        const token = query.get('card');
        if (token) return showCard(token);
        $('ward').hidden = false;
        $('measurement-hint').append(' Диапазон ввода ' + temperatureRange + '.');
        $('date').value = core.day();
        $('open-movement').onclick = () => {
            if (busy) return;
            if (changed || current?.pending) {
                status('Сначала сохраните температурный лист в общую папку. Журнал использует сохранённые данные.', true);
                return;
            }
            const params = new URLSearchParams({ tab: tabId, post: $('post').value });
            if ($('date').value) params.set('date', $('date').value);
            window.open(chrome.runtime.getURL('patient-movement.html') + '?' + params, '_blank', 'noopener');
        };
        config = await call('settings');
        renderExchangeSettings();
        $('path-history').onchange = () => {
            if ($('path-history').value) $('path').value = $('path-history').value;
        };
        $('path').oninput = () => { $('path-history').value = $('path').value; };
        $('threshold').value = config.options.threshold ?? '';
        syncOverlayControl();
        $('load').onclick = () => action(loadWard);
        $('placement-cancel').onclick = () => $('placement-dialog').close();
        $('placement-dialog').oncancel = event => { if (busy) event.preventDefault(); };
        $('fill-defaults').onclick = fillDefaultTemperatures;
        $('show-map').onclick = () => action(toggleMap);
        $('refresh-map').onclick = () => action(refreshMap);
        $('date').onchange = () => { if (mapOpen) void action(refreshMap); };
        $('save').onclick = () => action(save);
        $('use-network').onclick = () => action(useNetwork);
        $('settings').onclick = () => action(async () => {
            ensureSaved();
            await call('configure', { path: $('path').value, threshold: $('threshold').value, departments: $('departments').value });
            const next = await call('settings');
            if (config.options.path !== next.options.path || (config.options.departments || []).join(',') !== (next.options.departments || []).join(',')) {
                current = null;
                $('ward-sheet').hidden = true;
                $('print').disabled = true;
            }
            config = next;
            renderExchangeSettings();
            if (mapOpen) await refreshMap();
            else status('Настройки сохранены.');
        });
        $('check').onclick = () => action(async () => {
            const result = await call('probe');
            if (result.schema !== 2) throw new Error('Папка доступна для чтения. Для сохранения ведомости обновите компонент обмена Windows.');
            status('Общая папка доступна для чтения. Запись проверяется при сохранении ведомости.');
        });
        $('enable').onchange = () => {
            const enabled = $('enable').checked;
            return action(async () => {
                if (enabled && !await chrome.permissions.request({ origins: [config.overlay.match] })) {
                    throw new Error('Доступ к сайту БАРСа не предоставлен.');
                }
                config.overlay.enabled = (await call('set-overlay', { enabled })).enabled;
                status(enabled ? 'Показ температуры в БАРСе включён.' : 'Показ температуры в БАРСе выключен.');
            });
        };
        chrome.storage.onChanged?.addListener(changes => {
            const change = changes['temperature-overlay:' + config.origin];
            if (!change) return;
            config.overlay.enabled = change.newValue === true;
            syncOverlayControl();
        });
        status('Выберите пост и откройте ведомость. Сетевая папка задаётся в настройках обмена.');
    }

    $('print').onclick = () => {
        if (current) {
            try { readRows(); } catch (error) { status(error.message, true); return; }
        }
        document.body.classList.remove('print-vitals-register');
        window.print();
    };
    window.addEventListener('afterprint', () => {
        if (!document.body.classList.contains('view-vitals-register')) document.body.classList.remove('print-vitals-register');
    });
    window.addEventListener('beforeunload', event => {
        if (!changed) return;
        event.preventDefault();
        event.returnValue = '';
    });
    start().catch(error => status(error.message, true));
})();
