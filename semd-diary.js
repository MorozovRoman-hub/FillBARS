// MAIN world. Only a trusted, explicit row click can request the native signature.
(() => {
    'use strict';
    const version = '6.2.68';
    if (window.FillBARSSemd?.version === version) return;
    window.FillBARSSemd?.stop?.();
    const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
    const id = v => /^[1-9]\d*$/.test(clean(v)) && (typeof v !== 'number' || Number.isSafeInteger(v)) ? clean(v) : '';
    const visible = el => el?.getClientRects?.().length && getComputedStyle(el).visibility === 'visible';
    const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
    const unique = list => list.length === 1 ? list[0] : null;
    // DForm attaches itself to containerForm and links back to its DPage.
    // getPage() can still point at the archive after the signing dialog opens.
    const nativeSignForm = form => /^(?:Forms\/)?EHR\/sign(?:\.frm)?$/i.test(form?.form?.name || '');
    function dialogOwner() {
        const combo = unique(all(document, '[name="CERTS"]'));
        for (let root = combo?.parentElement; root && root !== document.body; root = root.parentElement) {
            const form = root.form, owner = form?.page;
            if (!owner || form.containerForm !== root || owner.form !== form) continue;
            if (owner.destroyed || !nativeSignForm(owner) || control(owner, 'CERTS') !== combo) return null;
            const sign = control(owner, 'SIGN_DOC');
            return visible(sign) && root.contains(sign) ? owner : null;
        }
        return null;
    }
    const page = () => {
        const current = window.getPage?.();
        const modal = window.SYS_pages_window?.at?.(-1);
        if (nativeSignForm(modal) && visible(control(modal,'SIGN_DOC')) && visible(control(modal,'CERTS'))) return modal;
        if (!nativeSignForm(current) && (!modal || modal.form?.name === 'Visit/ehr/tab')) {
            const owner = dialogOwner();
            if (owner) return owner;
        }
        if (modal && modal !== current && visible(control(modal, 'SIGN_DOC')) &&
            visible(control(modal, 'CERTS')) && !visible(control(current, 'SIGN_DOC'))) return modal;
        return current;
    };
    // The D3 version of EHR/sign has a separate footer, not a table row.
    // Resolve both controls from this form only, never from another window.
    function d3Footer(form) {
        if (!nativeSignForm(form)) return null;
        const owner = form.form.containerForm;
        const named = key => attempt(() => form.getControlByName(key, false)) || attempt(() => form.getControl(key));
        const combo = named('CERTS'), button = named('ButtonSign');
        const root = combo?.closest?.('.signForm') || button?.closest?.('.signForm') ||
            (owner?.matches?.('.signForm') ? owner : owner && unique(all(owner,'.signForm')));
        if (!root?.isConnected || !visible(root)) return null;
        const footer = unique(all(root, 'section.sign_footer'));
        if (!footer) return null;
        const cert = unique(all(footer, '[name="CERTS"][cmptype="ComboBox"]'));
        const sign = unique(all(footer, '[name="ButtonSign"][cmptype="Button"]'));
        if (!cert || !sign || cert.parentElement !== sign.parentElement ||
            (visible(combo) && combo !== cert) || (visible(button) && button !== sign)) return null;
        return {root, cert, sign};
    }
    const control = (form, name) => {
        if (name === 'SIGN_DOC' || name === 'CERTS') {
            const d3 = d3Footer(form);
            if (d3) return name === 'SIGN_DOC' ? d3.sign : d3.cert;
        }
        const named = form?.getControlByName?.(name, false);
        if (!['SIGN_DOC','CERTS'].includes(name) || visible(named)) return named;
        const root = form?.form?.containerForm;
        if (!root?.isConnected || root === document.body || !nativeSignForm(form)) return named;
        const matches = all(root, '[name="' + name + '"]');
        if (matches.length || name !== 'SIGN_DOC') return unique(matches);
        if (root.form !== form.form || root.form.page !== form) return null;
        const combo = control(form, 'CERTS');
        if (!visible(combo) || !root.contains(combo)) return null;
        const button = unique(all(root, '[cmptype="Button"],button,input[type="button"]')
            .filter(b => /^Подписать$/i.test(clean(b.textContent) || clean(b.value) || clean(b.getAttribute('caption')))));
        const row = button?.closest('tr');
        return row && root.contains(row) && row.contains(combo) ? button : null;
    };
    const protocolMode = '@instrumental-protocol';
    const date = form => clean(form?.getVar?.('SYS_DATE'));
    let queue = [], busy = false, stopped = false, panel, toolbar, owner, day, takeBatch;
    let preference = null, certificateButton;
    const attempted = new Set();

    function blue(color) {
        const [r, g, b, alpha = 1] = (color.match(/[\d.]+/g) || []).map(Number);
        return alpha > 0 && b > r + 30 && b > g;
    }

    function signed(row) {
        for (const el of row.querySelectorAll('*')) {
            if (el.closest('[data-fillbars-epicrisis], [data-fb-semd]') ||
                el.querySelector('[data-fillbars-epicrisis]')) continue;
            const hint = clean(el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('alt'));
            if (/^(?:(?:протокол|документ|сэмд)\s+)?подписан(?:о|а)?(?:\s|[.,:]|$)/i.test(hint) && visible(el)) return true;
            if (el.matches('img[alt="Э"], img[title="Э"], [role="img"][aria-label="Э"]') && visible(el)) return true;
            if (!(clean(el.textContent) === 'Э' || hint === 'Э') || !visible(el)) continue;
            for (let badge = el; badge && badge !== row; badge = badge.parentElement) {
                const style = getComputedStyle(badge);
                if (blue(style.backgroundColor) || style.backgroundImage.match(/rgba?\([^)]+\)/g)?.some(blue)) return true;
                if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') break;
            }
        }
        return false;
    }

    function entry(row) {
        const data = row?.clone?.data;
        const visit = id(data?.VISIT), patient = id(data?.PATIENT_ID), key = id(data?.ID);
        const link = row.querySelector('[name="PAT_LINK"]');
        if (!visit || !patient || !key || id(row.getAttribute('keyvalue')) !== key ||
            (link?.getAttribute('keyvalue') && id(link.getAttribute('keyvalue')) !== patient) ||
            !visible(link) || !clean(data.PATIENT_FIO) || clean(link.textContent) !== clean(data.PATIENT_FIO)) return;
        const edit = unique(all(row, '[name="HL"], [name="nHyperlink"] a, a[onclick*="ADD_VISITS_BEFORE"]')
            .filter(a => /редактир|^изменить$/i.test(clean(a.textContent))));
        if (!edit) return;
        const label = [data.TIMER, data.PATIENT_FIO, data.PATIENT_BIRTHDATE, data.SERVICES_SE_NAME || data.TOTAL]
            .map(clean).filter(Boolean).join(' · ');
        return { row, link, edit, visit, patient, key, label,
            token: JSON.stringify([key, visit, patient, label, id(data.VISIT_EMPLOYER), id(data.SERVICE_ID)]) };
    }

    function entries(grid, signedVisits = new Set()) {
        const rows = all(grid, 'tr[keyvalue]');
        for (const row of rows) {
            const visit = id(row.clone?.data?.VISIT);
            if (visit && signed(row)) signedVisits.add(visit);
        }
        const list = rows.map(entry).filter(item => item && !signedVisits.has(item.visit));
        const seen = new Set();
        return list.filter(item => !seen.has(item.visit) && seen.add(item.visit));
    }

    function button(title, action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = title;
        b.dataset.fbSemd = '';
        b.style.cssText = 'background:#096683;color:white;border:0;border-radius:4px;padding:3px 7px;margin:1px 5px;font:12px Arial;cursor:pointer;white-space:nowrap';
        b.onmousedown = e => e.stopPropagation();
        b.onclick = e => { e.preventDefault(); e.stopPropagation(); if (!busy && !stopped) action(e); };
        return b;
    }

    let checking = null;
    const fingerprint = value => {
        const hex = clean(value).replace(/[\s\u200e\u200f]/g, '').toUpperCase();
        return /^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(hex) ? hex : '';
    };
    const attempt = read => { try { return read(); } catch { return undefined; } };
    const optionValue = o => o?.getAttribute?.('value') || o?.value || o?.getAttribute?.('keyvalue') ||
        attempt(() => window.ComboItem_GetValue(o));
    const certControl = form => [attempt(() => control(form, 'CERTS')), attempt(() => form.getControl('CERTS'))]
        .find(visible) || unique(all(document, '[name="CERTS"]'));
    const certOptions = combo => [...(combo.options?.length ? combo.options :
        attempt(() => window.ComboBox_getTable(window.ComboBox_getDropList(combo)).rows) ||
        combo.querySelectorAll('[cmptype="ComboItem"],option'))]
        .filter(o => !o.hasAttribute?.('sample') && !o.disabled && !o.matches?.('[disabled],[enabled="false"],[aria-disabled="true"]'));
    const validUntil = o => {
        const expiry = o?._certValidToDate ?? o?.validToDate ?? o?.ValidToDate;
        return expiry ? new Date(expiry).getTime() : NaN;
    };
    function certificateState(form) {
        const combo = certControl(form);
        if (!visible(combo)) return { error: 'Не найдено поле сертификата БАРС.' };
        const options = certOptions(combo);
        const value = optionValue;
        const raw = [attempt(() => form.getValue('CERTS')), combo.storedValue, combo.getAttribute('keyvalue'),
            value(combo.selected_item), combo.matches('select') ? combo.value : null,
            attempt(() => window.ComboBox_GetValue(combo)),
            attempt(() => window.D3Api.ComboBoxCtrl.getValue(combo))].map(clean).filter(Boolean);
        if (raw.some(v => /^(?:rutoken-|Простая ЭП|0$)/i.test(v))) return { error: 'Нужен сертификат КриптоПро.' };
        const ids = new Set(raw.map(fingerprint).filter(Boolean));
        if (ids.size > 1) return { error: 'Данные выбранного сертификата расходятся.' };
        const cert = [...ids][0] || (!raw.length && options.length === 1 && fingerprint(value(options[0])));
        if (!cert) return { error: 'БАРС не передал отпечаток сертификата.' };
        const option = options.find(o => fingerprint(value(o)) === cert) ||
            attempt(() => window.ComboBox_getItemByValue(combo, raw[0] || cert)?.option);
        const until = validUntil(option);
        if (until <= Date.now()) return { error: 'Срок действия сертификата истёк.' };
        return { cert, until, selected: ids.size === 1 };
    }

    // Some BARS layouts omit validity dates. Look up only the selected public
    // certificate by thumbprint in the current user's read-only personal store.
    async function verifyCertificate(state) {
        if (!state.cert) return false;
        if (Number.isFinite(state.until)) return state.until > Date.now();
        if (state.cert.length !== 40 || !window.cadesplugin?.CreateObjectAsync) return false;
        let store;
        try {
            store = await window.cadesplugin.CreateObjectAsync('CAdESCOM.Store');
            await store.Open(2, 'My', 0);
            const matches = await (await store.Certificates).Find(0, state.cert);
            if (Number(await matches.Count) !== 1) return false;
            const match = await matches.Item(1);
            return fingerprint(await match.Thumbprint) === state.cert &&
                new Date(await match.ValidFromDate).getTime() <= Date.now() &&
                new Date(await match.ValidToDate).getTime() > Date.now();
        } catch { return false; }
        finally { try { await store?.Close(); } catch {} }
    }

    function signingForm(form) {
        return nativeSignForm(form) ||
            (visible(control(form, 'SIGN_DOC')) && visible(control(form, 'CERTS')) &&
             form?.getVar?.('EHR_UNIT') === 'VISITS' && !!id(form.getVar('EHR_UNIT_ID')));
    }

    // EHR/get_doc returns either an inline EHR or a list of
    // UNIT:UNIT_ID:STATE_ID:DOC_TYPE[:HTML_BASE64] records.
    function documentState(form, archive = null, protocolOnly = false) {
        if (!signingForm(form) || typeof form.getVar !== 'function') return { error: 'Не распознана форма СЭМД.' };
        const get = name => form.getVar(name);
        const nativeSign = control(form, 'SIGN_DOC');
        const container = form.form?.containerForm;
        const d3 = d3Footer(form);
        const root = d3?.root || nativeSign?.closest('.WinContent, [role="dialog"], .window') ||
            (container?.contains?.(nativeSign) ? container : document.body);
        const warn = d3?.root.querySelector('[name="WARN"]') || control(form, 'WARN');
        if (clean(get('CDA_ERRORS')) || (visible(warn) && clean(warn.textContent)) ||
            (root.textContent.includes('При формировании документов возникли') &&
                all(root, 'div,span,td,label').some(el => !el.children.length &&
                    /При формировании документов возникли ошибки и\/или предупреждения/i.test(clean(el.textContent))))) {
            return { error: 'В БАРС есть ошибки или предупреждения. Откройте подробности.', review: true };
        }
        const captions = all(root, d3 ? '.ctrl_pageControlTabs > [cmptype="TabSheet"]' :
            '[cmptype="TabButton"], [role="tab"], [onclick*="showTab"]').map(el => clean(el.textContent));
        if (captions.some(t => /^Протокол инструментального исследования/i.test(t)) &&
            captions.some(t => /^Направление на консультацию/i.test(t))) {
            return { error: 'В форме есть протокол и направление. Проверьте обе вкладки.', review: true };
        }
        if (get('EHR_AUTO_SIGN') == 1) return { error: 'В БАРС уже включена автоматическая подпись.' };
        if (get('EHR_UNIT') !== 'VISITS') return { error: 'БАРС не связал документ с визитом.' };
        const visit = id(get('EHR_UNIT_ID'));
        if (!visit || (clean(get('VISIT')) && id(get('VISIT')) !== visit))
            return { error: 'Не совпадает номер визита.' };
        // EHR/docs_subform passes MainForm.vars to the native signing form.
        // Only use the current form's own values, never a previous visit's archive.
        const fields = {};
        for (const key of ['EHR_IDS','EHR','EHR_DOC_TYPE','EHR_STATE_ID']) {
            const value = get(key);
            const local = Object.hasOwn(form.vars || {}, key) ? form.vars[key] : null;
            if (value != null && value !== '' && local != null && local !== '' && String(value) !== String(local))
                return { error: 'Данные СЭМД в форме расходятся. Проверьте документ вручную.' };
            fields[key] = value == null || value === '' ? local : value;
        }
        const tabs = captions.map(t => /^Документ\s+№?\s*(\d+)$/i.exec(t)?.[1]).filter(Boolean);
        const singleProtocol = captions.length === 2 && tabs.length === 1 &&
            captions.some(t => /^Протокол инструментального исследования(?:\s*\(Редакция\s+\d+\))?$/i.test(t));
        let groupType = '';
        if (d3) {
            const docs = unique(all(root, '[name="docsPage"]'));
            const group = docs && unique([...docs.querySelectorAll(':scope > .ctrl_pageControlTabPage[isclone="1"]')]);
            const cda = group && unique(all(group, '[name="cdaPage"]'));
            const table = cda && unique(all(cda, 'table.cdaDocTable'));
            groupType = id(group?.getAttribute('repkeyvalue'));
            if (!singleProtocol || !groupType || !cda || !table || !visible(group) ||
                group.getAttribute('keyfield') !== 'EDF_TYPE' ||
                !unique(all(docs, ':scope > .div_ul .ctrl_pageControlTabs > [cmptype="TabSheet"].active')) ||
                !unique(all(cda, ':scope > .div_ul .ctrl_pageControlTabs > [cmptype="TabSheet"].active')) ||
                !id(get('PATIENT_ID')) || id(get('VISIT')) !== visit)
                return {error:'Не подтверждён один активный протокол БАРС. Проверьте вкладки.', review:true};
        }
        if (protocolOnly && !singleProtocol)
            return { error: 'Не подтверждён один протокол инструментального исследования.' };
        // Some signing dialogs leave the generated list on the originating archive.
        // Require a fresh list and match its state ID to the visible document tab.
        if (archive) {
            const ids = archive.getVar('EHR_IDS');
            if (archive.getVar('EHR_UNIT') !== 'VISITS' || id(archive.getVar('EHR_UNIT_ID')) !== visit ||
                id(archive.getVar('VISIT')) !== visit || id(archive.getVar('PATIENT_ID')) !== id(get('PATIENT_ID')) ||
                archive.getVar('EHR_AUTO_SIGN') == 1 || clean(archive.getVar('CDA_ERRORS')) ||
                (ids && fields.EHR_IDS && ids !== fields.EHR_IDS))
                return { error: 'Данные архива и формы подписи расходятся.' };
            if (ids && !fields.EHR_IDS && !fields.EHR) {
                if (!singleProtocol || typeof ids !== 'string' || ids.split(':')[2] !== tabs[0])
                    return { error: 'Не удалось сверить номер СЭМД с архивом.' };
                fields.EHR_IDS = ids;
            }
        }
        const list = fields.EHR_IDS;
        let type = clean(fields.EHR_DOC_TYPE), state = id(fields.EHR_STATE_ID);
        const inline = fields.EHR;
        if (list != null && list !== '') {
            if (typeof list !== 'string') return { error: 'Не распознан формат списка СЭМД.' };
            if (list.includes(';')) return { error: 'В списке несколько записей. Проверьте каждую.', review: true };
            const fields = list.split(':');
            const [unit, unitId, stateId, docType] = fields;
            if (![4, 5].includes(fields.length) || !id(stateId) || !/^[\w.-]+$/.test(docType))
                return { error: 'Не удалось прочитать номер и тип СЭМД.' };
            if (unit !== 'VISITS' || unitId !== visit) return { error: 'СЭМД относится к другому визиту.' };
            if ((state && state !== stateId) || (type && type !== docType) || inline)
                return { error: 'БАРС передал неоднозначные данные документа.' };
            type = docType;
            state = stateId;
        } else if (d3 && !inline) {
            // D3 builds CDA tabs rather than populating the legacy EHR_IDS.
            type = type || 'D3-' + groupType;
        } else if (typeof inline !== 'string' || !inline.trim()) {
            return { error: 'Не удалось сверить открытый СЭМД. Подпишите его вручную.', review: true };
        }
        if (!type) return { error: 'БАРС не передал тип СЭМД.' };
        if (tabs.length > 1) return { error: 'Открыто несколько СЭМД. Проверьте каждый.', review: true };
        if (tabs.length && state && tabs[0] !== state) return { error: 'Номер на вкладке отличается от номера СЭМД.' };
        return { type, visit, state: state || tabs[0], payload: list || inline, groupType, button:d3?.sign };
    }

    function sameDocument(first, next) {
        return !next.error && first.type === next.type && first.visit === next.visit &&
            first.state === next.state && first.payload === next.payload &&
            first.groupType === next.groupType && first.button === next.button;
    }

    // Alternate layouts render the certificate strip in a nested form. Text alone
    // may show the setup control, but must never authorize a signature.
    function visibleSignatureDialog() {
        const root = document.body;
        if (!root?.textContent.includes('Подписываемые документы')) return false;
        const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let title = false, cert = false;
        while (nodes.nextNode()) {
            const node = nodes.currentNode;
            if (node.length > 100) continue;
            const label = clean(node.nodeValue);
            if (label === 'Подписываемые документы' && visible(node.parentElement)) title = true;
            if (/^Выберите сертификат\s*:?$/i.test(label) && visible(node.parentElement)) cert = true;
            if (title && cert) return true;
        }
        return false;
    }

    function certificateChoices(form) {
        const combo = certControl(form);
        if (!visible(combo)) return [];
        const options = certOptions(combo);
        if (!options.length) {
            const state = certificateState(form);
            if (!state.selected || !state.cert) return [];
            return [{cert:state.cert, until:state.until, label:clean(attempt(() => form.getCaption('CERTS'))).slice(0,200)}];
        }
        const choices = options.map(o => ({
            cert: fingerprint(optionValue(o)), until: validUntil(o),
            label: clean(attempt(() => window.ComboItem_GetCaption(o)) || o.label || o.textContent || o._certSubjectName).slice(0, 200)
        }));
        return choices.filter(c => c.cert && !(c.until <= Date.now()) &&
            choices.filter(other => other.cert === c.cert).length === 1);
    }

    // The popup receives public certificate labels and the document type only.
    async function certificateSettings(cert, type) {
        if (stopped) return;
        if (busy || checking) return { pending:true };
        if (preference?.type) return { active: preference.cert, enabled: true };
        const form = page();
        if (!signingForm(form) && !visibleSignatureDialog()) return preference && { active: preference.cert, enabled:false };
        const choices = certificateChoices(form);
        const doc = attempt(() => documentState(form));
        const confirmed = doc && !doc.error && visible(control(form, 'SIGN_DOC')) &&
            visible(control(form, 'CERTS')) ? doc.type : '';
        if (!cert) return { choices, type: confirmed, saved: preference?.cert, error:doc?.error };
        const target = choices.find(c => c.cert === cert);
        if (!target || type !== confirmed || !await verifyCertificate(target) ||
            stopped || busy || checking || preference?.type || page() !== form ||
            (type && !sameDocument(doc, documentState(form))) || !certificateChoices(form).some(c => c.cert === cert))
            return { error: 'Не удалось подтвердить сертификат или документ. Проверьте форму БАРС.' };
        return { cert, type };
    }

    function showCertificateChoice(form) {
        if (certificateButton?.isConnected && certificateButton.fbForm === form) return;
        certificateButton?.remove();
        certificateButton = button('Запомнить для подписи из списка', event => {
            if (!event.isTrusted || page() !== form) return;
            if (preference?.type) {
                preference = null;
                certificateButton.textContent = 'Запомнить для подписи из списка';
                return;
            }
            const b = certificateButton;
            if (checking) return;
            b.disabled = true;
            b.textContent = 'Проверяю сертификат…';
            checking = (async () => {
                const state = certificateState(form);
                if (state.error) { b.textContent = state.error; return; }
                const doc = documentState(form);
                if (doc.error && !doc.review) { b.textContent = doc.error; return; }
                if (preference && preference.cert !== state.cert) {
                    b.textContent = 'Сертификат изменился. Сначала сбросьте выбор в дневнике.';
                    return;
                }
                if (!await verifyCertificate(state)) {
                    b.textContent = 'Срок действия не подтверждён. Подпишите в БАРС вручную.';
                    return;
                }
                if (stopped || b !== certificateButton || !b.isConnected || page() !== form ||
                    certificateState(form).cert !== state.cert || (!doc.review && !sameDocument(doc, documentState(form)))) {
                    b.textContent = 'Форма изменилась. Повторите проверку.';
                    return;
                }
                preference = { cert: state.cert, type: doc.type || '' };
                if (doc.review) {
                    b.textContent = 'Сертификат запомнен. ' + doc.error;
                    b.title = 'Быстрая подпись пока выключена. Включите её для одного протокола без предупреждений.';
                    return;
                }
                b.textContent = 'Отключить подпись из списка';
            })().catch(() => { b.textContent = 'Не удалось прочитать данные формы. Подпишите вручную.'; })
                .finally(() => { b.disabled = false; checking = null; });
        });
        certificateButton.fbForm = form;
        certificateButton.dataset.fbSemdPreference = '';
        if (preference) certificateButton.textContent = preference.type ? 'Отключить подпись из списка' : 'Включить быструю подпись для этого типа СЭМД';
        certificateButton.title = 'Следующие документы этого типа можно подписать без просмотра в этой вкладке. Текущий документ подпишите вручную.';
        certificateButton.onmouseenter = () => {
            if (preference?.type) return;
            try {
                const hasCertificate = !!certificateState(form).cert;
                const doc = documentState(form);
                certificateButton.title = (hasCertificate ? 'Сертификат распознан. ' : 'Сертификат не подтверждён. ') +
                    (doc.error || 'Распознан один СЭМД.');
            } catch { certificateButton.title = 'Не удалось прочитать параметры формы БАРС.'; }
        };
        // The native button cell has fixed dimensions in some BARS versions.
        certificateButton.style.cssText += ';position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;font:bold 14px Arial;border:2px solid white;box-shadow:0 2px 8px #0005;pointer-events:auto';
        document.body.append(certificateButton);
        if (typeof certificateButton.showPopover === 'function') {
            certificateButton.popover = 'manual';
            certificateButton.style.margin = '0';
            certificateButton.style.bottom = 'auto';
            certificateButton.style.right = 'auto';
            try { certificateButton.showPopover(); } catch { certificateButton.removeAttribute('popover'); }
        }
    }

    async function signFromRow(request, item, diary, editor, expectedDay, candidate = null, archive = null) {
        let selected = false, verified = false, firstDoc, reason, stableSince;
        try {
            const check = () => {
                if (request.cancelled || request.preference !== preference || !document.hasFocus() ||
                    document.hidden || date(diary) !== expectedDay || !item.row.isConnected ||
                    id(item.row.clone?.data?.VISIT) !== item.visit || id(item.row.clone?.data?.PATIENT_ID) !== item.patient ||
                    signed(item.row) || attempted.has(item.visit)) throw Error();
                const form = page();
                if (!candidate && form === editor) return;
                if (!form || !signingForm(form) || (candidate && candidate !== form)) throw Error();
                candidate = form;
                const sign = control(form, 'SIGN_DOC');
                if (!visible(sign) || !visible(control(form, 'CERTS'))) {
                    reason = 'Не загрузились кнопка подписи или поле сертификата.';
                    return;
                }
                const pending = form.form?.requestsCount;
                const d3 = d3Footer(form);
                // Window counters include the diary and archive. D3 exposes its own
                // form and controls, so gate on those and recheck after settling.
                const loading = d3
                    ? d3.root.matches('[aria-busy="true"]') || all(d3.root, '[aria-busy="true"],[role="progressbar"]').length > 0
                    : (pending == null && Number(window.SYS_countRequests) > 0) ||
                        Number(window.SYS_countShowState) > 0 || Number(window.SysRequetD3Count) > 0;
                if (Number(pending) > 0 || loading) {
                    stableSince = undefined;
                    reason = 'БАРС ещё загружает данные формы.';
                    return;
                }
                if (d3 && (!visible(d3.root.querySelector('[name="docsPage"]')) ||
                    !all(d3.root,'table.cdaDocTable').length || !clean(d3.cert.getAttribute('keyvalue')) && !certOptions(d3.cert).length)) {
                    stableSince = undefined;
                    reason = 'Ожидается протокол и список сертификатов в окне подписи.';
                    return;
                }
                reason = '';
                const protocolOnly = preference.type === protocolMode;
                const doc = documentState(form, archive, protocolOnly);
                if (doc.error) { reason = doc.error; throw Error(); }
                if (request.batch && !doc.state) { reason = 'Не подтверждён номер СЭМД.'; throw Error(); }
                if (firstDoc && !sameDocument(firstDoc, doc)) { reason = 'Документ изменился.'; throw Error(); }
                firstDoc = doc;
                if (!protocolOnly && doc.type !== preference.type) {
                    reason = 'Тип документа отличается от выбранного для быстрой подписи.';
                    throw Error();
                }
                if (doc.visit !== item.visit || id(form.getVar('VISIT')) !== item.visit ||
                    id(form.getVar('PATIENT_ID')) !== item.patient) {
                    reason = 'Не совпадает визит или пациент.';
                    throw Error();
                }
                if (clean(control(form, 'WARN')?.textContent)) {
                    reason = 'В форме есть предупреждение БАРС.';
                    throw Error();
                }
                if (!/^Подписать$/i.test(clean(sign.textContent) || clean(sign.value) || clean(sign.getAttribute('caption')))) {
                    reason = 'БАРС изменил назначение кнопки подписи.';
                    throw Error();
                }
                const state = certificateState(form);
                const current = clean(attempt(() => form.getValue('CERTS'))) ||
                    clean(d3Footer(form)?.cert.getAttribute('keyvalue'));
                if (!current || fingerprint(current) !== preference.cert) {
                    const combo = control(form, 'CERTS');
                    if (verified) throw Error();
                    if (selected) {
                        reason = 'БАРС не подтвердил смену сертификата.';
                        if (current) throw Error();
                        return;
                    }
                    if (!visible(combo) || combo.matches('[disabled],[enabled="false"],[aria-disabled="true"]')) return;
                    const target = certificateChoices(form).find(c => c.cert === preference.cert);
                    if ((current || certOptions(combo).length) && !target) {
                        reason = 'Выбранного в настройках сертификата нет в списке БАРС.';
                        throw Error();
                    }
                    if (!target && state.cert !== preference.cert &&
                        !window.ComboBox_getItemByValue?.(combo, preference.cert)?.option) return;
                    selected = true;
                    const option = certOptions(combo).find(o => fingerprint(optionValue(o)) === preference.cert);
                    form.setValue('CERTS', option ? optionValue(option) : preference.cert);
                    return;
                }
                if (state.cert !== preference.cert || !state.selected) {
                    reason = state.error || 'Не подтверждён выбранный сертификат.';
                    throw Error();
                }
                if (sign.disabled || sign.matches('[disabled],[enabled="false"],[enabled="0"],[aria-disabled="true"],.disabled,.ctrl_disabled')) {
                    stableSince = undefined;
                    reason = 'Кнопка «Подписать» остаётся неактивной.';
                    return;
                }
                if (d3) {
                    stableSince ??= performance.now();
                    if (performance.now() - stableSince < 450) return;
                }
                return verified ? sign : state;
            };
            const state = await waitFor(check);
            verified = await verifyCertificate(state);
            if (!verified) {
                reason = 'Не удалось подтвердить срок действия сертификата.';
                throw Error();
            }
            const ready = check();
            if (!ready) throw Error();
            if (stopped || request.cancelled || page() !== candidate || !ready.isConnected) return;
            attempted.add(item.visit);
            ready.click();
            return firstDoc.state;
        } catch {
            request.reason = reason || 'Не удалось подтвердить документ и сертификат.';
            // Never retry a signature or choose a replacement certificate.
            if (!stopped && !request.cancelled && candidate && page() === candidate) {
                const sign = control(candidate, 'SIGN_DOC');
                if (sign) {
                    const note = document.createElement('span');
                    note.textContent = 'Быстрая подпись не выполнена. ' + (reason || 'Проверьте документ и сертификат.') + ' ';
                    note.setAttribute('role','status');
                    const footer = d3Footer(candidate)?.root;
                    if (footer) {
                        note.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);width:max-content;max-width:85vw;white-space:normal;padding:10px;background:#fff3ce;color:#513900;z-index:2147483647;pointer-events:none';
                        footer.append(note);
                        setTimeout(() => note.remove(), 15000);
                    } else {
                        note.style.color = '#974000';
                        sign.before(note);
                    }
                }
            }
        }
    }

    function review(list) {
        panel?.remove();
        const dialog = panel = document.createElement('dialog');
        dialog.style.cssText = 'width:min(640px,85vw);max-height:75vh;overflow:auto;border:1px solid #85b7c8;border-radius:10px;padding:20px;font:15px/1.5 Arial;color:#153a49;background:white';
        const heading = document.createElement('strong');
        heading.textContent = 'СЭМД за ' + day + ' · текущая страница';
        const note = document.createElement('p');
        const saved = preference;
        note.textContent = saved?.type
            ? 'Отметьте проверенные протоколы. «Подписать» применит сертификат …' + saved.cert.slice(-10) +
              ' к каждому по очереди без повторного просмотра. Оставайтесь в этой вкладке. Esc остановит очередь.'
            : 'Для подписи по очереди включите быструю подпись в дневнике. Остальные кнопки открывают документы для ручной подписи.';
        dialog.append(heading, note);
        const selected = new Set();
        const tabs = button('Открыть в отдельных вкладках', () => {});
        tabs.dataset.fbSemdTabs = '';
        tabs.disabled = true;
        const start = button('Открыть первый', () => {
            queue = list.filter(x => selected.has(x.token)).map(({ token, visit }) => ({ token, visit }));
            dialog.close();
            openVisit(queue[0].token);
        });
        const expectedDay = day;
        const approved = new Set();
        const submit = button('Подписать', event => {
            if (!event.isTrusted || !dialog.open || dialog.dataset.running || !saved?.type || preference !== saved ||
                !document.hasFocus() || !selected.size || approved.size !== selected.size ||
                day !== expectedDay || page() !== owner || date(owner) !== expectedDay) return;
            const tasks = list.filter(x => selected.has(x.token) && approved.has(x.token));
            const fresh = entries(control(owner,'Grid'));
            if (tasks.length !== selected.size || tasks.some(x => attempted.has(x.visit) ||
                !fresh.some(y => x.token === y.token && supportsDirect(y.row.clone.data)))) {
                progress.textContent = 'Проверьте выбор заново. Визит изменился, уже отправлен на подпись или не поддерживает прямое открытие.';
                return;
            }
            takeBatch = null;
            queue = [];
            dialog.close();
            void signBatch(owner, expectedDay, saved, tasks.map(({token,visit}) => ({token,visit})));
        });
        submit.disabled = true;
        submit.style.cssText += ';font-size:15px;background:#985009;padding:8px 14px;opacity:.5';
        const direct = button('Открыть напрямую', event => {
            if (!event.isTrusted || !dialog.open || selected.size !== 1 || expectedDay !== day || dialog.dataset.running) return;
            const [token] = selected;
            takeBatch = null;
            dialog.close();
            openVisit(token, false, null, 'preview');
        });
        direct.disabled = true;
        direct.title = 'Пробный режим для одного визита. Открывает документы БАРС без редактора и без автоматической подписи.';
        takeBatch = () => {
            if (!dialog.open || busy || stopped || page() !== owner || date(owner) !== expectedDay || !selected.size) return [];
            const fresh = entries(control(owner, 'Grid')).filter(x => selected.has(x.token));
            if (fresh.length !== selected.size) return [];
            takeBatch = null;
            queue = [];
            return fresh.map(({ key, visit, patient }) => ({ key, visit, patient, day: expectedDay }));
        };
        start.disabled = true;
        for (const item of list) {
            const label = document.createElement('label');
            label.style.cssText = 'display:block;padding:9px 0;border-top:1px solid #cfe0e6;cursor:pointer';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.onclick = e => {
                if (e.isTrusted && box.checked) approved.add(item.token);
                else approved.delete(item.token);
            };
            box.onchange = () => {
                if (box.checked) selected.add(item.token);
                else selected.delete(item.token);
                tabs.disabled = start.disabled = !selected.size;
                direct.disabled = selected.size !== 1;
                submit.disabled = !saved?.type || selected.size === 0 || approved.size !== selected.size;
                submit.textContent = selected.size ? 'Подписать · ' + selected.size : 'Подписать';
                submit.style.opacity = submit.disabled ? '.5' : '1';
                tabs.textContent = 'Открыть в отдельных вкладках · ' + selected.size;
            };
            label.append(box, ' ' + item.label);
            dialog.append(label);
        }
        start.title = 'В одной вкладке закройте приём и нажмите «Следующий» в дневнике';
        start.textContent = 'Открыть первый по очереди';
        const progress = document.createElement('p');
        progress.dataset.fbSemdStatus = '';
        progress.setAttribute('role', 'status');
        const actions = document.createElement('div');
        actions.style.cssText = 'position:sticky;bottom:0;background:white;border-top:1px solid #cfe0e6;padding:10px 0;display:flex;flex-wrap:wrap;gap:6px;align-items:center';
        const close = button('Закрыть', () => dialog.close());
        close.dataset.fbSemdClose = '';
        actions.append(submit, close);
        dialog.append(direct, tabs, start, actions, progress);
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    }

    async function waitFor(find, timeoutMessage, timeout = 15000) {
        const limit = Date.now() + timeout;
        while (!stopped && Date.now() < limit) {
            const result = find();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 150));
        }
        throw Error(timeoutMessage?.() || 'Не удалось открыть форму СЭМД. Проверьте сообщения БАРС и вкладку «Документы».');
    }

    function canGenerate(b) {
        return visible(b) && !b.disabled && !b.matches('[disabled], [aria-disabled="true"], [enabled="false"], [enabled="0"]') &&
            /сформировать и подписать документы.*сэмд/i.test(clean(b.textContent || b.value || b.getAttribute('caption')));
    }

    function archiveButton(docs) {
        const named = control(docs, 'EHRSignButton');
        if (visible(named)) return named;
        const root = docs.form?.containerForm || control(docs, 'GRID_EHRS')?.closest('.WinContent, .window');
        if (!root?.isConnected) return null;
        const matches = all(root, '[cmptype="Button"],button,[role="button"],input[type="button"],.btn-block')
            .filter(canGenerate);
        return unique(matches.filter(b => !matches.some(parent => parent !== b && parent.contains(b))));
    }

    function supportsDirect(data) {
        const service = clean(data.SE_TYPE ?? data.SERVICE_TYPE);
        return typeof window.openWindow === 'function' && /^\d+$/.test(service) &&
            Number(service) !== 4 && Number(data.SERVICE_TYPE) !== 4 && Number(data.SERV_STATUS) !== 0 && data.EHR_AUTO_SIGN != 1;
    }

    // Visit/ehr/tab initializes EHR_UNIT and EHR_UNIT_ID itself.
    async function openDirect(diary, item, data, expectedDay, request) {
        const name = 'Visit/ehr/tab';
        const service = clean(data.SE_TYPE ?? data.SERVICE_TYPE);
        const vars = { VISIT: item.visit, PATIENT_ID: item.patient, REG_DIR_SERV: item.key, SERVICE_TYPE: service };
        if (data.SHOW_IEMK_BUTTON != null) vars.SHOW_IEMK_BUTTON = data.SHOW_IEMK_BUTTON;
        const docs = window.openWindow({ name, vars }, true, 900, 480);
        if (!docs || docs === diary) throw Error('БАРС не открыл документы визита.');
        let closed = false, requested = false;
        docs.addListener?.('onafterclose', () => {
            closed = true;
            if (requested && !stopped && date(diary) === expectedDay && control(diary, 'Grid')?.isConnected)
                diary.refreshDataSet?.('DS_USUAL');
        });
        const validate = () => {
            if (request?.cancelled) throw Error('Очередь остановлена.');
            const selected = diary.getControlProperty('Grid', 'data');
            if (stopped || closed || date(diary) !== expectedDay || !item.row.isConnected || signed(item.row) ||
                id(selected?.ID) !== item.key || id(selected?.VISIT) !== item.visit || id(selected?.PATIENT_ID) !== item.patient ||
                id(item.row.clone?.data?.VISIT) !== item.visit || id(item.row.clone?.data?.PATIENT_ID) !== item.patient ||
                id(docs.getVar('VISIT')) !== item.visit || id(docs.getVar('PATIENT_ID')) !== item.patient ||
                docs.getVar('EHR_AUTO_SIGN') == 1 || docs.getVar('SERVICE_TYPE') == 4)
                throw Error('Данные визита изменились. Формирование остановлено.');
        };
        let waiting = 'БАРС не показал архив выбранного визита.';
        const activeArchive = () => page() === docs ||
            (page() === diary && window.SYS_pages_window?.at?.(-1) === docs);
        const ready = () => {
            validate();
            if (!activeArchive() && page() === diary) return;
            if (!activeArchive() || docs.form?.name !== name) throw Error('БАРС открыл другую форму. Проверьте визит.');
            // Unrelated diary requests can remain active while this modal is ready.
            waiting = 'Архив открыт, но БАРС ещё не загрузил список документов. Проверьте его перед формированием.';
            const existing = docs.getDataSet?.('DS_EHRS', false)?.data;
            if (existing?.sys_error) throw Error('БАРС сообщил об ошибке загрузки архива. Проверьте документы вручную.');
            if (Number(docs.form.requestsCount) > 0 || !Array.isArray(existing)) return;
            if (existing.some(row => row?.IS_SIGNED == 1))
                throw Error('Для визита уже есть подписанный документ. Проверьте архив БАРС.');
            waiting = 'Архив открыт. Не удалось определить активную кнопку «Сформировать и подписать документы (СЭМД)».';
            const b = archiveButton(docs);
            if (visible(b) && !canGenerate(b)) throw Error('Кнопка формирования в архиве недоступна. Проверьте сообщения БАРС.');
            if (!canGenerate(b)) return;
            if (docs.getVar('EHR_UNIT') !== 'VISITS' || id(docs.getVar('EHR_UNIT_ID')) !== item.visit)
                throw Error('БАРС не подтвердил номер визита в архиве.');
            return b;
        };
        let manual = false;
        const onManual = e => {
            if (e.isTrusted && archiveButton(docs)?.contains(e.target)) manual = true;
        };
        document.addEventListener('click', onManual, true);
        let button;
        try {
            button = await waitFor(() => manual || ready(), () => waiting);
            if (manual) { requested = true; return; }
            if (ready() !== button) throw Error('Форма документов изменилась.');
        } finally {
            document.removeEventListener('click', onManual, true);
        }
        requested = true;
        // Closing the native dialog ends the preview, including on cancellation.
        // Only BARS determines whether the document was actually signed.
        const returned = () => closed || (page() === diary && !window.SYS_pages_window?.at?.(-1));
        const freshArchive = !docs.getVar('EHR_IDS') && !docs.getVar('EHR');
        try {
            button.click();
            return await waitFor(() => {
                if (returned() || request?.cancelled) return true;
                const current = page();
                const sign = current === diary || current === docs ? window.SYS_pages_window?.at?.(-1) : current;
                if (request) request.reason = 'БАРС оставил активным другое окно.';
                if (!sign || sign === docs || !signingForm(sign)) {
                    if (visibleSignatureDialog()) return !request;
                    const records = docs.getDataSet?.('DS_EHRS', false)?.data;
                    return Array.isArray(records) && records.some(row => row?.IS_SIGNED == 1);
                }
                if (!visible(control(sign, 'SIGN_DOC'))) {
                    if (request) request.reason = 'Не найдена единственная кнопка «Подписать» в окне СЭМД.';
                    // A nested BARS dialog can expose only the certificate strip.
                    // Finish the preview without returning a target for automatic signing.
                    return !request && (visibleSignatureDialog() || visible(certControl(sign)));
                }
                if (request && !visible(control(sign,'CERTS'))) {
                    request.reason = 'В окне СЭМД не найдено поле сертификата.';
                    return;
                }
                if (request && Number(sign.form?.requestsCount) > 0) {
                    request.reason = 'БАРС не завершил загрузку формы СЭМД.';
                    return;
                }
                if (request) request.reason = 'Активное окно изменилось перед проверкой визита.';
                if (id(sign.getVar('VISIT')) !== item.visit || id(sign.getVar('PATIENT_ID')) !== item.patient ||
                    (sign.getVar('EHR_UNIT') === 'VISITS' && id(sign.getVar('EHR_UNIT_ID')) !== item.visit)) {
                    throw Error('identity');
                }
                return { sign, archive: freshArchive ? docs : null, docs, closed: () => closed };
            });
        } catch (error) {
            if (error?.message === 'identity') throw Error('Не удалось сверить визит и пациента в открытой форме. Не подписывайте документ до проверки.');
            if (stopped || returned() || visibleSignatureDialog()) return;
            const notice = document.createElement('div');
            notice.setAttribute('role', 'status');
            notice.textContent = 'СЭМД · Проверьте окно подписи и документы визита перед повтором.';
            notice.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;background:#fff3ce;color:#513900;padding:10px;pointer-events:none';
            document.body.append(notice);
            setTimeout(() => notice.remove(), 8000);
        }
    }

    // Report only structural flags. Never include field values or patient data.
    function bindingHint() {
        const combo = unique(all(document, '[name="CERTS"]'));
        const row = combo?.closest('tr');
        const root = combo?.closest('[id^="Form_"]');
        const modal = window.SYS_pages_window?.at?.(-1);
        const flags = [!!combo, !!unique(all(document, '[name="SIGN_DOC"]')),
            !!row?.querySelector('[cmptype="Button"],button,input[type="button"]'),
            !!root?.form?.page, nativeSignForm(root?.form?.page), nativeSignForm(modal),
            !!attempt(() => dialogOwner()), !!attempt(() => visible(control(modal,'CERTS')))];
        return 'FB-' + flags.map(Number).join('');
    }

    function activateVisit(diary, expectedDay, token) {
        const mismatch = () => { throw Error('Список или визит изменился. Проверьте пациента и дату заново.'); };
        const grid = control(diary, 'Grid');
        if (page() !== diary || date(diary) !== expectedDay || !visible(grid)) mismatch();
        const item = entries(grid).find(x => x.token === token);
        if (!item) mismatch();
        window.RowActivate(item.row);
        const data = diary.getControlProperty('Grid', 'data');
        if (page() !== diary || date(diary) !== expectedDay || entry(item.row)?.token !== token || signed(item.row) ||
            id(data?.ID) !== item.key || id(data.VISIT) !== item.visit || id(data.PATIENT_ID) !== item.patient) mismatch();
        return {item, data};
    }

    // Acknowledge only the exact, single-action export notice. Its dismissal
    // never counts as proof of signing or authorizes another signature.
    function exportNotice() {
        if (!document.body.textContent.includes('Выгрузка завершена')) return null;
        const selector = '[cmptype="Button"],button,[role="button"],input[type="button"]';
        const ok = /^[ОO][КK]$/i;
        const candidates = all(document, selector).filter(b => {
            if (!ok.test(clean(b.innerText || b.value)) ||
                b.matches('[disabled],[enabled="false"],[enabled="0"],[aria-disabled="true"],.disabled,.ctrl_disabled')) return false;
            const box = b.closest('.WinContent,.d3form,[role="dialog"],[role="alertdialog"],dialog,.window');
            if (!box || all(box,selector).length !== 1 || all(box,'input:not([type=button]),textarea,select').length) return false;
            const text = clean(box.innerText);
            if (!/^(?:Сообщение системы\s*)?Выгрузка завершена\.\s*(?:[ОO][КK])?$/i.test(text)) return false;
            const rect = b.getBoundingClientRect();
            return b.contains(document.elementFromPoint(rect.left + rect.width/2, rect.top + rect.height/2));
        });
        return unique(candidates);
    }

    async function signBatch(diary, expectedDay, saved, tasks) {
        busy = true;
        const request = { preference:saved, batch:true, cancelled:false };
        const initialModal = window.SYS_pages_window?.at?.(-1);
        const bar = document.createElement('div');
        bar.dataset.fbSemdBatch = '';
        bar.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:85vw;background:#153a49;color:white;border-radius:6px;box-shadow:0 2px 8px #0005;padding:9px 14px;font:14px/1.5 Arial';
        const status = document.createElement('span');
        status.setAttribute('role','status');
        const stop = document.createElement('button');
        stop.textContent = 'Остановить · Esc';
        stop.type = 'button';
        stop.style.cssText = 'margin-left:12px;padding:4px 8px;cursor:pointer';
        let count = 0, sent = false, acknowledged = false, manualOK = null;
        const cancel = e => {
            if (!e.isTrusted || request.cancelled) return;
            if (sent && !acknowledged && (e.type === 'pointerdown' || e.type === 'click')) {
                const ok = exportNotice();
                if (ok?.contains(e.target)) {
                    if (e.type === 'pointerdown') manualOK = ok;
                    else { acknowledged = true; manualOK = null; }
                    return;
                }
            }
            request.cancelled = true;
            request.cancelReason = e.type === 'blur' || e.type === 'pagehide' ? 'Вкладка БАРС потеряла фокус.' :
                e.key === 'Escape' || stop.contains(e.target) ? 'Остановлено по вашей команде.' :
                'Во время подписания был клик или нажатие клавиши.';
        };
        const events = ['pointerdown','keydown','click','blur','pagehide'];
        const check = () => {
            if (stopped || request.cancelled || !document.hasFocus() || document.hidden)
                throw Error(request.cancelReason || 'Вкладка БАРС потеряла фокус.');
            if (owner !== diary || preference !== saved || date(diary) !== expectedDay)
                throw Error('Изменились дневник, дата или сертификат.');
        };
        const update = text => { status.textContent = 'СЭМД · ' + (count + 1) + ' из ' + tasks.length + ' · ' + text; };
        document.querySelectorAll('[data-fb-semd-batch]').forEach(el => el.remove());
        bar.append(status, stop);
        document.body.append(bar);
        for (const name of events) window.addEventListener(name, cancel, name !== 'blur');
        try {
            for (const task of tasks) {
                check();
                if (window.SYS_pages_window?.at?.(-1) !== initialModal || attempted.has(task.visit))
                    throw Error('Изменилось окно или визит уже отправлен на подпись.');
                const {item, data} = activateVisit(diary, expectedDay, task.token);
                if (!supportsDirect(data)) throw Error('Недоступно прямое открытие визита.');
                update('Формирование');
                request.reason = '';
                const preview = await openDirect(diary, item, data, expectedDay, request);
                check();
                if (!preview?.sign || page() !== preview.sign)
                    throw Error(request.reason || 'Форма подписи не подтверждена.');
                update('Проверка документа и сертификата');
                if (exportNotice()) throw Error('Закройте предыдущее сообщение БАРС.');
                acknowledged = false;
                manualOK = null;
                const state = await signFromRow(request, item, diary, null, expectedDay, preview.sign, preview.archive);
                sent = attempted.has(item.visit);
                check();
                if (!state || !sent) throw Error(request.reason || 'Подпись не запущена.');
                update('Жду подтверждения БАРС');
                const {docs, sign, closed} = preview;
                let closing = false, archiveReady = 0;
                let waiting = 'БАРС не закрыл форму подписи.';
                await waitFor(() => {
                    check();
                    const ok = exportNotice();
                    if (ok) {
                        waiting = 'БАРС не закрыл окно «Выгрузка завершена».';
                        if (!acknowledged && !manualOK) {
                            acknowledged = true;
                            ok.click();
                        }
                        return;
                    }
                    const current = page(), top = window.SYS_pages_window?.at?.(-1);
                    if (current === sign || top === sign || visibleSignatureDialog()) return;
                    if (!closed() && !closing && (current === docs || (current === diary && top === docs))) {
                        waiting = 'Архив не подтвердил подпись этого документа.';
                        if ((top && top !== docs && top !== initialModal) ||
                            id(docs.getVar('VISIT')) !== item.visit || id(docs.getVar('PATIENT_ID')) !== item.patient)
                            throw Error('Архив визита изменился.');
                        const records = docs.getDataSet?.('DS_EHRS', false)?.data;
                        if (records?.sys_error) throw Error('БАРС не обновил архив.');
                        if (Number(docs.form.requestsCount) > 0 || !Array.isArray(records) ||
                            !records.some(r => r?.IS_SIGNED == 1 && id(r.ID) === state &&
                                (r.VISIT_ID == null || id(r.VISIT_ID) === item.visit))) {
                            archiveReady = 0;
                            return;
                        }
                        // The export dialog can appear just after the archive refresh.
                        if (!archiveReady) archiveReady = performance.now();
                        if (!acknowledged && performance.now() - archiveReady < 750) return;
                        if (typeof window.closeWindow !== 'function') throw Error('Закройте архив визита вручную.');
                        closing = true;
                        window.closeWindow(0, docs);
                        return;
                    }
                    waiting = 'Не удалось вернуться в дневник. Проверьте открытые окна БАРС.';
                    if (current !== diary || top !== initialModal || Number(diary.form?.requestsCount) > 0) return;
                    waiting = 'В дневнике не появилась отметка о подписи.';
                    const grid = control(diary,'Grid');
                    if (!visible(grid)) return;
                    const row = unique(all(grid,'tr[keyvalue]').filter(r => entry(r)?.token === task.token));
                    return row && signed(row);
                }, () => waiting, 45000);
                count++;
                sent = false;
            }
            status.textContent = 'СЭМД · Подписано ' + count + ' из ' + tasks.length;
        } catch (error) {
            status.textContent = 'Очередь остановлена · Подтверждено ' + count + ' из ' + tasks.length + '. ' +
                (request.cancelReason || error.message) + ' ' +
                (sent ? 'Перед повтором проверьте статус последнего СЭМД.' : 'Проверьте визит № ' + (count + 1) + ' в выбранном списке.');
        } finally {
            for (const name of events) window.removeEventListener(name, cancel, name !== 'blur');
            const dismiss = stop.cloneNode(false);
            dismiss.textContent = 'Закрыть';
            dismiss.onclick = () => bar.remove();
            stop.replaceWith(dismiss);
            if (stopped) bar.remove();
            busy = false;
            refresh();
        }
    }

    async function openVisit(token, separate = false, request = null, direct = null) {
        busy = true;
        const diary = owner, expectedDay = day;
        const mismatch = () => { throw Error('Список или визит изменился. Проверьте пациента и дату заново.'); };
        try {
            const {item, data} = activateVisit(diary, expectedDay, token);
            if (direct && supportsDirect(data)) {
                const preview = await openDirect(diary, item, data, expectedDay, request);
                if (request && preview?.sign && page() === preview.sign)
                    await signFromRow(request, item, diary, null, expectedDay, preview.sign, preview.archive);
                else if (request && !request.cancelled && !stopped && visibleSignatureDialog()) {
                    const note = document.createElement('div');
                    note.setAttribute('role','status');
                    note.textContent = 'Быстрая подпись остановлена. ' + (request.reason || 'Форма подписи не распознана.') + ' Проверьте СЭМД вручную. ' + bindingHint();
                    note.style.cssText = 'position:fixed;top:64px;left:10%;max-width:80%;background:#fff3ce;color:#513900;padding:10px;z-index:2147483647;pointer-events:none';
                    document.body.append(note);
                    setTimeout(() => note.remove(), 12000);
                }
                if (queue[0]?.token === token) queue.shift();
                return true;
            }
            if (direct === 'preview') throw Error('Прямой режим недоступен для этой услуги. Откройте приём обычным способом.');
            item.edit.click();
            const editor = await waitFor(() => {
                const form = page();
                if (!form || form === diary) return;
                const visit = form.getVar?.('VISIT');
                if (visit && id(visit) !== item.visit) mismatch();
                if (id(visit) === item.visit) return form;
            });
            function validate() {
                if (stopped || page() !== editor || date(diary) !== expectedDay || id(editor.getVar('VISIT')) !== item.visit ||
                    (editor.getVar('PATIENT_ID') && id(editor.getVar('PATIENT_ID')) !== item.patient)) mismatch();
            }
            let opened = false;
            const generate = await waitFor(() => {
                validate();
                const b = control(editor, 'EHRSignButton');
                if (visible(b)) {
                    if (editor.getVar('EHR_UNIT') !== 'VISITS' || id(editor.getVar('EHR_UNIT_ID')) !== item.visit) mismatch();
                    if (canGenerate(b)) return b;
                } else if (!opened) {
                    const root = b?.closest('.WinContent') || document;
                    const tab = unique(all(root, '[cmptype="TabButton"], [role="tab"], [onclick*="showTab"]')
                        .filter(el => clean(el.textContent) === 'Документы'));
                    if (tab) { opened = true; tab.click(); }
                }
            });
            validate();
            if (signed(item.row)) mismatch();
            generate.click();
            if (request && !separate) await signFromRow(request, item, diary, editor, expectedDay);
            if (queue[0]?.token === token) queue.shift();
            if (separate) await waitFor(() => {
                const sign = page();
                return sign !== editor && sign !== diary &&
                    (visible(control(sign, 'SIGN_DOC')) || /^EHR\/sign$/i.test(sign?.form?.name || ''));
            });
            return true;
        } catch (error) {
            queue = [];
            if (separate) return false;
            if (!stopped && direct) alert('СЭМД · ' + (error?.message || 'Прямой режим недоступен. Откройте приём вручную.'));
            else if (!stopped) alert('СЭМД · Очередь остановлена. ' + (error.message.startsWith('Список') || error.message.startsWith('Не удалось') ? error.message : 'Откройте приём вручную.'));
        } finally {
            busy = false;
            refresh();
        }
    }

    // A new BARS tab has its own form stack and may initially show today's diary.
    async function prepareTab(task) {
        let launched = false, changedDate = false;
        try {
            const item = await waitFor(() => {
                const form = page();
                if (/^System\/(login.*|run|lpu|cardreaderselect)$/i.test(form?.form?.name || '')) throw Error();
                if (window.SYS_countRequests || window.SYS_countShowState || window.SysRequetD3Count) return;
                const grid = control(form, 'Grid');
                if (!visible(grid) || !visible(control(form, 'SYS_DATE_LABLE'))) {
                    if (!launched && window.openWindow && document.getElementById('_mainContainer')) {
                        launched = true;
                        window.openWindow({ name: 'Directions/directions', vars: {} }, true);
                    }
                    return;
                }
                if (!date(form)) return;
                if (date(form) !== task.day) {
                    const go = control(form, 'ButtonGoDate');
                    if (!changedDate && visible(go) && /^\d{2}\.\d{2}\.\d{4}$/.test(task.day)) {
                        changedDate = true;
                        form.setValue('GoDateEdit', task.day);
                        if (clean(form.getValue('GoDateEdit')) !== task.day) throw Error();
                        go.click();
                    }
                    return;
                }
                refresh();
                if (owner !== form || day !== task.day || busy) return;
                return entries(grid).find(x => x.key === task.key && x.visit === task.visit && x.patient === task.patient);
            });
            return await openVisit(item.token, true);
        } catch { return false; }
    }

    function clear() {
        panel?.remove();
        toolbar?.remove();
        toolbar = panel = owner = null;
        queue = [];
        document.querySelectorAll('[data-fb-semd]').forEach(b => b.remove());
    }

    function refresh() {
        if (stopped || busy) return;
        const form = page();
        if ((signingForm(form) && (visible(control(form, 'SIGN_DOC')) || visible(control(form, 'CERTS')))) ||
            visibleSignatureDialog()) {
            showCertificateChoice(form);
            return;
        }
        certificateButton?.remove();
        certificateButton = null;
        if (owner && owner !== form && toolbar?.isConnected && visible(toolbar)) return;
        const grid = control(form, 'Grid'), title = control(form, 'SYS_DATE_LABLE');
        if (!visible(grid) || !visible(title) || !date(form)) {
            if (owner && !toolbar?.isConnected) clear();
            return;
        }
        if (owner !== form || day !== date(form) || !toolbar?.isConnected) {
            clear();
            owner = form;
            day = date(form);
            toolbar = document.createElement('span');
            title.after(toolbar);
        }
        const signedVisits = new Set();
        const list = entries(grid, signedVisits);
        if (signedVisits.size) queue = queue.filter(item => !signedVisits.has(item.visit));
        if (panel?.open && !panel.dataset.running && panel.querySelectorAll('input').length !== list.length) panel.close();
        const links = new Map(list.map(x => [x.link, x.token]));
        for (const b of grid.querySelectorAll('[data-fb-semd]')) {
            if (links.get(b.nextElementSibling) !== b.fbToken || b.fbQuick !== (!!preference?.type && !attempted.has(b.fbVisit))) b.remove();
        }
        for (const item of list) {
            if (item.link.previousElementSibling?.hasAttribute('data-fb-semd')) continue;
            const quick = !!preference?.type && !attempted.has(item.visit);
            const b = button(quick ? 'Подписать сразу' : 'Подписать', async event => {
                if (!quick) return openVisit(item.token, false, null, 'row');
                if (!event.isTrusted || !preference || !document.hasFocus() || !b.isConnected ||
                    b.nextElementSibling !== item.link || entry(item.row)?.token !== item.token) return;
                const request = { preference, cancelled: false };
                const cancel = e => { if (e.isTrusted) request.cancelled = true; };
                const events = ['pointerdown', 'keydown', 'click', 'blur', 'pagehide'];
                for (const name of events) window.addEventListener(name, cancel, name !== 'blur');
                try { await openVisit(item.token, false, request, 'row'); }
                finally { for (const name of events) window.removeEventListener(name, cancel, name !== 'blur'); }
            });
            b.title = quick ? 'Сформировать и подписать без повторного просмотра. Esc отменяет быструю подпись.' : 'Открыть СЭМД для проверки и подписи в БАРС';
            if (quick) b.style.background = '#985009';
            b.fbQuick = quick;
            b.fbVisit = item.visit;
            b.fbToken = item.token;
            item.link.before(b);
        }
        const state = queue.length + '/' + list.length + '/' + !!preference + '/' + !!preference?.type;
        if (toolbar.dataset.state === state) return;
        toolbar.dataset.state = state;
        toolbar.replaceChildren();
        if (queue.length) toolbar.append(button('Следующий · осталось ' + queue.length, () => openVisit(queue[0].token)),
            button('Остановить', () => { queue = []; refresh(); }));
        else if (list.length) toolbar.append(button('СЭМД за день · ' + list.length, () => review(entries(grid))));
        if (!preference && list.length) {
            const help = button('Быстрая подпись', () => {
                alert('В этой вкладке нажмите «Подписать» рядом с ФИО одного пациента. В окне «Подписываемые документы» проверьте сертификат внизу. Если он уже указан, сразу нажмите «Запомнить для подписи из списка» вверху страницы. Первый документ подпишите вручную. Настройка действует только в этой вкладке.');
            });
            help.title = 'Как запомнить сертификат · FillBARS 6.2.68';
            toolbar.append(help);
        }
        if (preference) {
            if (!preference.type) {
                const enable = button('Включить быструю подпись', e => {
                    if (!e.isTrusted || !preference || preference.type || page() !== owner) return;
                    preference = { cert: preference.cert, type: protocolMode };
                    refresh();
                });
                enable.title = '«Подписать сразу» подпишет один проверенный протокол без повторного просмотра · …' + preference.cert.slice(-10);
                enable.dataset.fbSemdPreference = '';
                toolbar.append(enable);
            }
            const off = button(preference.type ? 'Отключить быструю подпись' : 'Сбросить сертификат', e => {
                if (!e.isTrusted) return;
                preference = null;
                refresh();
            });
            off.dataset.fbSemdPreference = '';
            toolbar.append(off);
        }
    }

    const timer = setInterval(refresh, 800);
    window.FillBARSSemd = { version, takeBatch: () => takeBatch?.() || [], prepareTab, certificateSettings,
        preference: async () => { await checking; return preference && { ...preference }; },
        restore(saved, fromSettings = false) {
            if ((preference && (!fromSettings || preference.type)) || stopped || busy || typeof saved?.type !== 'string' || !/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(saved.cert)) return;
            preference = { cert: saved.cert, type: saved.type };
            certificateButton?.remove();
            refresh();
        },
        stop() {
        stopped = true;
        document.querySelectorAll('[data-fb-semd-batch]').forEach(el => el.remove());
        preference = null;
        clearInterval(timer);
        clear();
        delete window.FillBARSSemd;
    } };
    refresh();
})();
