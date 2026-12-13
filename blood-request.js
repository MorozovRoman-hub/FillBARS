(function initializeBloodRequest(globalScope) {
    'use strict';

    const document = globalScope.document;
    const autoFilled = new WeakMap();
    const extraComponents = () => document.getElementById('additionalComponents');
    const releaseRows = () => document.getElementById('releaseRows');
    const componentSuffix = index => index === 1 ? '' : String(index);

    function getPayloadKey() {
        return new URLSearchParams(globalScope.location.search).get('payload') || '';
    }

    function readPayload() {
        const key = getPayloadKey();
        if (!key) {
            return null;
        }
        try {
            const rawPayload = globalScope.localStorage.getItem(key);
            globalScope.localStorage.removeItem(key);
            return rawPayload ? JSON.parse(rawPayload) : null;
        } catch (error) {
            console.error('Не удалось открыть заявку на компоненты крови', error);
            return null;
        }
    }

    function normalizeDateForInput(value) {
        const rawValue = String(value || '').trim();
        if (!rawValue) {
            return '';
        }
        const isoMatch = rawValue.match(/(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?=\D|$)/);
        if (isoMatch) {
            return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
        }
        const ruMatch = rawValue.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
        return ruMatch
            ? `${ruMatch[3]}-${ruMatch[2].padStart(2, '0')}-${ruMatch[1].padStart(2, '0')}`
            : '';
    }

    function setValue(id, value) {
        const control = globalScope.document.getElementById(id);
        if (control) {
            control.value = String(value || '');
        }
    }

    function calculateAge(birthDate, referenceDate) {
        const normalizedBirthDate = normalizeDateForInput(birthDate);
        const normalizedReferenceDate = normalizeDateForInput(referenceDate);
        if (!normalizedBirthDate || !normalizedReferenceDate) {
            return '';
        }
        const [birthYear, birthMonth, birthDay] = normalizedBirthDate.split('-').map(Number);
        const [year, month, day] = normalizedReferenceDate.split('-').map(Number);
        let age = year - birthYear;
        if (month < birthMonth || month === birthMonth && day < birthDay) {
            age -= 1;
        }
        return age >= 0 && age < 130 ? String(age) : '';
    }

    function syncPrintValue(controlId, outputId) {
        const control = globalScope.document.getElementById(controlId);
        const output = globalScope.document.getElementById(outputId);
        if (control && output) {
            output.textContent = control.value || '';
        }
    }

    function componentIndices() {
        return [1, ...Array.from(extraComponents()?.children || [], row => Number(row.dataset.releaseIndex))];
    }

    function syncReleaseField(id, value) {
        const field = document.getElementById(id);
        if (field && (!field.value || field.value === autoFilled.get(field))) {
            field.value = value;
            autoFilled.set(field, value);
        }
    }

    function syncReleasedComponent(index = 1) {
        const suffix = componentSuffix(index);
        const componentId = 'componentName' + suffix;
        const name = document.getElementById(componentId)?.value || '';
        syncReleaseField('releasedComponent' + index, name);
        syncPrintValue(componentId, 'componentPrintValue' + suffix);
        syncBloodGroupForRow(index);
    }

    function syncBloodGroupForRow(index) {
        const abo = document.getElementById('recipientAbo')?.value || '';
        const rh = document.getElementById('recipientRh')?.value || '';
        const hasComponent = document.getElementById('componentName' + componentSuffix(index))?.value;
        const bloodGroup = index === 1 || hasComponent ? [abo, rh].filter(Boolean).join(' ') : '';
        syncReleaseField('releasedBloodGroup' + index, bloodGroup);
    }

    function syncReleasedBloodGroup() {
        for (const index of componentIndices()) syncBloodGroupForRow(index);
    }

    function clearRow(row) {
        for (const control of row.querySelectorAll('[data-user-field]')) control.value = '';
        for (const output of row.querySelectorAll('output')) output.textContent = '';
    }

    function bindComponent(index) {
        const suffix = componentSuffix(index);
        document.getElementById('componentName' + suffix)?.addEventListener('change', () => syncReleasedComponent(index));
        document.getElementById('indication' + suffix)?.addEventListener('change', () => {
            syncPrintValue('indication' + suffix, 'indicationPrintValue' + suffix);
        });
    }

    function addComponent() {
        const components = extraComponents();
        const table = releaseRows();
        let index = (Number(components.lastElementChild?.dataset.releaseIndex) || 1) + 1;
        // A release row filled separately must not be assigned to a new request item.
        while (Array.from(table.rows[index - 1]?.querySelectorAll('input') || []).some(input => input.value)) {
            index += 1;
        }
        if (!table.rows[index - 1]) {
            const release = table.rows[2].cloneNode(true);
            for (const field of release.querySelectorAll('[id]')) field.id = field.id.replace(/3$/, String(index));
            clearRow(release);
            table.append(release);
        }
        const component = document.getElementById('firstComponent').cloneNode(true);
        component.removeAttribute('id');
        component.dataset.releaseIndex = index;
        component.setAttribute('aria-label', 'Трансфузионная среда ' + (components.children.length + 2));
        for (const field of component.querySelectorAll('[id]')) field.id += index;
        for (const label of component.querySelectorAll('label[for]')) label.htmlFor += index;
        clearRow(component);
        components.append(component);
        bindComponent(index);
        document.getElementById('removeComponent').hidden = false;
        document.getElementById('componentName' + index).focus();
    }

    function removeLastComponent() {
        const components = extraComponents();
        const component = components.lastElementChild;
        if (!component) return;

        const index = Number(component.dataset.releaseIndex);
        const table = releaseRows();
        const release = table.rows[index - 1];
        const fields = Array.from(release.querySelectorAll('input'));
        const hasManualData = fields.some(field => field.value && field.value !== autoFilled.get(field));
        if (!hasManualData) {
            clearRow(release);
            if (index > 3 && release === table.lastElementChild) release.remove();
        }
        for (const field of fields) autoFilled.delete(field);
        component.remove();
        document.getElementById('removeComponent').hidden = !components.children.length;
        document.getElementById('addComponent').focus();
    }

    function dateToPrint(value) {
        const normalized = normalizeDateForInput(value);
        if (!normalized) {
            return '';
        }
        const [year, month, day] = normalized.split('-');
        return `${day}.${month}.${year}`;
    }

    function preparePrintControls() {
        for (const index of componentIndices()) {
            const suffix = componentSuffix(index);
            syncPrintValue('componentName' + suffix, 'componentPrintValue' + suffix);
            syncPrintValue('indication' + suffix, 'indicationPrintValue' + suffix);
        }
        const releaseCount = releaseRows()?.rows.length || 3;
        for (let index = 1; index <= releaseCount; index += 1) {
            syncPrintValue('releasedComponent' + index, 'releasedComponentPrint' + index);
        }
        for (const control of globalScope.document.querySelectorAll('input[type="date"]')) {
            control.dataset.originalInputType = control.type;
            control.dataset.originalInputValue = control.value;
            control.type = 'text';
            control.value = dateToPrint(control.value);
        }
    }

    function restorePrintControls() {
        for (const control of globalScope.document.querySelectorAll('input[data-original-input-type]')) {
            control.type = control.dataset.originalInputType;
            control.value = control.dataset.originalInputValue;
            delete control.dataset.originalInputType;
            delete control.dataset.originalInputValue;
        }
    }

    function defaultRequestDate(payload) {
        return normalizeDateForInput(payload?.generatedAt) || new Date().toISOString().slice(0, 10);
    }

    function render(payload) {
        const patient = payload?.patient || {};
        const requestDate = defaultRequestDate(payload);
        const birthDate = normalizeDateForInput(patient.birthDate);

        setValue('patientFullName', patient.fullName);
        setValue('patientBirthDate', birthDate);
        setValue('patientHistoryNumber', patient.historyNumber);
        setValue('department', patient.department);
        setValue('diagnosis', patient.diagnosis);
        setValue('requestDoctor', patient.doctorName);
        setValue('recipientAbo', patient.bloodGroupAbo);
        setValue('recipientRh', patient.bloodGroupRh);
        setValue('patientAge', calculateAge(birthDate, requestDate));
        setValue('requestDate', requestDate);
        syncPrintValue('indication', 'indicationPrintValue');
        for (const index of componentIndices()) syncReleasedComponent(index);
        globalScope.document.getElementById('payloadWarning')?.classList.toggle('hidden', !!payload);
    }

    function clearEnteredData(payload) {
        for (const control of globalScope.document.querySelectorAll('[data-user-field]')) {
            control.value = '';
        }
        extraComponents()?.replaceChildren();
        const table = releaseRows();
        while (table && table.rows.length > 3) table.deleteRow(-1);
        const remove = document.getElementById('removeComponent');
        if (remove) remove.hidden = true;
        render(payload);
    }

    const api = {
        normalizeDateForInput,
        calculateAge,
        render,
        clearEnteredData,
        syncReleasedComponent,
        syncReleasedBloodGroup,
        preparePrintControls,
        restorePrintControls
    };
    globalScope.__FillBARSBloodRequest__ = api;

    globalScope.document.addEventListener('DOMContentLoaded', () => {
        const payload = readPayload();
        document.getElementById('addComponent')?.addEventListener('click', addComponent);
        document.getElementById('removeComponent')?.addEventListener('click', removeLastComponent);
        render(payload);
        globalScope.document.getElementById('printButton')?.addEventListener('click', () => globalScope.print());
        bindComponent(1);
        globalScope.document.getElementById('recipientAbo')?.addEventListener('change', syncReleasedBloodGroup);
        globalScope.document.getElementById('recipientRh')?.addEventListener('change', syncReleasedBloodGroup);
        globalScope.document.getElementById('patientBirthDate')?.addEventListener('change', () => {
            setValue('patientAge', calculateAge(
                globalScope.document.getElementById('patientBirthDate')?.value,
                globalScope.document.getElementById('requestDate')?.value
            ));
        });
        globalScope.document.getElementById('requestDate')?.addEventListener('change', () => {
            setValue('patientAge', calculateAge(
                globalScope.document.getElementById('patientBirthDate')?.value,
                globalScope.document.getElementById('requestDate')?.value
            ));
        });
        globalScope.document.getElementById('clearButton')?.addEventListener('click', () => {
            if (globalScope.confirm('Очистить все введённые данные, кроме данных пациента и текущей даты?')) {
                clearEnteredData(payload);
            }
        });
        globalScope.document.getElementById('closeButton')?.addEventListener('click', () => globalScope.close());
        globalScope.addEventListener('beforeprint', preparePrintControls);
        globalScope.addEventListener('afterprint', restorePrintControls);
    });
})(globalThis);
