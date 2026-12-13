(() => {
    'use strict';

    const root = document.getElementById('clinicalPanel');
    if (!root) return;
    root.innerHTML = `
        <summary>Шкалы, формулы и классификации</summary>
        <div class="clinical-toolbar">
            <label for="clinicalDiseaseSelect">Заболевание<select id="clinicalDiseaseSelect"></select></label>
            <div class="clinical-tool-picker">
                <label for="clinicalToolSelect">Инструмент<select id="clinicalToolSelect"></select></label>
                <button id="clinicalFavorite" class="secondary clinical-favorite" type="button" aria-label="Избранное" aria-pressed="false" title="В избранное" disabled>☆</button>
            </div>
            <button id="clinicalRefresh" class="secondary" type="button">Из БАРС</button>
        </div>
        <div id="clinicalAssessmentDate" class="clinical-assessment-date" hidden>
            <label>Дата оценки<input id="clinicalDate" type="date" required></label>
            <p class="clinical-note">Измерения из БАРС подставляются за выбранную дату. Остальные поля можно заполнить вручную.</p>
        </div>
        <p id="clinicalContext" class="clinical-note" role="status">Данные истории болезни загружаются через карточку пациента.</p>
        <section id="clinicalGuide" class="clinical-guide" aria-labelledby="clinicalMethod" hidden>
            <h2 id="clinicalMethod"></h2>
            <div id="clinicalGuideText"></div>
            <p id="clinicalSources" class="clinical-note"></p>
        </section>
        <div id="clinicalFields" class="clinical-fields"></div>
        <div id="clinicalResult" class="clinical-result" aria-live="polite" hidden></div>
        <div id="clinicalActions" class="clinical-actions" hidden>
            <button id="clinicalCopyResult" type="button" disabled>Копировать результат</button>
            <button id="clinicalCopy" type="button" disabled>Скопировать в дневник</button>
            <button id="clinicalReset" class="secondary" type="button">Сбросить ввод</button>
        </div>
        <p id="clinicalFeedback" class="clinical-note" role="status"></p>`;
    const { tools, suggest } = globalThis.FillBARSClinicalTools;
    const diseases = globalThis.FillBARSClinicalDiseases || {};
    const byId = id => document.getElementById(id);
    const selector = byId('clinicalToolSelect');
    const diseaseSelector = byId('clinicalDiseaseSelect');
    const assessmentDate = byId('clinicalDate');
    const form = byId('clinicalFields');
    const output = byId('clinicalResult');
    const feedback = byId('clinicalFeedback');
    const copy = byId('clinicalCopy');
    const copyResult = byId('clinicalCopyResult');
    const refresh = byId('clinicalRefresh');
    const favorite = byId('clinicalFavorite');
    const favoritePrefix = 'clinicalFavorite:';
    const storage = globalThis.chrome?.storage;
    const favorites = new Set();
    const catalog = Object.entries(tools);
    let favoritesReady = false;
    let savingFavorite = false;
    let draft = {};
    let sideDrafts = {};
    let imported = {};
    let importedBirthDate = '';
    let snapshotKey = '';
    let copyText = '';
    let resultText = '';
    let underage = false;
    let loading = false;
    let writingDiary = false;
    let activeHelp;

    function localDate() {
        const now = new Date();
        return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-');
    }

    function measurementDay(date) {
        const parts = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?=$|\s)/.exec(date || '');
        if (parts) return [parts[3], parts[2].padStart(2, '0'), parts[1].padStart(2, '0')].join('-');
        return /^\d{4}-\d{2}-\d{2}(?=$|[T\s])/.exec(date || '')?.[0] || '';
    }

    function activeFormId() {
        if (!diseaseSelector.value) return selector.value;
        return `disease:${diseaseSelector.value}:${assessmentDate.value}`;
    }

    function activeForm() {
        return diseases[diseaseSelector.value] || tools[selector.value];
    }

    function availableMeasurement(key, field) {
        const name = field.importKey || key;
        const reading = imported[name];
        if (!diseaseSelector.value || !reading) return reading;
        if (name === 'age' && importedBirthDate) {
            const value = ageOnAssessmentDate();
            return Number.isFinite(value) ? { ...reading, value } : undefined;
        }
        if (!Object.hasOwn(reading, 'date')) return reading;
        if (name === 'creatinine48' || name === 'baseline7') {
            // These are historical comparators linked to the imported current creatinine.
            return measurementDay(imported.creatinine?.date) === assessmentDate.value ? reading : undefined;
        }
        return measurementDay(reading.date) === assessmentDate.value ? reading : undefined;
    }

    function ageOnAssessmentDate() {
        return globalThis.FillBARSKidney?.ageAt(importedBirthDate, new Date(`${assessmentDate.value}T12:00:00`));
    }

    assessmentDate.max = assessmentDate.value = localDate();
    diseaseSelector.append(new Option('Выберите заболевание', ''));
    const allDiseases = Object.entries(diseases);
    for (const [id, disease] of allDiseases.sort((a, b) => b[1].ids.length - a[1].ids.length || a[1].name.localeCompare(b[1].name, 'ru'))) {
        diseaseSelector.append(new Option(disease.name, id));
    }

    function renderFavoriteButton() {
        const selected = favorites.has(selector.value);
        favorite.disabled = !selector.value || !favoritesReady || savingFavorite;
        favorite.textContent = selected ? '★' : '☆';
        favorite.title = selected ? 'Убрать из избранного' : 'В избранное';
        favorite.setAttribute('aria-pressed', String(selected));
    }

    function renderToolList() {
        const selected = selector.value;
        const groups = new Map();
        selector.replaceChildren(new Option('Выберите инструмент', ''));
        function addOption(label, id) {
            if (!groups.has(label)) {
                const group = document.createElement('optgroup');
                group.label = label;
                selector.append(group);
                groups.set(label, group);
            }
            groups.get(label).append(new Option(tools[id].name, id));
        }
        for (const id of [...favorites].sort((a, b) => tools[a].name.localeCompare(tools[b].name, 'ru'))) {
            addOption('Избранное', id);
        }
        for (const [id, tool] of catalog) {
            if (favorites.has(id)) continue;
            const group = tool.group || ['pneumonia', 'severePneumonia'].includes(id) && 'Пневмония'
                || ['appendicitis', 'burns'].includes(id) && 'Хирургия' || 'Классификации';
            addOption(group, id);
        }
        selector.value = selected;
        renderFavoriteButton();
    }

    async function loadFavorites() {
        if (!storage?.local) return;
        const changesDuringLoad = new Set();
        storage.onChanged?.addListener((changes, area) => {
            if (area !== 'local') return;
            let updated = false;
            for (const [key, change] of Object.entries(changes)) {
                const id = key.slice(favoritePrefix.length);
                if (!key.startsWith(favoritePrefix) || !Object.hasOwn(tools, id)) continue;
                if (!favoritesReady) changesDuringLoad.add(id);
                if (change.newValue === true) favorites.add(id);
                else favorites.delete(id);
                updated = true;
            }
            if (updated) renderToolList();
        });
        try {
            const saved = await storage.local.get(catalog.map(([id]) => favoritePrefix + id));
            for (const [id] of catalog) if (!changesDuringLoad.has(id) && saved[favoritePrefix + id] === true) favorites.add(id);
            favoritesReady = true;
            renderToolList();
        } catch {
            feedback.textContent = 'Не удалось прочитать избранное. Откройте раздел заново.';
        }
    }

    renderToolList();
    void loadFavorites();
    favorite.addEventListener('click', async () => {
        const id = selector.value;
        if (!id || !favoritesReady || savingFavorite) return;
        const key = favoritePrefix + id;
        savingFavorite = true;
        renderFavoriteButton();
        try {
            if (favorites.has(id)) {
                await storage.local.remove(key);
                favorites.delete(id);
            } else {
                await storage.local.set({ [key]: true });
                favorites.add(id);
            }
            renderToolList();
        } catch {
            feedback.textContent = 'Не удалось обновить избранное. Повторите попытку.';
        } finally {
            savingFavorite = false;
            renderFavoriteButton();
        }
    });

    function currentValues(tool) {
        const edits = draft[activeFormId()] || {};
        return Object.fromEntries(Object.entries(tool.fields).map(([key, field]) => {
            const value = edits[key] ?? availableMeasurement(key, field)?.value;
            if (value == null || value === '') return [key, undefined];
            if (field.min == null) return [key, value];
            const numeric = Number(value);
            const valid = Number.isFinite(numeric) && numeric >= field.min && numeric <= field.max
                && (field.step !== 1 || Number.isInteger(numeric));
            return [key, valid ? numeric : undefined];
        }));
    }

    function selectSide(id, side) {
        const edits = draft[id] ||= {};
        if (edits.side === side) return edits;
        const sides = sideDrafts[id] ||= {};
        if (edits.side) sides[edits.side] = edits;
        const selected = draft[id] = sides[side] || (edits.side ? {} : edits);
        selected.side = side;
        return selected;
    }

    function diaryEntry(result) {
        return result?.diaryText || (result?.text ? [result.text, result.reason].filter(Boolean).join(' ') : '');
    }

    function renderResult() {
        activeHelp?.close();
        if (diseaseSelector.value) {
            renderDiseaseResults(diseases[diseaseSelector.value]);
            return;
        }
        const tool = tools[selector.value];
        const values = tool ? currentValues(tool) : {};
        const result = underage && tool && !tool.pediatric ? { message: 'Этот инструмент предназначен для взрослых пациентов.' }
            : tool?.calculate(values, tool.fields);
        const missing = (result?.missing || []).filter(key => values[key] == null || values[key] === '' || values[key]?.length === 0);
        resultText = result?.text || '';
        copyText = diaryEntry(result);
        output.replaceChildren();
        output.hidden = !tool;
        copy.disabled = writingDiary || loading || !copyText;
        copyResult.disabled = loading || !resultText;
        appendOutcome(output, result, tool, missing);
        for (const next of [result?.nextTool, ...(tool?.related || [])].filter(item => item && tools[item.id])) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'clinical-next-tool';
            button.textContent = next.label;
            button.addEventListener('click', () => {
                selector.value = next.id;
                if (values.side && tools[next.id].fields.side?.options[values.side]) selectSide(next.id, values.side);
                for (const [field, value] of Object.entries(result.transfer || {})) {
                    if (tools[next.id].fields[field] && currentValues(tools[next.id])[field] == null) {
                        (draft[next.id] ||= {})[field] = value;
                    }
                }
                renderFields();
                selector.focus();
            });
            output.append(button);
        }
    }

    function appendOutcome(target, result, tool, missing) {
        for (const [text, tag] of [[result?.text, 'strong'], [result?.reason, 'small'], [result?.message, 'span'],
            [missing.length ? `Укажите: ${missing.map(key => tool.fields[key].label).join(', ')}.` : '', 'small']]) {
            if (!text) continue;
            const line = document.createElement(tag);
            line.textContent = text;
            target.append(line);
        }
    }

    function appendGuide(tool, heading, content, references) {
        const help = globalThis.FillBARSClinicalHelp(tool);
        heading.textContent = help.method;
        for (const text of help.guide) {
            const paragraph = document.createElement('p');
            paragraph.textContent = text;
            content.append(paragraph);
        }
        if (help.terms.length) {
            const terms = document.createElement('p');
            terms.className = 'clinical-note';
            terms.textContent = help.terms.join(' · ');
            content.append(terms);
        }
        for (const reference of help.references) {
            const link = document.createElement('a');
            link.className = 'clinical-source';
            link.href = reference.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = reference.label;
            if (references.childElementCount) references.append(' · ');
            references.append(link);
        }
    }

    function renderGuide(tool) {
        const guide = byId('clinicalGuide');
        const content = byId('clinicalGuideText');
        const references = byId('clinicalSources');
        guide.hidden = !tool;
        content.replaceChildren();
        references.replaceChildren();
        const heading = byId('clinicalMethod');
        heading.textContent = '';
        if (tool) appendGuide(tool, heading, content, references);
    }

    function diseaseHelp(id, tool) {
        const container = document.createElement('div');
        container.className = 'clinical-help';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary clinical-help-button';
        button.textContent = '?';
        button.setAttribute('aria-label', `Критерии и источник: ${tool.name}`);
        button.setAttribute('aria-expanded', 'false');
        const panel = document.createElement('div');
        panel.id = `clinicalDiseaseHelp-${id}`;
        panel.className = 'clinical-help-panel';
        panel.hidden = true;
        button.setAttribute('aria-controls', panel.id);
        const title = document.createElement('strong');
        const references = document.createElement('p');
        references.className = 'clinical-note';
        panel.append(title);
        appendGuide(tool, title, panel, references);
        panel.append(references);
        container.append(button, panel);

        let pinned = false;
        let hovering = false;
        const help = {
            container,
            close(restoreFocus = false) {
                if (restoreFocus && panel.contains(document.activeElement)) button.focus();
                pinned = false;
                panel.hidden = true;
                button.setAttribute('aria-expanded', 'false');
                if (activeHelp === help) activeHelp = undefined;
            }
        };
        function open() {
            if (activeHelp !== help) activeHelp?.close();
            activeHelp = help;
            panel.hidden = false;
            const rect = button.getBoundingClientRect();
            const below = window.innerHeight - rect.bottom - 8;
            const above = rect.top - 8;
            const placeAbove = panel.scrollHeight > below && above > below;
            container.classList.toggle('clinical-help-above', placeAbove);
            panel.style.maxHeight = `${Math.max(80, Math.min(window.innerHeight * 0.65, placeAbove ? above : below))}px`;
            button.setAttribute('aria-expanded', 'true');
        }
        container.addEventListener('pointerenter', event => {
            if (event.pointerType === 'touch') return;
            hovering = true;
            open();
        });
        container.addEventListener('pointerleave', () => {
            hovering = false;
            if (!pinned && !container.contains(document.activeElement)) help.close();
        });
        button.addEventListener('focus', open);
        container.addEventListener('focusout', event => {
            if (!hovering && !container.contains(event.relatedTarget)) help.close();
        });
        button.addEventListener('click', () => {
            if (pinned) help.close();
            else {
                pinned = true;
                open();
            }
        });
        return container;
    }

    document.addEventListener('pointerdown', event => {
        if (activeHelp && !activeHelp.container.contains(event.target)) activeHelp.close();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && activeHelp) {
            event.preventDefault();
            activeHelp.close(true);
        }
    });

    function renderDiseaseResults(disease) {
        const date = assessmentDate.value.split('-').reverse().join('.');
        const values = currentValues(disease);
        const age = ageOnAssessmentDate();
        const evaluations = disease.evaluate(values, Number.isFinite(age) ? age < 18 : underage);
        const completed = evaluations.filter(({ result }) => result.text);
        const preface = `${disease.name} · ${date}`;
        resultText = completed.length ? [preface, ...completed.map(({ result }) => result.text)].join('\n') : '';
        const diaryEntries = evaluations.map(({ result }) => diaryEntry(result)).filter(Boolean);
        copyText = diaryEntries.length ? [preface, ...diaryEntries].join('\n') : '';
        copy.disabled = writingDiary || loading || !copyText;
        copyResult.disabled = loading || !resultText;
        output.replaceChildren();
        output.hidden = false;
        const heading = document.createElement('h2');
        heading.textContent = `Оценки на ${date} · карточек с результатом ${completed.length} из ${evaluations.length}`;
        output.append(heading);
        for (const { id, tool, result, values: data } of evaluations) {
            const card = document.createElement('section');
            card.className = 'clinical-disease-result';
            card.id = `clinicalDiseaseResult-${id}`;
            const header = document.createElement('div');
            header.className = 'clinical-disease-result-header';
            const title = document.createElement('h3');
            title.textContent = tool.name;
            header.append(title, diseaseHelp(id, tool));
            card.append(header);
            const missing = (result.missing || []).filter(key => data[key] == null || data[key] === '' || data[key]?.length === 0);
            appendOutcome(card, result, tool, missing);
            if (result.nextTool && disease.ids.includes(result.nextTool.id)) {
                const link = document.createElement('a');
                link.className = 'clinical-source';
                link.href = `#clinicalDiseaseResult-${result.nextTool.id}`;
                link.textContent = result.nextTool.label;
                card.append(link);
            }
            output.append(card);
        }
    }

    function renderFields() {
        const id = activeFormId();
        const tool = activeForm();
        const disease = diseases[diseaseSelector.value];
        renderFavoriteButton();
        form.replaceChildren();
        byId('clinicalActions').hidden = !tool;
        byId('clinicalAssessmentDate').hidden = !disease;
        renderGuide(disease ? null : tool);
        feedback.textContent = '';
        if (tool) {
            const values = currentValues(tool);
            let previousSection;
            for (const [key, field] of Object.entries(tool.fields)) {
                if (field.show && !field.show(values)) continue;
                if (disease && disease.ids.length > 1) {
                    const section = key.includes('.') ? key.split('.')[0] : '';
                    if (section !== previousSection) {
                        previousSection = section;
                        const heading = document.createElement('h3');
                        heading.className = 'clinical-field-group';
                        heading.textContent = tools[section]?.name || 'Общие показатели';
                        form.append(heading);
                    }
                }
                if (field.checks || field.radio) {
                    const group = document.createElement('fieldset');
                    const title = document.createElement('legend');
                    title.textContent = field.label;
                    group.append(title);
                    const choices = field.radio ? [['', 'Не указан'], ...Object.entries(field.options)] : Object.entries(field.checks);
                    for (const [value, caption] of choices) {
                        const label = document.createElement('label');
                        const input = document.createElement('input');
                        input.type = field.radio ? 'radio' : 'checkbox';
                        input.name = key;
                        input.value = value;
                        input.checked = field.radio ? (values[key] ?? '') === value : values[key]?.includes(value) || false;
                        label.append(input, caption);
                        group.append(label);
                    }
                    form.append(group);
                    continue;
                }
                const label = document.createElement('label');
                label.textContent = field.label;
                const control = document.createElement(field.options ? 'select' : 'input');
                control.name = key;
                if (field.options) {
                    control.append(new Option('—', ''));
                    for (const [value, caption] of Object.entries(field.options)) control.append(new Option(caption, value));
                } else {
                    control.type = field.type || 'number';
                    if (field.min != null) {
                        control.min = field.min;
                        control.max = field.max;
                        control.step = field.step;
                    }
                }
                const reading = availableMeasurement(key, field);
                control.value = draft[id]?.[key] ?? reading?.value ?? '';
                label.append(control);
                if (reading && draft[id]?.[key] == null) {
                    const origin = document.createElement('small');
                    origin.className = 'clinical-origin';
                    origin.textContent = reading.label;
                    label.append(origin);
                }
                form.append(label);
            }
        }
        renderResult();
    }

    selector.addEventListener('change', () => {
        if (selector.value) diseaseSelector.value = '';
        renderFields();
    });
    diseaseSelector.addEventListener('change', () => {
        if (diseaseSelector.value) selector.value = '';
        renderFields();
    });
    assessmentDate.addEventListener('change', () => {
        if (!assessmentDate.validity.valid) assessmentDate.value = localDate();
        renderFields();
    });
    form.addEventListener('input', event => {
        const input = event.target;
        const tool = activeForm();
        const key = input.name;
        if (!tool?.fields[key]) return;
        const id = activeFormId();
        const conditional = Object.values(tool.fields).filter(field => field.show);
        const before = currentValues(tool);
        const isSide = (tool.fields[key].importKey || key) === 'side';
        const edits = isSide && key === 'side' ? selectSide(id, input.value) : (draft[id] ||= {});
        edits[key] = input.type === 'checkbox'
            ? [...form.querySelectorAll('input[type="checkbox"]:checked')].filter(item => item.name === key).map(item => item.value)
            : input.value;
        input.parentElement.querySelector('.clinical-origin')?.remove();
        feedback.textContent = '';
        const after = currentValues(tool);
        const changesVisibility = isSide || conditional.some(field => Boolean(field.show(before)) !== Boolean(field.show(after)));
        if (changesVisibility) {
            renderFields();
            [...form.querySelectorAll('[name]')].find(item => item.name === key
                && (!['checkbox', 'radio'].includes(input.type) || item.value === input.value))?.focus();
        } else renderResult();
    });
    byId('clinicalReset').addEventListener('click', () => {
        delete draft[activeFormId()];
        delete sideDrafts[activeFormId()];
        renderFields();
    });
    async function copyClinicalText(includeDetails) {
        renderResult();
        const text = includeDetails ? copyText : resultText;
        if (!text || loading || (includeDetails && writingDiary)) return;
        const historyKey = snapshotKey;
        let insertionError = '';
        if (includeDetails && historyKey && globalThis.chrome?.runtime?.sendMessage) {
            writingDiary = copy.disabled = true;
            try {
                const result = await chrome.runtime.sendMessage({ type: 'fillbars-append-clinical-note', historyKey, text });
                if (result?.ok && (result.inserted || result.alreadyPresent)) {
                    feedback.textContent = result.alreadyPresent ? 'Этот результат уже есть в открытом дневнике.'
                        : 'Результат добавлен в конец открытого дневника БАРС.';
                    return;
                }
                insertionError = result?.message || 'Вставка в открытый дневник недоступна.';
            } catch {
                insertionError = 'Вставка в открытый дневник недоступна.';
            } finally {
                writingDiary = false;
                copy.disabled = loading || !copyText;
            }
        }
        const tell = message => { feedback.textContent = [insertionError, message].filter(Boolean).join(' '); };
        try {
            await navigator.clipboard.writeText(text);
            tell(includeDetails ? 'Запись для дневника скопирована.' : 'Результат скопирован.');
        } catch {
            if (diseaseSelector.value || (includeDetails && !resultText)) {
                tell('Буфер обмена недоступен. Скопируйте выделенный текст вручную.');
                const fallback = document.createElement('textarea');
                fallback.readOnly = true;
                fallback.setAttribute('aria-label', 'Текст оценки для копирования');
                fallback.value = text;
                feedback.append(fallback);
                fallback.select();
                return;
            }
            const result = output.querySelector('strong');
            const selection = document.getSelection();
            if (result && selection) {
                const range = document.createRange();
                range.selectNodeContents(result);
                if (includeDetails && result.nextElementSibling?.matches('small')) range.setEndAfter(result.nextElementSibling);
                selection.removeAllRanges();
                selection.addRange(range);
            }
            tell(result && selection ? 'Буфер обмена недоступен. Скопируйте выделенный текст вручную.'
                : 'Буфер обмена недоступен. Выделите результат и скопируйте вручную.');
        }
    }
    copyResult.addEventListener('click', () => void copyClinicalText(false));
    copy.addEventListener('click', () => void copyClinicalText(true));

    globalThis.FillBARSClinicalPopup = {
        bindRefresh(handler) { refresh.addEventListener('click', handler); },
        setBusy(busy) {
            loading = busy;
            refresh.disabled = busy;
            copy.disabled = writingDiary || busy || !copyText;
            copyResult.disabled = busy || !resultText;
            if (busy) byId('clinicalContext').textContent = 'Получаю данные текущей истории болезни из БАРС…';
        },
        setData(data, age, status = '') {
            const key = data?.clinicalContext?.historyKey || '';
            if (snapshotKey && snapshotKey !== key) {
                draft = {};
                sideDrafts = {};
                selector.value = '';
                diseaseSelector.value = '';
                assessmentDate.value = localDate();
            }
            snapshotKey = key;
            importedBirthDate = data?.birthDate || '';
            underage = Number.isFinite(age) && age < 18;
            imported = {};
            if (Number.isFinite(age)) imported.age = { value: age, label: 'БАРС · дата рождения' };
            if (data?.weight) imported.weight = { value: data.weight, label: 'БАРС · Общие сведения' };
            const bmi = globalThis.FillBARSKidney?.bodyMassIndex({ age, weight: data?.weight, height: data?.height })?.value;
            if (Number.isFinite(bmi)) imported.bmi = { value: bmi, label: 'БАРС · масса и рост из Общих сведений' };
            const sex = globalThis.FillBARSKidney?.normalizeSex(data?.sex);
            if (sex) imported.sex = { value: sex, label: 'БАРС · история болезни' };
            for (const [field, measurement] of Object.entries(data?.clinicalLabs || {})) {
                imported[field] = { value: measurement.value, date: measurement.date, label: `БАРС · Анализы · ${measurement.date} · ${measurement.unit}` };
            }
            for (const [field, measurement] of Object.entries(data?.clinicalVitals || {})) {
                imported[field] = { value: measurement.value, date: measurement.date, label: `БАРС · Открытый дневник · ${measurement.date} · ${measurement.unit}` };
            }
            const suggested = suggest(data?.clinicalContext?.icdCode);
            const recommendation = suggested === 'burns' && underage ? 'lundBrowder' : suggested;
            if (!selector.value && !diseaseSelector.value && recommendation) selector.value = recommendation;
            const hint = recommendation ? ` По диагнозу предложено: ${tools[recommendation].name}.` : '';
            const context = byId('clinicalContext');
            const number = data?.clinicalContext?.historyNumber;
            context.textContent = status || (data ? `История болезни БАРС${number ? ` № ${number}` : ''}.${hint}` : 'Данные БАРС недоступны. Можно заполнить карточку вручную.');
            renderFields();
        }
    };
})();
