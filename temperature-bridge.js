(() => {
    'use strict';
    if (globalThis.FillBARSTemperatureBridge) return;
    globalThis.FillBARSTemperatureBridge = true;
    const kind = 'fillbars-temperature';
    const marker = '[data-fillbars-temperature-controls]';
    const grid = '[cmptype="Grid"]:is([name="GRID_HH"], [name="gridHealingDoctor"], [name="gridDutyDoctor"], [name="gridPatsInObservation"])';
    const history = '.hosp_history_new';
    const historyFields = '[name="PAT_FIO"], [name="HH_PREF_NUMB"], [name="SIGNAL_INFO"], [name="DIET_COUNT"], [name="label_hp_meas_prescs"]';
    const targetRoot = '[data-fillbars-temperature-row]';
    const watched = grid + ', tr[cmptype="GridRow"], ' + history;
    let scheduled;
    let running = false;
    let rerun = false;
    let renderRevision = 0;
    const lowThreshold = 35;
    const temperatureSlots = [['evening', 'Вчера вечером'], ['morning', 'Сегодня утром'], ['tonight', 'Сегодня вечером']];
    const temperature = entry => entry ? String(entry.value.toFixed(1)).replace('.', ',') : '—';
    const caption = entry => entry ? entry.date.split('-').reverse().join('.') : '';

    function thermometer() {
        const ns = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(ns, 'svg');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('width', '13');
        icon.setAttribute('height', '13');
        icon.setAttribute('aria-hidden', 'true');
        icon.style.cssText = 'vertical-align:-2px;margin-right:3px';
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', 'M9 14.5V5a3 3 0 0 1 6 0v9.5a4.5 4.5 0 1 1-6 0Z M12 9v9 M17 6h3 M17 10h3');
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '1.8');
        path.setAttribute('stroke-linecap', 'round');
        icon.append(path);
        return icon;
    }

    function bindPage(button, entry, view) {
        button.disabled = !entry.id;
        if (entry.id) button.style.cursor = 'pointer';
        for (const type of ['mousedown', 'pointerdown', 'dblclick']) {
            button.addEventListener(type, event => event.stopPropagation());
        }
        button.addEventListener('click', async event => {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled || !button.isConnected) return;
            button.disabled = true;
            try {
                const reply = await chrome.runtime.sendMessage({ type: kind, op: 'open', id: entry.id, key: entry.key, view });
                if (!reply?.ok || reply.result?.configured === false) throw new Error(reply?.error || 'Проверьте настройки ведомости.');
            } catch (error) {
                if (button.isConnected) window.alert('Не удалось открыть страницу. ' + error.message);
                schedule();
            } finally {
                button.disabled = false;
            }
        });
    }

    function render(response) {
        const entries = new Map(response.targets?.map(entry => [entry.key, entry]) || []);
        const observed = new Set();
        for (const badge of document.querySelectorAll(marker)) {
            if (badge.dataset.signature && badge.closest(targetRoot)?.dataset.fillbarsTemperatureRow === badge.dataset.row) continue;
            badge.remove();
        }
        for (const row of document.querySelectorAll(targetRoot)) {
            const key = row.dataset.fillbarsTemperatureRow;
            const previous = [...row.querySelectorAll(marker)].find(node => node.closest(targetRoot) === row);
            const entry = entries.get(key);
            const cell = [...row.querySelectorAll('[data-fillbars-temperature-cell]')].find(node =>
                node.dataset.fillbarsTemperatureCell === key && node.closest(targetRoot) === row);
            if (!entry || !cell) {
                previous?.remove();
                continue;
            }
            const listGrid = row.matches('tr') && cell.closest(grid);
            if (listGrid) observed.add(listGrid);
            const inHistory = Array.isArray(entry.latest);
            const readings = inHistory ? entry.latest : temperatureSlots.map(([key]) => entry[key]);
            const alert = readings.some(reading => reading &&
                (reading.value < lowThreshold || (response.threshold != null && reading.value >= response.threshold)));
            const actions = inHistory || (listGrid && (listGrid.matches('[name="gridHealingDoctor"]') ||
                (listGrid.matches('[name="GRID_HH"]') && !!listGrid.closest('.pat_in_dep_healing_emp'))));
            const signature = JSON.stringify([entry, alert, actions]);
            if (previous?.dataset.signature === signature && previous.parentElement === cell) continue;
            previous?.remove();
            const controls = document.createElement('span');
            controls.dataset.fillbarsTemperatureControls = '';
            controls.dataset.signature = signature;
            controls.dataset.row = key;
            controls.style.cssText = 'display:inline-flex;flex-wrap:wrap;align-items:center;gap:3px;max-width:100%;vertical-align:middle';
            if (inHistory) controls.style.cssText += ';display:flex;gap:6px;margin:4px 6px 0';
            const badge = document.createElement('button');
            badge.type = 'button';
            badge.dataset.fillbarsTemperatureMark = '';
            badge.dataset.row = key;
            badge.style.cssText = 'display:inline-block;margin:2px 0;padding:1px 4px;border:0;border-radius:3px;'
                + 'font:11px/1.35 Arial,sans-serif;white-space:nowrap;'
                + (alert ? 'background:#fee2e2;color:#991b1b;font-weight:700;' : 'background:#edf2f7;color:#344256;');
            if (inHistory) {
                const last = readings.at(-1);
                badge.append(thermometer(), last ? readings.map(temperature).join('/') + ' · ' + caption(last).slice(0, 5) : '—');
            } else {
                badge.textContent = 'T ' + readings.slice(0, entry.tonight ? 3 : 2).map(temperature).join('/');
            }
            const labeled = inHistory ? readings.map(reading => [reading, reading.slot === 'morning' ? 'Утро' : 'Вечер'])
                : temperatureSlots.map(([slot, label]) => [entry[slot], label]);
            const details = labeled.flatMap(([reading, label]) => {
                if (!reading) return [];
                const level = reading.value < lowThreshold ? ' · понижена'
                    : response.threshold != null && reading.value >= response.threshold ? ' · повышена' : '';
                return [`${label} ${caption(reading)}: ${temperature(reading)} °C${level}`];
            });
            badge.title = details.join('\n') || entry.error || (entry.id ? 'Температура: нет замеров' : 'Температура: нет сопоставления');
            if (inHistory) badge.title += '\nОткрыть температурный лист';
            badge.setAttribute('aria-label', badge.title.replace(/\n/g, '. '));
            bindPage(badge, entry, 'chart');
            if (!entry.buttonsOnly) controls.append(badge);
            if (actions) {
                for (const [view, label, title] of [
                    ['chart', 'График T', 'График температуры'],
                    ['register', 'ЛР', 'Лист регистрации показателей жизненно важных функций']
                ]) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = label;
                    button.title = entry.id ? title : title + ' · не удалось сопоставить госпитализацию';
                    button.setAttribute('aria-label', button.title);
                    button.style.cssText = 'border:1px solid #99c9c1;border-radius:4px;padding:1px 5px;'
                        + 'background:#effaf7;color:#125b51;font:600 11px/1.35 Arial,sans-serif;white-space:nowrap';
                    if (inHistory) button.style.cssText += ';font-size:13px;padding:2px 9px';
                    if (!entry.id) button.style.opacity = '0.55';
                    bindPage(button, entry, view);
                    controls.append(button);
                }
            }
            cell.append(controls);
        }
        const activeGrid = observed.values().next().value || ((response.checkedAt || response.error) &&
            [...document.querySelectorAll(grid)].find(element =>
                element.querySelector(targetRoot) && element.getClientRects().length));
        document.querySelectorAll('[data-fillbars-temperature-state]').forEach(node => {
            if (node.nextElementSibling !== activeGrid || !response.configured) node.remove();
        });
        if (!activeGrid || !response.configured) return;
        let status = activeGrid.previousElementSibling;
        if (!status?.hasAttribute('data-fillbars-temperature-state')) {
            status = document.createElement('div');
            status.dataset.fillbarsTemperatureState = '';
            status.style.cssText = 'font:12px Arial,sans-serif;padding:2px 6px;color:#263c48';
            activeGrid.before(status);
        }
        const label = response.error ? 'Температура · ' + response.error :
            'Температура · обновлено ' + new Date(response.checkedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) +
            (response.threshold == null ? ' · порог повышения не настроен' : '');
        if (label !== status.textContent) status.textContent = label;
    }

    async function apply() {
        if (running) { rerun = true; return; }
        running = true;
        const revision = renderRevision;
        try {
            const response = await chrome.runtime.sendMessage({ type: kind, op: 'overlay', hasHistory: !!document.querySelector(history) });
            if (response?.ok && revision === renderRevision) render(response.result);
        } catch {
            // The tab may outlive a reloaded extension.
        } finally {
            running = false;
            if (rerun) { rerun = false; schedule(); }
        }
    }

    function schedule() {
        clearTimeout(scheduled);
        scheduled = setTimeout(() => void apply(), 200);
    }

    new MutationObserver(changes => {
        let relevant = false;
        const changedHistories = new Set();
        for (const change of changes) {
            const element = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
            const form = element?.closest(history);
            if (form && (element.closest(historyFields) || [...change.addedNodes, ...change.removedNodes]
                .some(node => node.nodeType === Node.ELEMENT_NODE && (node.matches(historyFields) || node.querySelector(historyFields))))) {
                changedHistories.add(form);
            }
            if (change.type === 'attributes' ? element?.matches('tr[cmptype="GridRow"], ' + history)
                : [...change.addedNodes, ...change.removedNodes].some(node =>
                    node.nodeType === Node.ELEMENT_NODE && (node.matches(watched) || node.querySelector(watched)))) relevant = true;
        }
        if (changedHistories.size) {
            renderRevision++;
            for (const form of changedHistories) form.querySelector(marker)?.remove();
        }
        if (relevant || changedHistories.size) schedule();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true,
        attributeFilter: ['keyvalue', 'repkeyvalue', 'repeaterkeyvalue', 'isclone', 'hidden'] });
    chrome.storage.onChanged.addListener(changes => {
        const preference = changes['temperature-overlay:' + location.origin];
        if (preference) {
            renderRevision++;
            if (preference.newValue === false) render({ configured: false });
            schedule();
        }
        if (Object.hasOwn(changes, 'temperature-settings:' + location.origin)) schedule();
    });
    setInterval(() => { if (!document.hidden && document.querySelector(grid + ', ' + history)) schedule(); }, 45000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
    schedule();
})();
