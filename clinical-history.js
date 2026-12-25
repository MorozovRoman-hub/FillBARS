(() => {
    'use strict';

    if (globalThis.FillBARSClinicalHistory) return;
    globalThis.FillBARSClinicalHistory = true;
    if (window.frameElement?.matches('[data-fillbars-background], [data-fillbars-patient-details]')) return;

    const historySelector = '.hosp_history_new';
    const diarySelector = '[cmptype="Form"][formname="UniversalTemplate/UniversalTemplate"]';
    const clinicalServices = new Set([
        'дневник врача',
        'дневник дежурного врача',
        'осмотр лечащим врачом',
        'осмотр врачом-специалистом',
        'осмотр заведующим отделением',
        'осмотр лечащим врачом совместно с врачом-специалистом',
        'осмотр лечащим врачом совместно с заведующим отделением'
    ]);
    const caption = 'Шкалы, формулы и классификации';
    const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const buttons = new WeakMap();

    function render() {
        const histories = [...document.querySelectorAll(historySelector)].filter(visible);
        const history = histories.length === 1 ? histories[0] : null;
        const anchor = history?.querySelector('[name="HH_PREF_NUMB"]') || history?.querySelector('[name="PAT_FIO"]');
        renderButton(history, anchor, 'data-fillbars-clinical-history');

        const editors = [...document.querySelectorAll(diarySelector)].filter(visible);
        const editor = editors.length === 1 ? editors[0] : null;
        const noteField = editor?.querySelector('[template_field="S_DNEVNIK"], [template_field="OBOSN_DIAG_763"]');
        const clinicalEditor = noteField && supportsClinicalService(serviceName(editor)) ? editor : null;
        renderButton(clinicalEditor, clinicalEditor?.querySelector('[name="Btn_SaveClose"]') || noteField, 'data-fillbars-clinical-diary');
    }

    function serviceName(editor) {
        const control = editor.querySelector('[name="Ctrl_SERVICE"]');
        if (!control) return '';
        const select = control.matches('select') ? control : control.querySelector('select');
        const input = control.matches('input:not([type="hidden"])') ? control : control.querySelector('input:not([type="hidden"])');
        const value = select ? select.selectedOptions[0]?.textContent : input?.value ?? control.textContent;
        return (value || '').replace(/\s+/g, ' ').replace(/[‐‑–]/g, '-').trim().toLowerCase();
    }

    function supportsClinicalService(name) {
        if (clinicalServices.has(name)) return true;
        const [first, ...others] = name.split(/\s*,\s*/);
        return first.startsWith('осмотр ') && clinicalServices.has(first) && others.length > 0
            && others.every(role => clinicalServices.has(role.startsWith('осмотр ') ? role : `осмотр ${role}`));
    }

    function renderButton(surface, anchor, marker) {
        const selector = `[${marker}]`;
        for (const button of document.querySelectorAll(selector)) {
            if (!surface || buttons.get(button) !== surface || !surface.contains(button)) button.remove();
        }
        if (!surface || surface.querySelector(selector)) return;

        const button = document.createElement('button');
        buttons.set(button, surface);
        button.type = 'button';
        button.setAttribute(marker, '');
        button.textContent = 'f';
        button.title = caption;
        button.setAttribute('aria-label', caption);
        button.style.cssText = 'display:inline-grid;place-items:center;vertical-align:middle;'
            + 'margin-inline:6px;min-width:30px;min-height:28px;padding:0 6px;cursor:pointer;'
            + 'border:1px solid #c8d1da;border-radius:4px;background:#eef3f7;color:#314151;'
            + 'font:italic 700 20px/1 Georgia,serif';
        button.addEventListener('click', async event => {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled) return;
            button.disabled = true;
            button.textContent = 'f';
            button.title = caption;
            try {
                const response = await chrome.runtime.sendMessage({ type: 'fillbars-open-clinical-tools', fromHistory: true });
                if (!response?.ok) throw new Error('clinical_tab_unavailable');
            } catch {
                button.textContent = 'f!';
                button.title = 'Не удалось открыть шкалы. Обновите вкладку БАРС и повторите попытку.';
            } finally {
                button.setAttribute('aria-label', button.title);
                button.disabled = false;
            }
        });
        if (anchor && !anchor.matches('td, th, tr, tbody, table')) {
            const control = anchor.closest('a, button');
            (control && surface.contains(control) ? control : anchor).after(button);
        } else if (anchor?.matches('td, th')) {
            anchor.append(button);
        } else {
            surface.prepend(button);
        }
    }

    let frame;
    function scheduleRender() {
        if (frame || !window.document?.documentElement) return;
        frame = requestAnimationFrame(() => { frame = undefined; render(); });
    }
    new MutationObserver(scheduleRender).observe(document.documentElement, {
        childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'name', 'value']
    });
    document.addEventListener('change', event => {
        if (event.target.closest?.('[name="Ctrl_SERVICE"]')) scheduleRender();
    });
    render();
})();
