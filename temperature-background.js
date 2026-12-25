(() => {
    'use strict';
    const core = globalThis.FillBARSTemperatureCore;
    const kind = 'fillbars-temperature';
    const extensionPage = chrome.runtime.getURL('temperature.html');
    const movementPage = chrome.runtime.getURL('patient-movement.html');
    const popupPage = chrome.runtime.getURL('popup.html');
    const settingsKey = origin => 'temperature-settings:' + origin;
    const overlayKey = origin => 'temperature-overlay:' + origin;
    const natives = 'ru.fillbars.temperature';
    const defaultDepartments = ['Хирургическое отделение №2 Амурск)', 'Хирургическое отделение №2 ДН СТАЦ Амурск'];

    function barsOrigin(value) {
        try {
            const url = new URL(value);
            return /^https?:$/.test(url.protocol) ? url.origin : '';
        } catch {
            return '';
        }
    }

    function matchPattern(origin) {
        const url = new URL(origin);
        return url.protocol + '//' + url.hostname + '/*';
    }

    function overlayScriptId(match) {
        return 'temperature-' + [...new TextEncoder().encode(match)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }

    async function overlayPreference(origin) {
        const key = overlayKey(origin);
        return (await chrome.storage.local.get(key))[key];
    }

    async function overlaySettings(origin, options) {
        const match = matchPattern(origin);
        const preference = await overlayPreference(origin);
        const enabled = preference ?? ((await chrome.scripting.getRegisteredContentScripts({ ids: [overlayScriptId(match)] })).length > 0);
        return { match, enabled, hasPath: Boolean(options.path) };
    }

    async function settings(origin) {
        const key = settingsKey(origin);
        const saved = (await chrome.storage.local.get(key))[key] || { path: '', threshold: null };
        return { ...saved, paths: savedPaths(saved.path, saved.paths),
            departments: Array.isArray(saved.departments) ? saved.departments : defaultDepartments };
    }

    async function movementWard(origin, options, tabId, date, post, zone, previousRevision) {
        const previousDate = core.offset(date, -1);
        const read = date => readWard(origin, options, date, post);
        const dates = globalThis.FillBARSPatientMovement.shiftDates(zone);
        const roster = date === dates.today || date === dates.current
            ? capture(tabId, null, 'roster', options.departments).then(lists => lists.length === 1 ? lists[0] : null, () => null)
            : null;
        const [previous, current, live, prior] = await Promise.all([
            read(previousDate).catch(() => null), read(date), roster,
            previousRevision ? sendNative(origin, options, { op:'movement-post-read', date:previousDate, post }) : null
        ]);
        if (previousRevision && prior?.day?.revision !== previousRevision) {
            throw new Error('Вчерашний отчёт изменился. Откройте сутки заново.');
        }
        const snapshot = async (result, date, patients) => {
            if (!result || (!result.sheet && !patients)) return null;
            const key = 'temperature-ward:' + origin + ':' + post + ':' + date;
            const copy = (await chrome.storage.local.get(key).catch(() => ({})))[key];
            const names = new Map((copy?.path?.toLowerCase() === options.path.toLowerCase() ? copy.rows || [] : [])
                .map(row => [row.id, row.name]));
            const saved = new Map((result.sheet?.rows || []).map(row => [row.id, row]));
            const placements = new Map((result.placements || []).map(row => [row.id, row]));
            // Only a matching revision can complete the shared sheet with locally saved blank rows.
            if (!patients && copy?.revision && !copy.pending && copy.revision === result.sheet?.revision &&
                copy.path?.toLowerCase() === options.path.toLowerCase()) {
                for (const row of copy.rows || []) if (!saved.has(row.id)) saved.set(row.id, row);
            }
            return rowsForPost(patients, saved, names, placements, result.profiles, post);
        };
        const liveUsesPrevious = live && previous && dates.today === previousDate;
        const sheet = await snapshot(current, date, null);
        return {
            previous: await snapshot(previous, previousDate, null),
            current: await snapshot(liveUsesPrevious ? previous : current, liveUsesPrevious ? previousDate : date, live),
            live: live !== null,
            ...(sheet ? { sheet } : {}),
            ...(!previous ? { previousUnavailable:true } : {}),
            ...(prior?.day?.confirmed && prior.day.data.counts ? { previousCounts:prior.day.data.counts } : {})
        };
    }

    function rowsForPost(patients, saved, names, placements, profiles, post) {
        return Array.from(patients || saved.values()).flatMap(row => {
            const placement = placements.get(row.id);
            if ((core.matchingPlacement(row,placement) ? placement.post : core.station(row.room)) !== post) return [];
            const recorded = saved.get(row.id);
            return [{
                id: row.id,
                name: row.name || names.get(row.id) || '',
                profile: (recorded?.dayCare ?? row.dayCare) ? 'dayCare' : recorded?.profile ?? profiles?.[row.id] ?? ''
            }];
        });
    }

    function savedPaths(current, history) {
        const paths = new Map();
        for (const path of [current, ...(Array.isArray(history) ? history : [])]) {
            if (typeof path !== 'string' || !path) continue;
            const key = path.toLowerCase();
            if (!paths.has(key)) paths.set(key, path);
        }
        return [...paths.values()];
    }

    async function readWard(origin, options, date, post) {
        const result = await sendNative(origin, options, { op:'read', date, post });
        if (!result.wardMoves) return result;
        // The installed Windows host already supports a two-day, all-post snapshot.
        // Keep the requested sheet from the revision-checked read above.
        const snapshot = await sendNative(origin,options,{op:'summary',date:core.offset(date,-1),next:date})
            .catch(()=>null);
        const sheets = (snapshot?.sheets || []).filter(sheet=>sheet.date !== date || sheet.post !== post);
        if (result.sheet) sheets.push(result.sheet);
        return {...result, placements:core.wardLayout(date,sheets,result.placements),
            layoutUnavailable:!Array.isArray(snapshot?.sheets)};
    }

    async function sendNative(origin, options, operation) {
        if (!options.path) throw new Error('Укажите общую сетевую папку в настройках.');
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(origin));
        const site = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
        let result;
        let timeout;
        try {
            result = await Promise.race([
                chrome.runtime.sendNativeMessage(natives, { ...operation, site, path: options.path }),
                new Promise(resolve => {
                    timeout = setTimeout(() => resolve({ error: 'Истекло время ожидания ответа от общей папки.' }), 12000);
                })
            ]);
        } catch {
            throw new Error('Компонент обмена Windows не отвечает. Проверьте его установку для этого браузера.');
        } finally {
            clearTimeout(timeout);
        }
        if (!result?.ok) throw new Error(result?.error || 'Общая папка недоступна.');
        return result;
    }

    async function capture(tabId, frameId, operation, parameters = null) {
        const target = frameId == null ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
        const hasPermission = await chrome.permissions.contains({ origins: [matchPattern((await chrome.tabs.get(tabId)).url)] });
        const fileTarget = hasPermission ? target : { tabId };
        const files = ['targets', 'historyTargets', 'registrationPatient'].includes(operation)
            ? ['kidney-bars-adapter.js', 'temperature-bars.js'] : ['temperature-bars.js'];
        await chrome.scripting.executeScript({ target: fileTarget, world: 'MAIN', files });
        const frames = await chrome.scripting.executeScript({
            target: fileTarget, world: 'MAIN', args: [operation, parameters],
            func: async (action, parameters) => {
                try {
                    return { value: await globalThis.FillBARSTemperatureBars?.[action](parameters) };
                } catch (error) {
                    return { error: error.message };
                }
            }
        });
        const error = frames.find(frame => frame.result?.error);
        if (error) throw new Error(error.result.error);
        return frames.map(frame => frame.result?.value).filter(value => value != null);
    }

    async function register(tabId, origin) {
        const match = matchPattern(origin);
        if (!await chrome.permissions.contains({ origins: [match] })) throw new Error('Разрешите доступ к сайту БАРСа.');
        const id = overlayScriptId(match);
        if (!(await chrome.scripting.getRegisteredContentScripts({ ids: [id] })).length) {
            await chrome.scripting.registerContentScripts([{
                id, matches: [match], allFrames: true, persistAcrossSessions: true,
                js: ['temperature-bridge.js']
            }]);
        }
        await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['temperature-bridge.js'] });
    }

    const summaryCache = new Map();
    const historyCache = new Map();
    async function summary(origin, options) {
        const date = core.day();
        const key = [origin, options.path, date].join('|');
        const now = Date.now();
        const cached = summaryCache.get(key);
        if (cached && now - cached.time < 25000) return cached.value;
        summaryCache.clear();
        const value = sendNative(origin, options, { op: 'summary', date, next: core.offset(date, 1) });
        summaryCache.set(key, { time: now, value });
        return value;
    }

    async function recentHistory(origin, options, target) {
        const key = [origin, options.path, target.id].join('|');
        const now = Date.now();
        let cached = historyCache.get(key);
        if (!cached || now - cached.time >= 25000) {
            cached = { time: now, result: sendNative(origin, options, { op: 'history', id: target.id }) };
            if (historyCache.size >= 8) historyCache.delete(historyCache.keys().next().value);
            historyCache.set(key, cached);
        }
        try {
            const result = await cached.result;
            const today = core.day();
            const latest = core.latestEntries(result.sheets, target.id).filter(entry => entry.date <= today).slice(-2);
            return { key: target.key, id: target.id, latest };
        } catch (error) {
            if (historyCache.get(key) === cached) historyCache.delete(key);
            return { key: target.key, id: target.id, latest: [], error: error.message };
        }
    }

    async function listOverlay(origin, options, targets) {
        if (!targets.length) return { targets: [] };
        try {
            const remote = await summary(origin, options);
            const today = core.day();
            const attendance = new Map();
            for (const entry of core.latestEntries(remote.sheets)) {
                const yesterday = entry.slot === 'evening' && entry.date === core.offset(today, -1);
                if (!yesterday && entry.date !== today) continue;
                if (!attendance.has(entry.id)) attendance.set(entry.id, {});
                const slot = entry.slot === 'evening' && !yesterday ? 'tonight' : entry.slot;
                attendance.get(entry.id)[slot] = entry;
            }
            const resolve = identities(remote.sheets);
            return { checkedAt: remote.checkedAt, targets: targets.map(target => {
                const id = resolve(target);
                return { key: target.key, id, ...attendance.get(id) };
            }) };
        } catch (error) {
            return { error: error.message, targets: [] };
        }
    }

    function identities(sheets) {
        const cases = new Map();
        const records = new Map();
        for (const sheet of sheets) {
            for (const row of sheet.rows) {
                if (!records.has(row.id)) records.set(row.id, []);
                records.get(row.id).push(row);
                if (!row.caseId || !row.cardId) continue;
                const key = row.caseId + ':' + row.cardId;
                cases.set(key, cases.has(key) && cases.get(key) !== row.id ? '' : row.id);
            }
        }
        return target => {
            if (target.id) return target.id;
            const pair = target.caseId + ':' + target.cardId;
            if (cases.has(pair)) return cases.get(pair);
            // The NEW grid's generic ID needs corroboration from the saved patient or case.
            const candidates = records.get(target.listId) || [];
            const fields = ['caseId', 'cardId'].filter(field => target[field]);
            const same = row => fields.some(field => row[field] === target[field]);
            const different = row => fields.some(field => row[field] && row[field] !== target[field]);
            return candidates.some(same) && !candidates.some(different) ? target.listId : '';
        };
    }

    async function openCard(origin, details, view) {
        const token = crypto.randomUUID();
        const key = 'temperature-detail:' + token;
        await chrome.storage.session.set({ [key]: { ...details, origin } });
        try {
            const preview = view === 'register' ? '&view=register' : '';
            const tab = await chrome.tabs.create({ url: extensionPage + '?card=' + token + preview });
            cardTabs.set(tab.id, key);
        } catch (error) {
            await chrome.storage.session.remove(key);
            throw error;
        }
        return {};
    }

    const cardTabs = new Map();
    chrome.tabs.onRemoved.addListener(tabId => {
        const key = cardTabs.get(tabId);
        if (key) {
            cardTabs.delete(tabId);
            void chrome.storage.session.remove(key);
        }
    });

    async function readRegistrationPatient(card) {
        const tab = await chrome.tabs.get(card.source?.tabId).catch(() => null);
        if (barsOrigin(tab?.url) !== card.origin) return {};
        const results = await capture(tab.id, card.source.frameId, 'registrationPatient', {
            origin: card.origin, agent: card.agent, cardId: card.cardId, age: card.age
        });
        return {
            age: results.find(result => result.age)?.age,
            height: results.find(result => result.height)?.height
        };
    }

    async function handle(message, sender) {
        if (sender.id !== chrome.runtime.id) throw new Error('Недоступно.');
        const page = sender.url?.split('?')[0];
        const fromPopup = page === popupPage;
        const fromMovement = page === movementPage;
        if (fromMovement && !['roster', 'movement-read', 'movement-write', 'movement-ward'].includes(message.op)) throw new Error('Недоступно.');
        if (fromPopup && !['overlay-settings', 'set-overlay'].includes(message.op)) throw new Error('Недоступно.');
        if (page !== extensionPage && !fromPopup && !fromMovement) {
            const origin = barsOrigin(sender.url);
            const options = await settings(origin);
            if (!options.path || !origin || !sender.tab?.id) {
                return { configured: false };
            }
            const historyOnly = !(await overlaySettings(origin, options)).enabled;
            if (historyOnly && !message.hasHistory && message.op !== 'open') return { configured: false };
            const [targets = []] = await capture(sender.tab.id, sender.frameId, historyOnly ? 'historyTargets' : 'targets');
            if (message.op === 'open') {
                const target = targets.find(target => target.key === message.key);
                if (!target) throw new Error('Пациент больше не отображается в БАРСе.');
                const resolved = target.id || identities((await summary(origin, options)).sheets)(target);
                if (!resolved || resolved !== message.id) throw new Error('Не удалось сверить госпитализацию.');
                if (message.view != null && !['chart', 'register'].includes(message.view)) throw new Error('Неизвестная страница.');
                return openCard(origin, { ...target, id: resolved, source: { tabId: sender.tab.id, frameId: sender.frameId } }, message.view);
            }
            if (message.op !== 'overlay') throw new Error('Недоступно.');
            if (historyOnly) return { configured: false, targets: targets.map(({ key, id }) =>
                ({ key, id, latest: [], buttonsOnly: true })) };
            if (!targets.length) return { configured: false };
            const [list, histories] = await Promise.all([
                listOverlay(origin, options, targets.filter(target => !target.history)),
                Promise.all(targets.filter(target => target.history).map(target => recentHistory(origin, options, target)))
            ]);
            if (histories.length) {
                const [current = []] = await capture(sender.tab.id, sender.frameId, 'targets');
                const visibleHistories = new Set(current.filter(target => target.history).map(target => target.key));
                list.targets.push(...histories.filter(target => visibleHistories.has(target.key)));
            }
            return { ...list, configured: true, threshold: options.threshold };
        }

        if (message.op === 'card') {
            const key = 'temperature-detail:' + message.token;
            const card = (await chrome.storage.session.get(key))[key];
            if (!card) throw new Error('Откройте индивидуальный лист из списка БАРСа ещё раз.');
            if (sender.tab?.id) cardTabs.set(sender.tab.id, key);
            const patient = card.source ? readRegistrationPatient(card).catch(() => ({})) : {};
            let result, warning;
            try {
                result = await sendNative(card.origin, await settings(card.origin), { op: 'history', id: card.id });
            } catch (error) {
                if (!card.local) throw error;
                warning = error.message;
            }
            const sheets = [...result?.sheets || []];
            if (card.local) sheets.push(card.local);
            const personal = await patient;
            return { name: card.name, number: card.number, room: card.room, age: personal.age || card.age,
                height: personal.height, admission: card.admission,
                entries: core.latestEntries(sheets, card.id), recordedEntries: core.latestEntries(result?.sheets || [], card.id),
                recordedUrine: core.latestUrine(result?.sheets || [], card.id),
                warning, local: Boolean(card.local) };
        }
        const tab = await chrome.tabs.get(message.tabId).catch(() => null);
        const origin = barsOrigin(tab?.url);
        if (!origin) throw new Error('Сначала откройте БАРС и запустите температурный лист из его вкладки.');
        const options = await settings(origin);
        if (fromMovement && message.op === 'movement-ward') {
            const { date, post, zone } = message;
            const movement = globalThis.FillBARSPatientMovement;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || core.offset(date, 0) !== date || !movement.validPost(post)) {
                throw new Error('Выберите дату и пост.');
            }
            return movementWard(origin, options, tab.id, date, post, zone, message.previousRevision);
        }
        if (fromMovement && message.op === 'movement-read') {
            if (!(await sendNative(origin, options, { op: 'probe' })).patientMovementPosts) {
                throw new Error('Для журнала движения обновите компонент обмена Windows.');
            }
            return sendNative(origin, options, { op: 'movement-post-read', date: message.date, post: message.post });
        }
        if (fromMovement && message.op === 'movement-write') {
            const { date, post, revision, baseRevision, previousRevision, command } = message;
            const bundle = await sendNative(origin, options, { op: 'movement-post-read', date, post });
            if (bundle.day?.revision === revision) return bundle;
            if ((bundle.day?.revision ?? null) !== baseRevision || (bundle.previous?.revision ?? null) !== previousRevision) {
                throw new Error('Журнал обновлён на другом компьютере. Откройте сутки заново и проверьте последнее действие.');
            }
            const movement = globalThis.FillBARSPatientMovement.update(bundle, command);
            return sendNative(origin, options, { op: 'movement-post-write', date, post, revision, baseRevision, previousRevision, movement });
        }
        if (message.op === 'settings') return { origin, options, overlay: await overlaySettings(origin, options) };
        if (message.op === 'overlay-settings') return overlaySettings(origin, options);
        if (message.op === 'set-overlay') {
            if (typeof message.enabled !== 'boolean') throw new Error('Выберите состояние показа температуры.');
            if (message.enabled) {
                if (!options.path) throw new Error('Сначала сохраните сетевую папку в настройках температурного листа.');
                await register(tab.id, origin);
            }
            await chrome.storage.local.set({ [overlayKey(origin)]: message.enabled });
            return { enabled: message.enabled };
        }
        if (message.op === 'configure') {
            const path = String(message.path || '').trim().replace(/[\\]+$/, '');
            if (path && !/^\\\\[^\\/]+\\[^\\/]+/.test(path)) throw new Error('Введите сетевой путь вида \\\\сервер\\папка.');
            const threshold = core.parse(message.threshold);
            if (Number.isNaN(threshold)) throw new Error('Введите порог в °C с одним десятичным знаком.');
            const key = settingsKey(origin);
            await navigator.locks.request(key, async () => {
                const previous = await settings(origin);
                const departments = typeof message.departments === 'string'
                    ? [...new Set(message.departments.split(',').map(name => name.trim()).filter(Boolean))]
                    : previous.departments;
                await chrome.storage.local.set({ [key]: { path, threshold, paths: savedPaths(path, previous.paths), departments } });
            });
            summaryCache.clear();
            historyCache.clear();
            return {};
        }
        if (message.op === 'room-map') {
            const date = String(message.date || '');
            if (!/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(date)) throw new Error('Выберите дату утренней сдачи.');
            const [snapshot, knownRooms] = await Promise.all([
                sendNative(origin, options, { op: 'read-day', date }).catch(() => null),
                capture(tab.id, null, 'knownRooms').catch(() => [])
            ]);
            const sheets = snapshot?.sheets || [];
            const errors = {};
            if (!snapshot) {
                const reads = await Promise.allSettled([1, 2, 3].map(post => sendNative(origin, options, { op: 'read', date, post })));
                reads.forEach((result, index) => {
                    if (result.status === 'rejected') errors[index + 1] = result.reason.message;
                    else if (result.value.sheet) sheets.push(result.value.sheet);
                });
            }
            return {
                rooms: core.roomMap(sheets, knownRooms.flat(), options.threshold),
                errors, threshold: options.threshold
            };
        }
        if (message.op === 'open-ward-card') {
            const row = message.row || {};
            const id = core.id(row.id);
            if (!id) throw new Error('Не удалось определить госпитализацию в ведомости.');
            const name = String(row.name || '').slice(0, 200);
            const room = String(row.room || '').slice(0, 40);
            const date = String(message.date || '');
            const evening = core.parseWardTemperature(row.evening);
            const morning = core.parseWardTemperature(row.morning);
            const local = /^\d{4}-\d{2}-\d{2}$/.test(date) && (Number.isFinite(evening) || Number.isFinite(morning))
                ? { date, savedAt: new Date().toISOString(), rows: [{ id,
                    evening: Number.isFinite(evening) ? evening : null, morning: Number.isFinite(morning) ? morning : null }] }
                : null;
            const age = String(row.age ?? '').slice(0, 4);
            const admission = String(row.admission || '').slice(0, 24);
            return openCard(origin, {
                id, name, room, age, admission, local, agent: core.id(row.agent), cardId: core.id(row.cardId),
                source: { tabId: tab.id }
            }, message.view);
        }
        if (message.op === 'roster') {
            const rosters = await capture(tab.id, null, 'roster', options.departments);
            if (rosters.length !== 1) throw new Error('Откройте один список «Постовая медсестра» с выбранным отделением.');
            const patients = rosters[0];
            if (!fromMovement) return { patients };
            const { post } = message;
            const { placements } = await readWard(origin, options, core.day(), post);
            const assigned = new Map(placements.map(row => [row.id, row]));
            const available = patients.flatMap(row => {
                const place = assigned.get(row.id);
                const station = core.matchingPlacement(row,place) ? place.post : core.station(row.room);
                if (station === post) return [row];
                return !station && row.dayCare ? [{ ...row, unassigned: true }] : [];
            });
            return { patients: available };
        }
        if (message.op === 'move-ward' || message.op === 'unassign-ward') {
            const { date, post, base, revision, patient } = message;
            const result = await sendNative(origin, options, { op: message.op, date, post,
                baseRevision: base, revision, patient });
            summaryCache.clear();
            historyCache.clear();
            return result;
        }
        if (['probe', 'read', 'write'].includes(message.op)) {
            const { op, date, post, base, revision, rows } = message;
            if (op === 'read') return readWard(origin,options,date,post);
            let nativeOp = op;
            if (op === 'write') {
                const capabilities = await sendNative(origin, options, { op: 'probe' });
                if (capabilities.schema !== 2) throw new Error('Для сохранения ведомости обновите компонент обмена Windows.');
                if (!capabilities.wardProfiles && rows.some(row => row.profile != null)) {
                    throw new Error('Для сохранения профилей в общей папке обновите компонент обмена Windows.');
                }
                if (!capabilities.wardDayCare && rows.some(row => row.dayCare === true)) {
                    throw new Error('Для сохранения отметок «ДН» в общей папке обновите компонент обмена Windows.');
                }
                nativeOp = capabilities.wardProfiles ? 'write-ward-profiles' : 'write-vitals';
            }
            const result = await sendNative(origin, options, {
                op: nativeOp, date, post, baseRevision: base, revision, rows
            });
            if (op === 'write') {
                summaryCache.clear();
                historyCache.clear();
            }
            return result;
        }
        throw new Error('Неизвестное действие.');
    }

    chrome.runtime.onMessage.addListener((message, sender, respond) => {
        if (message?.type === 'fillbars-patient-metrics' && sender.id === chrome.runtime.id && sender.tab?.id) {
            const origin = barsOrigin(sender.url);
            if (origin) void settings(origin).then(options => {
                if (options.path) return chrome.scripting.executeScript({
                    target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, files: ['temperature-bridge.js']
                });
            }).catch(() => {});
            return false;
        }
        if (message?.type !== kind) return false;
        handle(message, sender).then(result => respond({ ok: true, result }),
            error => respond({ ok: false, error: error.message }));
        return true;
    });
})();
