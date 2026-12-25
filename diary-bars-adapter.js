(function (global) {
    'use strict';
    const VERSION = '1.2.6';
    if (global.FillBARSCardAdapter?.version === VERSION) return;
    const FIELD_NAMES = ['VISIT_DATE', 'VISIT_TIME', 'TEMPERATURE', 'AD', 'THSS', 'THD', 'S_DNEVNIK', 'STAC_PLAN', 'RECOMEND_CONS'];
    const EXAM_NOTE = 'OBOSN_DIAG_763'; // BARS «Обоснование основного диагноза».
    const EDITOR = '[cmptype="Form"][formname="UniversalTemplate/UniversalTemplate"]';
    const CLINICAL_SERVICES = new Set([
        'дневник врача',
        'дневник дежурного врача',
        'осмотр лечащим врачом',
        'осмотр врачом-специалистом',
        'осмотр заведующим отделением',
        'осмотр лечащим врачом совместно с врачом-специалистом',
        'осмотр лечащим врачом совместно с заведующим отделением'
    ]);
    const normalize = value => String(value ?? '').replace(/\s+/g, ' ').trim();
    const compact = value => normalize(value).toLowerCase().replace(/[^а-яёa-z0-9]/g, '');
    function supportsClinicalService(value) {
        const name = value.replace(/[‐‑–]/g, '-').toLowerCase();
        if (CLINICAL_SERVICES.has(name)) return true;
        const [first, ...others] = name.split(/\s*,\s*/);
        return first.startsWith('осмотр ') && CLINICAL_SERVICES.has(first) && others.length > 0
            && others.every(role => CLINICAL_SERVICES.has(role.startsWith('осмотр ') ? role : `осмотр ${role}`));
    }
    class AdapterError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }
    function create({ document = global.document, window = global, timeout = 18000, interval = 140, settleMs = 700, isVisible, guard = () => {} } = {}) {
        let trace = [];
        const record = (stage, details = {}) => {
            trace.push({ time: new Date().toISOString(), stage, ...details });
            if (trace.length > 80) trace.shift();
        };
        const pause = () => new Promise(resolve => window.setTimeout(resolve, interval));
        const visible = isVisible || (el => {
            if (!el?.isConnected) return false;
            const rect = el.getBoundingClientRect();
            const css = window.getComputedStyle(el);
            return rect.width > 0 && rect.height > 0 && css.display !== 'none' && css.visibility !== 'hidden';
        });
        const fail = (code, message) => { throw new AdapterError(code, message); };
        const all = (root, selector) => Array.from(root.querySelectorAll(selector));
        const unique = (items, code, message, optional = false) => {
            if (items.length === 1) return items[0];
            if (!items.length && optional) return null;
            return fail(code, message);
        };
        const wait = async (predicate, message) => {
            const end = Date.now() + timeout;
            do {
                const result = predicate();
                if (result) return result;
                await new Promise(resolve => window.setTimeout(resolve, interval));
            } while (Date.now() < end);
            fail('timeout', message);
        };
        function exactText(root, label) {
            const matches = all(root, 'button,a,span,div,td,[cmptype="Button"]').filter(el => visible(el) && normalize(el.textContent) === label);
            return matches.filter(el => !matches.some(other => other !== el && el.contains(other)));
        }
        function clickText(root, label, pattern) {
            let candidates = exactText(root, label);
            if (pattern) {
                candidates = all(root, 'span,a,button,td,div').filter(el => visible(el) && pattern.test(normalize(el.textContent)));
                candidates = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
            }
            const element = unique(candidates, 'ambiguous_action', 'Не удалось однозначно найти «' + label + '». Откройте нужное окно БАРС вручную.');
            guard();
            element.click();
            return element;
        }
        function pageFor(element) {
            for (let node = element; node; node = node.parentElement) {
                for (const page of [node.form?.page, node.jsParent?.page, node.DForm?.page, node.D3Form?.page, node.page]) {
                    if (page && !page.destroyed) return page;
                }
            }
            const owns = page => [page?.d3Form?.DOM, page?.form?.containerForm, page?.form?.container?.getContainer?.()].some(node => node?.contains?.(element));
            const pages = [...(Array.isArray(window.SYS_pages_window) ? window.SYS_pages_window : []), ...(Array.isArray(window.SYS_pages) ? window.SYS_pages : [])];
            return pages.filter(owns).at(-1) || null;
        }
        function inPage(page, callback) {
            if (page && typeof window.addStackPage === 'function' && typeof window.removeStackPage === 'function') {
                window.addStackPage(page);
                try { return callback(); } finally { window.removeStackPage(); }
            }
            return callback();
        }
        function caption(card, name) {
            const nodes = all(card, '[name="' + name + '"],[data="caption:' + name + '"]');
            const values = [...new Set(nodes.map(el => normalize(el.value || el.textContent)).filter(Boolean))];
            if (values.length === 1) return values[0];
            const page = pageFor(card);
            if (typeof page?.getCaption === 'function') return normalize(page.getCaption(name));
            return '';
        }
        function patientContext() {
            const card = unique(all(document, '.hosp_history_new').filter(visible), 'patient_card', 'Оставьте открытой одну карточку пациента в БАРС.');
            const fullName = caption(card, 'PAT_FIO');
            const birth = caption(card, 'PAT_BDATE').match(/\d{2}\.\d{2}\.\d{4}/)?.[0] || '';
            const history = caption(card, 'HH_PREF_NUMB');
            if (!fullName || !birth || !history || !/\d/.test(history)) fail('patient_identity', 'Не удалось прочитать ФИО, дату рождения и номер истории из одной карточки. Заполнение остановлено.');
            return { card, fullName, birth, history, key: [compact(fullName), birth, compact(history)].join('|') };
        }
        function checkContext(expected) {
            guard();
            const context = patientContext();
            if (!expected?.key || context.key !== expected.key) fail('patient_changed', 'Карточка пациента или госпитализация изменилась. Откройте нужную карточку и начните новый черновик.');
            return context;
        }
        function editor(optional = false) {
            return unique(all(document, EDITOR).filter(visible), 'editor_count', 'Нужно одно окно дневника. Закройте лишние окна приёмов.', optional);
        }
        function diaryField(form, name, reading = false, optional = false) {
            const control = unique(all(form, '[template_field="' + name + '"]'), 'field_structure', 'Структура дневника изменилась: не найдено единственное поле ' + name + '.', optional);
            if (!control) return null;
            const selector = ['S_DNEVNIK', 'STAC_PLAN', 'RECOMEND_CONS', EXAM_NOTE].includes(name) ? 'textarea' : 'input:not([type="hidden"])';
            const input = unique(control.matches(selector) ? [control] : all(control, selector), 'field_structure', 'Неоднозначное поле ' + name + '.');
            if (!reading && (input.disabled || input.readOnly)) fail('readonly', 'Поле ' + name + ' недоступно для изменения.');
            return { control, input };
        }
        function fieldMap(form, reading = false) {
            return Object.fromEntries(FIELD_NAMES.map(name => [name, diaryField(form, name, reading)]));
        }
        function windowRoot(form) {
            return form.closest('.window') || form.closest('[role="dialog"]') || form.parentElement;
        }
        function editorHeading(form) {
            // Some BARS windows put the caption outside the inner .window container.
            // Exclude form contents: an inherited diary is not patient identity evidence.
            for (let shell = form.parentElement; shell && shell !== document.body; shell = shell.parentElement) {
                if (shell.querySelector('.hosp_history_new') || all(shell, EDITOR).length !== 1) break;
                const copy = shell.cloneNode(true);
                all(copy, EDITOR).forEach(node => node.remove());
                const text = normalize(copy.textContent);
                if (/(Добавление|Редактирование)\s+при[её]ма/i.test(text)) return text;
            }
            return '';
        }
        function controlText(control) {
            if (!control) return '';
            const selects = control.matches('select') ? [control] : all(control, 'select');
            if (selects.length === 1) return normalize(Array.from(selects[0].selectedOptions).map(option => option.textContent).join(' '));
            const inputs = control.matches('input:not([type="hidden"])') ? [control] : all(control, 'input:not([type="hidden"])');
            if (inputs.length === 1) return normalize(inputs[0].value);
            if (inputs.length > 1 || selects.length > 1) fail('control_ambiguous', 'Реквизиты приёма неоднозначны. Заполнение остановлено.');
            return normalize(control.textContent);
        }
        function editorFacts(form, context) {
            const service = form.querySelector('[name="Ctrl_SERVICE"]');
            const disease = form.querySelector('[name="Ctrl_DISEASECASES"]');
            const heading = editorHeading(form);
            const serviceValue = controlText(service), caseText = controlText(disease);
            return { heading, serviceValue, caseText, summary: {
                serviceControl: service?.tagName || 'missing', caseControl: disease?.tagName || 'missing',
                serviceReady: !!serviceValue, serviceMatches: serviceValue === 'Дневник врача',
                headingReady: !!heading, nameMatches: !!heading && compact(heading).includes(compact(context.fullName)),
                caseReady: !!caseText, historyMatches: !!caseText && compact(caseText).includes(compact(context.history)),
                fields: FIELD_NAMES.filter(name => form.querySelector('[template_field="' + name + '"]')).length
            } };
        }
        function assertEditorIdentity(form, context, mustBeNew, { forClinicalTools = false } = {}) {
            const facts = editorFacts(form, context);
            if (mustBeNew && /Редактирование\s+при[её]ма/i.test(facts.heading)) fail('existing_editor', 'Открыт редактор существующего приёма. Для заполнения нужен новый дневник.');
            if (!facts.summary.serviceReady || !facts.summary.headingReady || !facts.summary.caseReady) fail('editor_loading', 'БАРС ещё не загрузил услугу, пациента или историю болезни.');
            const supportedService = forClinicalTools
                ? supportsClinicalService(facts.serviceValue)
                : facts.summary.serviceMatches;
            if (!supportedService) fail('wrong_service', forClinicalTools
                ? 'Открытый приём не подходит для вставки заключения. Откройте дневник врача или поддерживаемый осмотр.'
                : 'В открытом приёме указана другая услуга. Автоматически заполняется только «Дневник врача».');
            if (!facts.summary.nameMatches || !facts.summary.historyMatches) fail('editor_patient', !facts.summary.nameMatches ? 'ФИО в заголовке приёма не совпадает с карточкой. Поля не сохранены.' : 'История болезни в выбранном случае приёма не совпадает с карточкой. Поля не сохранены.');
        }
        function assertEditor(form, context, mustBeNew, reading = false) {
            assertEditorIdentity(form, context, mustBeNew);
            return fieldMap(form, reading);
        }
        async function readyEditor(context, mustBeNew, expectedForm = null, reading = false) {
            record('Ожидание загрузки приёма');
            const end = Date.now() + timeout;
            let signature = '', stableSince = 0, lastError = null, lastFacts = {};
            do {
                checkContext(context);
                const form = editor(true);
                if (expectedForm && form !== expectedForm) fail('editor_changed', 'Окно приёма изменилось во время подготовки.');
                if (form) {
                    try {
                        const map = assertEditor(form, context, mustBeNew, reading);
                        if (form.getAttribute('aria-busy') === 'true') fail('editor_loading', 'Форма БАРС ещё загружается.');
                        const runtime = pageFor(form);
                        if (reading && (runtime?.form?.requestsCount > 0 || runtime?.requestsCount > 0)) fail('editor_loading', 'Сохранённый приём ещё загружает данные.');
                        lastError = null;
                        lastFacts = editorFacts(form, context).summary;
                        const current = JSON.stringify([editorHeading(form), ...Object.values(map).map(item => item.input.value)]);
                        if (current !== signature) { signature = current; stableSince = Date.now(); }
                        if (Date.now() - stableSince >= settleMs) {
                            record('Приём загружен', editorFacts(form, context).summary);
                            return form;
                        }
                    } catch (error) {
                        if (!['editor_loading', 'wrong_service', 'editor_patient', 'field_structure', 'readonly'].includes(error.code)) throw error;
                        lastError = error; signature = ''; stableSince = 0;
                        lastFacts = editorFacts(form, context).summary;
                    }
                }
                await pause();
            } while (Date.now() < end);
            record('Готовность приёма не подтверждена', { ...lastFacts, code: lastError?.code || 'editor_unstable' });
            if (lastError) throw lastError;
            fail('editor_unstable', 'Приём ещё загружается или его поля продолжают изменяться. Заполнение остановлено без сохранения.');
        }
        function listGrids() {
            return all(document, '[name="GRID_DIRECTION_OBSERVATIONS"][cmptype="Grid"]')
                .filter(el => visible(el) && !el.closest(EDITOR) && el.closest('.window, [role="dialog"]'));
        }
        function listGrid(optional = false) {
            return unique(listGrids(), 'inspection_list', 'Откройте одно окно «Осмотры» из карточки пациента.', optional);
        }
        function rows(grid = listGrid()) {
            return all(grid, '[cmptype="GridRow"]').filter(el => visible(el) && (el.getAttribute('keyvalue') || el.querySelector('[item_value]')))
                .map(el => ({ el, id: el.getAttribute('keyvalue') || el.querySelector('[item_value]').getAttribute('item_value'), text: normalize(el.textContent) }));
        }
        const matchesRow = (entry, row) => entry.text.includes('Дневник врача') && entry.text.includes(row.date.split('-').reverse().join('.')) && entry.text.includes(row.time);
        async function ensureList(context) {
            let grid = listGrid(true);
            if (!grid) {
                checkContext(context);
                clickText(context.card, 'Осмотры', /^Осмотры(?:\s*\(\d+\))?$/);
                grid = await wait(() => listGrid(true), 'Окно «Осмотры» не открылось. Откройте его вручную и повторите подготовку.');
            }
            checkContext(context);
            return grid;
        }
        async function openServicePicker(context) {
            const grid = await ensureList(context);
            const scope = grid.closest('[cmptype="Form"]') || windowRoot(grid);
            let stableSince = 0, lastButton = null;
            const button = await wait(() => {
                checkContext(context);
                const candidates = exactText(scope, 'Провести осмотр');
                if (candidates.length !== 1) { stableSince = 0; return null; }
                const node = candidates[0], control = node.closest('[cmptype="Button"],button,[role="button"]') || node;
                const page = pageFor(control);
                const disabled = control.disabled || control.getAttribute('enabled') === 'false' || control.getAttribute('aria-disabled') === 'true' || /(?:ctrl_disable|btn-disable)/.test(control.className) || control.getAttribute('aria-busy') === 'true' || (typeof page?.form?.requestsCount === 'number' && page.form.requestsCount > 0);
                if (disabled) { stableSince = 0; return null; }
                if (control !== lastButton || !stableSince) { lastButton = control; stableSince = Date.now(); }
                return Date.now() - stableSince >= settleMs ? control : null;
            }, 'Кнопка «Провести осмотр» не стала доступна после загрузки списка.');
            checkContext(context);
            inPage(pageFor(button), () => button.click());
            record('Нажата доступная кнопка «Провести осмотр»');
            const opened = await wait(() => {
                checkContext(context);
                const direct = editor(true);
                if (direct) return { form: direct };
                const entries = all(document, 'tr[cmptype="GridRow"]').filter(el => visible(el) && !el.closest('[name="GRID_DIRECTION_OBSERVATIONS"]') && Array.from(el.querySelectorAll('td,span')).some(cell => normalize(cell.textContent) === 'Дневник врача'));
                return entries.length ? { selection: unique(entries, 'service_ambiguous', 'В выборе услуги несколько одинаковых дневников. Выберите нужный вручную.') } : null;
            }, 'Не найден «Дневник врача» в выборе услуг. Откройте новый приём вручную.');
            record(opened.form ? 'БАРС сразу открыл редактор приёма' : 'Выбор услуги загружен, «Дневник врача» найден');
            return opened;
        }
        async function ensureNew(context) {
            let form = editor(true);
            if (form) return readyEditor(context, true, form);
            const opened = await openServicePicker(context);
            if (opened.form) return readyEditor(context, true, opened.form);
            const selection = opened.selection;
            checkContext(context);
            selection.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
            selection.click();
            selection.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, button: 0 }));
            record('Выбрана услуга «Дневник врача»');
            form = await wait(() => editor(true), 'Окно добавления дневника не открылось. Откройте его вручную.');
            return readyEditor(context, true, form);
        }
        function readFields(form, reading = false) {
            return Object.fromEntries(Object.entries(fieldMap(form, reading)).map(([name, entry]) => [name, entry.input.value.replace(/\r\n/g, '\n')]));
        }
        function readOpenVitals(context) {
            if (!context?.fullName || !context.history) return null;
            const form = editor(true);
            if (!form || form.getAttribute('aria-busy') === 'true') return null;
            const runtime = pageFor(form);
            if (runtime?.form?.requestsCount > 0 || runtime?.requestsCount > 0) return null;
            assertEditorIdentity(form, context, false, { forClinicalTools: true });
            return Object.fromEntries(['VISIT_DATE', 'VISIT_TIME', 'TEMPERATURE', 'AD', 'THD', 'THSS']
                .map(name => [name, diaryField(form, name, true, true)?.input.value ?? '']));
        }
        function sameFields(actual, expected) {
            return FIELD_NAMES.every(name => actual[name] === String(expected[name]).replace(/\r\n/g, '\n'));
        }
        function setField(page, { control, input }, value) {
            if (typeof page?.setValue === 'function') page.setValue(control.getAttribute('name'), value);
            if (input.value !== value) {
                const prototype = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
                Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
            }
            input.dispatchEvent(new window.Event('input', { bubbles: true }));
            input.dispatchEvent(new window.Event('change', { bubbles: true }));
            input.dispatchEvent(new window.FocusEvent('blur', { bubbles: true }));
        }
        function setFields(form, values) {
            const map = fieldMap(form);
            const page = pageFor(form);
            inPage(page, () => {
                for (const name of FIELD_NAMES) {
                    setField(page, map[name], String(values[name]));
                }
            });
            if (!sameFields(readFields(form), values)) fail('fill_mismatch', 'БАРС изменил или не принял часть значений. Проверьте открытый приём; он не сохранён.');
        }
        async function replaceFields(form, context, values) {
            const end = Date.now() + timeout;
            let replaced = 0;
            do {
                assertEditor(form, checkContext(context), true);
                setFields(form, values);
                record('Все девять полей заменены', { attempt: ++replaced });
                const stableSince = Date.now();
                do {
                    await pause();
                    assertEditor(form, checkContext(context), true);
                    if (!sameFields(readFields(form), values)) break;
                    if (Date.now() - stableSince >= settleMs) {
                        record('Заполненные поля проверены', { fieldCount: FIELD_NAMES.length });
                        return;
                    }
                } while (Date.now() < end);
                record('БАРС изменил поля после заполнения', { changedFields: FIELD_NAMES.filter(name => readFields(form)[name] !== String(values[name]).replace(/\r\n/g, '\n')) });
            } while (replaced < 3 && Date.now() < end);
            fail('fill_unstable', 'БАРС продолжает подставлять данные после заполнения. Очередь остановлена без сохранения.');
        }
        let prepared = null;
        let busy = false;
        let activeRun = null;
        async function appendClinicalNote(text, context) {
            if (typeof text !== 'string' || !text.trim()) fail('empty_note', 'Нет результата для вставки.');
            const form = editor(true);
            if (!form) fail('no_editor', 'Откройте дневник врача или осмотр в исходной истории болезни БАРС.');
            if (prepared?.form === form) fail('prepared_editor', 'В открытом дневнике есть подготовленная автозапись. Завершите её обработку перед вставкой.');
            const page = pageFor(form);
            if (form.getAttribute('aria-busy') === 'true' || page?.form?.requestsCount > 0 || page?.requestsCount > 0) {
                fail('editor_loading', 'Дождитесь загрузки открытого дневника и повторите вставку.');
            }
            if (!compact(context?.fullName) || !compact(context?.history)) fail('patient_identity', 'Не удалось проверить пациента и номер истории открытого дневника.');
            assertEditorIdentity(form, context, false, { forClinicalTools: true });
            const field = diaryField(form, 'S_DNEVNIK', false, true) || diaryField(form, EXAM_NOTE);
            const previous = field.input.value;
            const note = text.replace(/\r\n?/g, '\n').trim();
            if (('\n\n' + previous.trimEnd() + '\n\n').includes('\n\n' + note + '\n\n')) {
                return { alreadyPresent: true };
            }
            const separator = !previous || previous.endsWith('\n\n') ? '' : previous.endsWith('\n') ? '\n' : '\n\n';
            const value = previous + separator + note;
            if (field.input.maxLength >= 0 && value.length > field.input.maxLength) {
                fail('note_limit', 'В открытом дневнике не хватает места для результата.');
            }
            inPage(page, () => setField(page, field, value));
            await pause();
            if (!field.input.isConnected || field.input.value !== value) {
                fail('note_verify', 'БАРС не подтвердил вставку. Проверьте текст в открытом дневнике.');
            }
            return { inserted: true };
        }
        async function rereadSaved(saved, item) {
            let form = null;
            checkContext(item.context);
            if (editor(true)) fail('readback_editor', 'Перед повторным чтением уже открыт другой приём.');
            const grid = listGrid(), page = pageFor(grid);
            const entry = unique(rows(grid).filter(row => row.id === saved.id), 'readback_row', 'Сохранённая строка больше недоступна.');
            // Native edit opens VIS_ID, not the direction ID used by the grid.
            const data = page?.getDataSet?.('DS_DIRECTION_OBSERVATIONS', false)?.data;
            const persisted = Array.isArray(data) ? data.filter(row => String(row.ID) === saved.id) : [];
            if (persisted.length !== 1 || !persisted[0].VIS_ID) fail('readback_identity', 'Не получен идентификатор сохранённого приёма.');
            const visitId = String(persisted[0].VIS_ID);
            entry.el.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
            entry.el.click();
            if (String(page?.getValue?.('GRID_DIRECTION_OBSERVATIONS')) !== saved.id) fail('readback_selection', 'БАРС не подтвердил выбор сохранённого осмотра.');
            entry.el.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, button: 2 }));
            const edit = await wait(() => {
                checkContext(item.context);
                const matches = all(document, '[name="pEDIT"][cmptype="PopupItem"]').filter(visible);
                if (matches.length > 1) fail('readback_action', 'Несколько меню редактирования сохранённого осмотра.');
                const action = matches[0];
                return action && !action.disabled && action.getAttribute('enabled') !== 'false' && action.getAttribute('aria-disabled') !== 'true' && !/ctrl_disable|disabled/.test(action.className) ? action : null;
            }, 'Штатное редактирование сохранённого осмотра недоступно.');
            checkContext(item.context);
            if (String(page.getValue('GRID_DIRECTION_OBSERVATIONS')) !== saved.id) fail('readback_selection', 'Выбранный осмотр изменился до повторного чтения.');
            inPage(page, () => edit.click());
            try {
                form = await wait(() => { checkContext(item.context); return editor(true); }, 'Сохранённый приём не открылся для чтения.');
                await readyEditor(item.context, false, form, true);
                const openedPage = pageFor(form);
                if (!/Редактирование\s+при[её]ма/i.test(editorHeading(form)) || String(openedPage?.getVar?.('VISIT') || openedPage?.getVar?.('VIS_ID')) !== visitId) fail('readback_identity', 'Повторно открыт другой приём.');
                checkContext(item.context);
                const actual = readFields(form, true);
                record('Сохранённый дневник повторно прочитан', { verification: 'readback', fieldCount: FIELD_NAMES.length });
                return FIELD_NAMES.filter(name => actual[name] !== String(item.values[name]).replace(/\r\n/g, '\n')).map(field => {
                    const limit = ['S_DNEVNIK', 'STAC_PLAN', 'RECOMEND_CONS'].includes(field) ? 4000 : 128;
                    return { field, actual: actual[field].slice(0, limit), truncated: actual[field].length > limit };
                });
            } finally {
                if (form?.isConnected && editor(true) === form) {
                    const cancel = unique(all(form, '[name="Btn_Cancel"][cmptype="Button"]').filter(visible), 'readback_close', 'Не удалось закрыть повторно открытый приём без сохранения.');
                    inPage(pageFor(form), () => cancel.click());
                    await wait(() => !form.isConnected || !visible(form), 'Повторно открытый приём не закрылся.');
                }
            }
        }
        async function probe() {
            const context = patientContext();
            const form = editor(true);
            // Connection identifies the patient card. A partially loaded editor is checked during prepare.
            return { patient: { fullName: context.fullName, birth: context.birth, history: context.history, key: context.key }, hasEditor: !!form, newEditor: !!form && /Добавление\s+при[её]ма/i.test(editorHeading(form)), fieldCount: form ? FIELD_NAMES.filter(name => form.querySelector('[template_field="' + name + '"]')).length : 0 };
        }
        async function prepare(request) {
            const context = checkContext(request.context);
            if (activeRun && activeRun !== request.runId) fail('other_run', 'На этой странице осталась другая подготовленная запись. Проверьте её вручную.');
            const grid = await ensureList(context);
            if (rows(grid).some(entry => matchesRow(entry, request.row))) fail('duplicate', 'В открытом списке уже есть дневник на эту дату и время. Проверьте его перед повторной записью.');
            const before = rows(grid).map(entry => entry.id);
            const form = await ensureNew(context);
            checkContext(request.context);
            assertEditor(form, context, true);
            await replaceFields(form, request.context, request.values);
            activeRun = request.runId;
            prepared = { runId: request.runId, rowId: request.row.id, form, before, directionId: String(pageFor(form)?.getVar?.('DIR_SERVICE') || ''), values: { ...request.values }, context: request.context, row: request.row, attempted: false };
            return { prepared: true, fieldCount: FIELD_NAMES.length };
        }
        async function save(request) {
            if (!prepared || prepared.runId !== request.runId || prepared.rowId !== request.row.id || !prepared.form.isConnected || prepared.attempted) fail('not_prepared', 'Нет однозначно подготовленного нового дневника. Сохранение не выполнялось.');
            const item = prepared;
            const context = checkContext(item.context);
            if (editor() !== item.form) fail('editor_changed', 'Окно приёма изменилось. Сохранение остановлено.');
            assertEditor(item.form, context, true);
            if (!sameFields(readFields(item.form), item.values)) fail('edited_after_preview', 'Данные в БАРС изменились после подготовки. Проверьте запись заново.');
            const button = unique(all(item.form, '[name="Btn_SaveClose"][cmptype="Button"]').filter(visible), 'save_button', 'Не найдена кнопка «Сохранить».');
            if (button.getAttribute('enabled') === 'false' || /ctrl_disable|btn-disable/.test(button.className)) fail('save_disabled', 'БАРС пока не разрешает сохранить приём.');
            item.attempted = true;
            let stage = 'save_click';
            let observed = {};
            try {
                record('Нажата штатная кнопка сохранения');
                inPage(pageFor(item.form), () => button.click());
                stage = 'wait_close';
                await wait(() => !item.form.isConnected || !visible(item.form), 'Окно не закрылось после сохранения.');
                record('Окно закрылось после сохранения');
                stage = 'wait_list';
                checkContext(item.context);
                const saved = await wait(() => {
                    checkContext(item.context);
                    const grid = listGrid(true);
                    const visibleRows = grid ? rows(grid) : [];
                    const newRows = visibleRows.filter(entry => !item.before.includes(entry.id));
                    const candidates = newRows.filter(entry => item.directionId ? entry.id === item.directionId && entry.text.includes('Дневник врача') : matchesRow(entry, item.row));
                    observed = { listReady: !!grid, rows: visibleRows.length, newRows: newRows.length, matchingRows: candidates.length };
                    if (candidates.length > 1) fail('multiple_results', 'После сохранения появилось несколько подходящих строк.');
                    return candidates[0];
                }, 'Новая строка дневника не появилась в списке.');
                checkContext(item.context);
                record('Новый дневник найден в списке осмотров', { ...observed, verification: 'list' });
                if (request.verifyAfterSave === false) {
                    prepared = null; activeRun = null;
                    return { saved: true, verified: true, verification: 'list', recordId: saved.id };
                }
                let verification;
                try {
                    const differences = await rereadSaved(saved, item);
                    checkContext(item.context);
                    verification = differences.length
                        ? { verified: false, verification: 'mismatch', code: 'saved_mismatch', differences, message: 'Дневник сохранён, но повторное чтение выявило расхождения. Проверьте указанные поля в БАРС; повторная отправка не выполнялась.' }
                        : { verified: true, verification: 'readback' };
                    record(differences.length ? 'Обнаружены расхождения сохранённых полей' : 'Все сохранённые поля совпадают', { changedFields: differences.map(item => item.field), verification: verification.verification });
                } catch (error) {
                    record('Повторное чтение недоступно', { cause: error.code || 'adapter_error' });
                    verification = { verified: false, verification: 'unavailable', code: 'readback_unavailable', message: 'Дневник найден в списке, но его содержимое повторно прочитать не удалось. Проверьте сохранённую запись в БАРС; повторная отправка не выполнялась.' };
                }
                prepared = null;
                activeRun = null;
                return { saved: true, ...verification, recordId: saved.id };
            } catch (error) {
                record('Подтверждение сохранения не получено', { at: stage, cause: error.code || 'adapter_error', ...observed });
                fail('save_uncertain', 'Сохранение отправлено, но появление дневника в списке не подтверждено. Проверьте текущую запись в БАРС. Если она сохранена, нажмите «Запись сохранена — продолжить». ' + (error.code === 'patient_changed' ? 'Изменилась карточка пациента.' : ''));
            }
        }
        async function execute(request) {
            if (busy) return { ok: false, code: 'busy', message: 'Другая операция с дневником ещё выполняется.' };
            busy = true;
            trace = [];
            record('Начало операции', { action: request.action });
            try {
                let result;
                if (request.action === 'probe') result = await probe();
                else if (request.action === 'probeService') { const opened = await openServicePicker(checkContext(request.context)); result = { serviceFound: !!opened.selection, directEditor: !!opened.form }; }
                else if (request.action === 'prepare') result = await prepare(request);
                else if (request.action === 'save') result = await save(request);
                else if (request.action === 'appendClinicalNote') result = await appendClinicalNote(request.text, request.context);
                else if (request.action === 'release') {
                    if (prepared?.attempted && request.checkedInBars !== true) fail('save_uncertain', 'Сначала проверьте результат сохранения вручную.');
                    prepared = null; activeRun = null; result = { released: true };
                } else fail('action', 'Неизвестная операция.');
                return { ok: true, ...result, trace };
            } catch (error) {
                record('Операция остановлена', { code: error.code || 'adapter_error' });
                return { ok: false, code: error.code || 'adapter_error', message: error instanceof AdapterError ? error.message : 'Не удалось выполнить действие в БАРС. Проверьте открытое окно; повторное сохранение не выполнялось.', trace };
            } finally { busy = false; }
        }
        return { execute, probe, fieldMap, patientContext, readFields, readOpenVitals, sameFields };
    }
    const api = { version: VERSION, create, FIELD_NAMES };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.FillBARSCardAdapter = api;
    if (global.document && !global.frameElement?.hasAttribute('data-fillbars-background')) {
        global.__FillBARSCardForegroundPage = create();
        global.__FillBARSCardPage = global.__FillBARSCardForegroundPage;
    }
})(typeof window !== 'undefined' ? window : globalThis);
