(() => {
    'use strict';
    if (globalThis.FillBARSTemperatureBars) return;

    const nurse = '[cmptype="Grid"][name="GRID_HH"]';
    const doctor = '[cmptype="Grid"]:is([name="gridHealingDoctor"], [name="gridDutyDoctor"], [name="gridPatsInObservation"])';
    const historyForm = '.hosp_history_new';
    const signalFields = ['COL_SIGNAL_INFO', 'SIGNAL_INFO'];
    const signalCell = signalFields.flatMap(field => ['column_name', 'cont', 'name'].map(attr => `td[${attr}="${field}"]`)).join(', ');
    const visible = element => element.getClientRects().length && getComputedStyle(element).visibility === 'visible';
    const id = value => /^\d{1,20}$/.test(String(value ?? '')) &&
        (typeof value !== 'number' || Number.isSafeInteger(value)) ? String(value) : '';
    const rows = grid => [...grid.querySelectorAll('tr[cmptype="GridRow"]')]
        .filter(row => row.closest('[cmptype="Grid"]') === grid && visible(row));
    const isNurse = grid => rows(grid).some(row => id(row.clone?.data?.HH_ID)) ||
        /(?:^|\/)pat_in_dep_post_nurse$/i.test(globalThis.getPageByDom?.(grid)?.form?.name ?? '');

    function listGrids() {
        return [...document.querySelectorAll(nurse + ', ' + doctor)].filter(visible);
    }

    function normalize(row) {
        const [room = '', bed = ''] = String(row.BED_CODE ?? '').split('/', 2).map(value => value.trim());
        return { id: id(row.HH_ID), caseId: id(row.DISEASECASE), cardId: id(row.PATIENT_ID),
            name: String(row.PATIENT_FIO ?? '').trim(), room, bed, age: row.PATIENT_AGE, agent: id(row.PATIENT_AGENT),
            admission: row.HH_DATE_IN };
    }

    async function roster() {
        const grids = listGrids().filter(grid => grid.matches(nurse) && isNurse(grid));
        if (!grids.length) return null;
        if (grids.length > 1) throw new Error('Оставьте открытым один список постовой медсестры.');
        const grid = grids[0];
        const page = globalThis.getPageByDom?.(grid);
        if (typeof page?.requestDataSetData !== 'function') throw new Error('Не удалось прочитать список БАРСа.');
        const entries = new Map();
        const pageSize = 50;
        for (let start = 1; start <= 10001;) {
            const result = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('БАРС не ответил на запрос списка.')), 12000);
                const finish = (callback, value) => { clearTimeout(timer); callback(value); };
                page.requestDataSetData('DS_HH', { _s: start, _c: pageSize },
                    data => finish(resolve, data),
                    () => finish(reject, new Error('БАРС не вернул список пациентов.')));
            });
            if (!Array.isArray(result) || result.length > pageSize) throw new Error('БАРС вернул неожиданный формат списка.');
            let added = 0;
            for (const raw of result) {
                const patient = normalize(raw);
                if (!patient.id || !patient.name) continue;
                if (!entries.has(patient.id)) added++;
                entries.set(patient.id, patient);
            }
            if (result.length && !added) throw new Error('БАРС повторил страницу. Ведомость не сформирована.');
            const count = Number(result.info?.rowcount);
            if (Number.isSafeInteger(count) && count >= 0 ? start + result.length > count : result.length < pageSize) {
                const current = rows(grid).map(row => id(row.clone?.data?.HH_ID)).filter(Boolean);
                if (current.length && current.every(value => !entries.has(value))) {
                    throw new Error('Не удалось сверить полученный список с открытым отделением.');
                }
                return [...entries.values()];
            }
            if (!result.length) throw new Error('БАРС вернул неполный список. Обновите страницу и повторите.');
            start += result.length;
        }
        throw new Error('Список БАРСа превысил допустимый размер.');
    }

    function placement(row, grid) {
        let cell = row.querySelector(signalCell);
        if (cell) return cell;
        cell = row.querySelector('[name="SIGNAL_INFO"], [name="COL_SIGNAL_INFO"]')?.closest('td');
        if (cell?.parentElement === row) return cell;
        const header = [...grid.querySelectorAll('td,th')].find(element =>
            element.closest('[cmptype="Grid"]') === grid && !element.closest('tr[cmptype="GridRow"]') &&
            element.textContent.trim().replace(/\s+/g, ' ') === 'Сигнальная информация');
        if (!header) return null;
        const column = header.getAttribute('column_name') || header.getAttribute('name');
        if (column) cell = [...row.cells].find(item =>
            ['column_name', 'cont', 'name'].some(attr => item.getAttribute(attr) === column));
        return cell || row.cells[header.cellIndex] || null;
    }

    function markTarget(root, cell, key) {
        root.dataset.fillbarsTemperatureRow = key;
        const previousCell = root.querySelector('[data-fillbars-temperature-cell]');
        if (previousCell && previousCell !== cell && previousCell.closest('[data-fillbars-temperature-row]') === root) {
            delete previousCell.dataset.fillbarsTemperatureCell;
        }
        cell.dataset.fillbarsTemperatureCell = key;
    }

    function historyTargets() {
        if (globalThis.frameElement?.matches('[data-fillbars-background], [data-fillbars-patient-details]')) return [];
        return [...document.querySelectorAll(historyForm)].flatMap((history, index) => {
            if (!visible(history)) return [];
            try {
                const page = globalThis.FillBARSKidneyBars?.pageOf(history, 'ArmPatientsInDep/hosp_history_new');
                if (!page) return [];
                const [record, cardId, caseId, agent] = ['HH_ID', 'PERSMEDCARD', 'DISEASECASE', 'AGENT']
                    .map(field => id(page.getVar(field)));
                const caption = field => String(page.getCaption?.(field) ||
                    history.querySelector(`[name="${field}"]`)?.textContent || '').trim();
                const name = caption('PAT_FIO');
                const signal = history.querySelector('[name="SIGNAL_INFO"]');
                const cell = signal?.closest('td') || signal?.parentElement;
                if (!record || !cardId || !name || !cell || !history.contains(cell)) return [];
                const key = ['history', index, record, cardId, caseId].join(':');
                markTarget(history, cell, key);
                return [{ key, id: record, cardId, caseId, agent, name: name.slice(0, 200), history: true,
                    number: caption('HH_PREF_NUMB').slice(0, 100), age: caption('PAT_YEARS'),
                    admission: caption('HH_DATE_IN') }];
            } catch {
                return [];
            }
        });
    }

    function targets() {
        const list = listGrids().flatMap(grid => rows(grid).flatMap((row, index) => {
            const data = row.clone?.data;
            const d3 = grid.matches(doctor);
            const legacyDoctor = Boolean(grid.closest('.pat_in_dep_healing_emp'));
            const link = row.querySelector('[name="PAT_LINK"]');
            const history = row.querySelector('[name="HH_LINK"]');
            const record = id(data?.HH_ID) || id(data?.HOSP_HISTORY_ID) || (legacyDoctor ? id(data?.ID) : '');
            const caseId = id(data?.DISEASECASE);
            const dataCard = d3 ? id(data?.PATIENT) || id(data?.PATIENT_ID) : id(data?.PATIENT_ID) || id(data?.PATIENT);
            const linkCard = d3 ? id(link?.getAttribute('keyvalue')) : '';
            const cardId = dataCard || linkCard;
            const listId = d3 ? id(data?.ID) : '';
            const cell = placement(row, grid);
            if (!data || !link?.textContent.trim() || !cell || (linkCard && dataCard && linkCard !== dataCard) ||
                (!record && !(caseId && cardId) && !(listId && (caseId || cardId)))) return [];
            const key = [grid.getAttribute('name'), index, record, caseId, cardId, listId].join(':');
            markTarget(row, cell, key);
            return [{ key, id: record, caseId, cardId, listId, name: link.textContent.trim().slice(0, 200),
                age: data.PATIENT_AGE ?? data.PAT_YEARS, agent: id(data.PATIENT_AGENT),
                admission: data.HH_DATE_IN || ((d3 || legacyDoctor) && data.DATE_IN_TRUNCED),
                number: String(data.HH_NUMBER || data.HOSP_HISTORY || data.HH_NUMB || history?.textContent.trim() || '').slice(0, 100),
                room: String(data.BED_CODE || data.PALATA || data.CHAMBER_CODE || '').split('/')[0].slice(0, 40) }];
        }));
        return list.concat(historyTargets());
    }

    async function knownRooms() {
        const full = await roster();
        if (full) return full.map(patient => patient.room);
        return listGrids().filter(grid => grid.matches(doctor) || grid.closest('.pat_in_dep_healing_emp'))
            .flatMap(grid => rows(grid).map(row => {
                const data = row.clone?.data;
                return String(data?.BED_CODE || data?.PALATA || data?.CHAMBER_CODE || '').split('/')[0].trim();
            }));
    }

    async function registrationPatient({ origin, agent, cardId, age } = {}) {
        const bars = globalThis.FillBARSKidneyBars;
        if (location.origin !== origin || !bars) return null;
        const matchingHistory = historyTargets().some(target => target.cardId === cardId && (!agent || target.agent === agent));
        if (!matchingHistory && !listGrids().length) return null;
        const read = bars.createDatasetReader();
        const signal = AbortSignal.timeout(7000);
        const normalizeAge = value => {
            const years = String(value ?? '').trim();
            return /^\d{1,3}$/.test(years) && Number(years) <= 130 ? years : '';
        };
        const fromList = normalizeAge(age);
        const [constitution, demographics] = await Promise.all([
            id(agent) ? read('ArmPatientsInDep/patients_information', 'DS_CONSITUTION_SPS',
                ['ANTHROP_NAME', 'A_VALUE', 'MEAS'], { AGENT: agent }, {}, signal).catch(() => []) : [],
            !fromList && id(cardId) ? read('Reports/UniversalDataSets/persmedcard', 'pmc',
                ['AGE'], { PATIENT_ID: cardId }, {}, signal).catch(() => []) : []
        ]);
        return {
            age: fromList || (demographics.length === 1 ? normalizeAge(demographics[0].AGE) : ''),
            height: bars.heightFromRows(constitution).height || ''
        };
    }

    globalThis.FillBARSTemperatureBars = { roster, targets, knownRooms, registrationPatient };
})();
