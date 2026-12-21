// MAIN world. Only a trusted, explicit row click can request the native signature.
(() => {
    'use strict';
    const version = '6.2.42';
    if (window.FillBARSSemd?.version === version) return;
    window.FillBARSSemd?.stop?.();
    const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
    const id = v => /^[1-9]\d*$/.test(clean(v)) && (typeof v !== 'number' || Number.isSafeInteger(v)) ? clean(v) : '';
    const visible = el => el?.getClientRects?.().length && getComputedStyle(el).visibility === 'visible';
    const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
    const unique = list => list.length === 1 ? list[0] : null;
    const page = () => {
        const current = window.getPage?.();
        const modal = window.SYS_pages_window?.at?.(-1);
        if (modal && modal !== current && visible(control(modal, 'SIGN_DOC')) &&
            visible(control(modal, 'CERTS')) && !visible(control(current, 'SIGN_DOC'))) return modal;
        return current;
    };
    const control = (form, name) => form?.getControlByName?.(name, false);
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
    function certificateState(form) {
        const combo = control(form, 'CERTS') || attempt(() => form.getControl('CERTS')) ||
            unique(all(document, '[name="CERTS"]'));
        if (!visible(combo)) return { error: 'Не найдено поле сертификата БАРС.' };
        const options = [...(combo.options || combo.querySelectorAll('[cmptype="ComboItem"],option'))]
            .filter(o => !o.hasAttribute?.('sample') && !o.disabled);
        const value = o => o?.getAttribute?.('value') || o?.value || o?.getAttribute?.('keyvalue');
        const raw = [attempt(() => form.getValue('CERTS')), combo.storedValue, combo.getAttribute('keyvalue'),
            value(combo.selected_item), combo.matches('select') ? combo.value : null,
            attempt(() => window.D3Api.ComboBoxCtrl.getValue(combo))].map(clean).filter(Boolean);
        if (raw.some(v => /^(?:rutoken-|Простая ЭП|0$)/i.test(v))) return { error: 'Нужен сертификат КриптоПро.' };
        const ids = new Set(raw.map(fingerprint).filter(Boolean));
        if (ids.size > 1) return { error: 'Данные выбранного сертификата расходятся.' };
        const cert = [...ids][0] || (!raw.length && options.length === 1 && fingerprint(value(options[0])));
        if (!cert) return { error: 'БАРС не передал отпечаток сертификата.' };
        const option = options.find(o => fingerprint(value(o)) === cert) ||
            attempt(() => window.ComboBox_getItemByValue(combo, raw[0] || cert)?.option);
        const expiry = option?._certValidToDate ?? option?.validToDate ?? option?.ValidToDate;
        const until = expiry ? new Date(expiry).getTime() : NaN;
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
        return /^(?:Forms\/)?EHR\/sign(?:\.frm)?$/i.test(form?.form?.name || '') ||
            (visible(control(form, 'SIGN_DOC')) && visible(control(form, 'CERTS')) &&
             form?.getVar?.('EHR_UNIT') === 'VISITS' && !!id(form.getVar('EHR_UNIT_ID')));
    }

    // EHR/get_doc returns either an inline EHR or a list of
    // UNIT:UNIT_ID:STATE_ID:DOC_TYPE[:HTML_BASE64] records.
    function documentState(form) {
        if (!signingForm(form) || typeof form.getVar !== 'function') return { error: 'Не распознана форма СЭМД.' };
        const get = name => form.getVar(name);
        const root = control(form, 'SIGN_DOC')?.closest('.WinContent, [role="dialog"], .window') || document.body;
        const warn = control(form, 'WARN');
        if (clean(get('CDA_ERRORS')) || (visible(warn) && clean(warn.textContent)) ||
            (root.textContent.includes('При формировании документов возникли') &&
                all(root, 'div,span,td,label').some(el => !el.children.length &&
                    /При формировании документов возникли ошибки и\/или предупреждения/i.test(clean(el.textContent))))) {
            return { error: 'В БАРС есть ошибки или предупреждения. Откройте подробности.', review: true };
        }
        const captions = all(root, '[cmptype="TabButton"], [role="tab"], [onclick*="showTab"]').map(el => clean(el.textContent));
        if (captions.some(t => /^Протокол инструментального исследования/i.test(t)) &&
            captions.some(t => /^Направление на консультацию/i.test(t))) {
            return { error: 'В форме есть протокол и направление. Проверьте обе вкладки.', review: true };
        }
        if (get('EHR_AUTO_SIGN') == 1) return { error: 'В БАРС уже включена автоматическая подпись.' };
        if (get('EHR_UNIT') !== 'VISITS') return { error: 'БАРС не связал документ с визитом.' };
        const visit = id(get('EHR_UNIT_ID'));
        if (!visit || (clean(get('VISIT')) && id(get('VISIT')) !== visit))
            return { error: 'Не совпадает номер визита.' };
        const list = get('EHR_IDS');
        let type = clean(get('EHR_DOC_TYPE')), state = id(get('EHR_STATE_ID'));
        const inline = get('EHR');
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
        } else if (typeof inline !== 'string' || !inline.trim()) {
            return { error: 'БАРС не передал данные СЭМД или список документов.' };
        }
        if (!type) return { error: 'БАРС не передал тип СЭМД.' };
        const tabs = captions.map(t => /^Документ\s+№?\s*(\d+)$/i.exec(t)?.[1]).filter(Boolean);
        if (tabs.length > 1) return { error: 'Открыто несколько СЭМД. Проверьте каждый.', review: true };
        if (tabs.length && state && tabs[0] !== state) return { error: 'Номер на вкладке отличается от номера СЭМД.' };
        return { type, visit, state: state || tabs[0], payload: list || inline };
    }

    function sameDocument(first, next) {
        return !next.error && first.type === next.type && first.visit === next.visit &&
            first.state === next.state && first.payload === next.payload;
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

    async function signFromRow(request, item, diary, editor, expectedDay) {
        let candidate, selected = false, verified = false, firstDoc, reason;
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
                if (!visible(sign) || window.SYS_countRequests || window.SYS_countShowState || window.SysRequetD3Count) return;
                const doc = documentState(form);
                if (doc.error) { reason = doc.error; throw Error(); }
                if (firstDoc && !sameDocument(firstDoc, doc)) { reason = 'Документ изменился.'; throw Error(); }
                firstDoc = doc;
                if (doc.type !== preference.type || doc.visit !== item.visit ||
                    id(form.getVar('VISIT')) !== item.visit || id(form.getVar('PATIENT_ID')) !== item.patient ||
                    clean(control(form, 'WARN')?.textContent) || !/^Подписать$/i.test(clean(sign.textContent || sign.value))) throw Error();
                const state = certificateState(form);
                if (!clean(form.getValue('CERTS'))) {
                    const combo = control(form, 'CERTS');
                    if (state.cert && state.cert !== preference.cert) throw Error();
                    if (!selected && visible(combo) && !combo.matches('[disabled],[enabled="false"],[aria-disabled="true"]') &&
                        (state.cert === preference.cert || window.ComboBox_getItemByValue?.(combo, preference.cert)?.option)) {
                        selected = true;
                        form.setValue('CERTS', preference.cert);
                    }
                    return;
                }
                if (state.cert !== preference.cert || !state.selected) throw Error();
                if (sign.disabled || sign.matches('[disabled],[enabled="false"],[enabled="0"],[aria-disabled="true"]')) return;
                return verified ? sign : state;
            };
            const state = await waitFor(check);
            verified = await verifyCertificate(state);
            if (!verified) throw Error();
            const ready = check();
            if (!ready) throw Error();
            if (stopped || request.cancelled || page() !== candidate || !ready.isConnected) return;
            attempted.add(item.visit);
            ready.click();
        } catch {
            // Never retry a signature or choose a replacement certificate.
            if (!stopped && !request.cancelled && candidate && page() === candidate) {
                const sign = control(candidate, 'SIGN_DOC');
                if (sign) {
                    const note = document.createElement('span');
                    note.textContent = 'Быстрая подпись не выполнена. ' + (reason || 'Проверьте документ и сертификат.') + ' ';
                    note.style.color = '#974000';
                    sign.before(note);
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
        note.textContent = 'Отметьте проверенные протоколы. Каждый откроется в своей вкладке БАРС. Сверьте пациента и подпишите документ в каждой вкладке. Визиты с синей «Э» исключены.';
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
            box.onchange = () => {
                if (box.checked) selected.add(item.token);
                else selected.delete(item.token);
                tabs.disabled = start.disabled = !selected.size;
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
        dialog.append(tabs, start, button('Закрыть', () => dialog.close()), progress);
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    }

    async function waitFor(find) {
        const limit = Date.now() + 15000;
        while (!stopped && Date.now() < limit) {
            const result = find();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 150));
        }
        throw Error('Не удалось открыть форму СЭМД. Проверьте сообщения БАРС и вкладку «Документы».');
    }

    async function openVisit(token, separate = false, request = null) {
        busy = true;
        const diary = owner, expectedDay = day;
        const mismatch = () => { throw Error('Список или визит изменился. Проверьте пациента и дату заново.'); };
        try {
            const grid = control(diary, 'Grid');
            if (page() !== diary || date(diary) !== expectedDay || !visible(grid)) mismatch();
            const item = entries(grid).find(x => x.token === token);
            if (!item) mismatch();
            window.RowActivate(item.row);
            const data = diary.getControlProperty('Grid', 'data');
            if (page() !== diary || date(diary) !== expectedDay || entry(item.row)?.token !== token || signed(item.row) ||
                id(data?.ID) !== item.key || id(data.VISIT) !== item.visit || id(data.PATIENT_ID) !== item.patient) mismatch();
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
                    if (!b.disabled && !b.matches('[disabled], [aria-disabled="true"], [enabled="false"], [enabled="0"]') &&
                        /сформировать и подписать документы.*сэмд/i.test(clean(b.textContent || b.value || b.getAttribute('caption')))) return b;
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
            if (!stopped) alert('СЭМД · Очередь остановлена. ' + (error.message.startsWith('Список') || error.message.startsWith('Не удалось') ? error.message : 'Откройте приём вручную.'));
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
                if (!quick) return openVisit(item.token);
                if (!event.isTrusted || !preference || !document.hasFocus() || !b.isConnected ||
                    b.nextElementSibling !== item.link || entry(item.row)?.token !== item.token) return;
                const request = { preference, cancelled: false };
                const cancel = e => { if (e.isTrusted) request.cancelled = true; };
                const events = ['pointerdown', 'keydown', 'click', 'blur', 'pagehide'];
                for (const name of events) window.addEventListener(name, cancel, name !== 'blur');
                try { await openVisit(item.token, false, request); }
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
            help.title = 'Как запомнить сертификат · FillBARS 6.2.42';
            toolbar.append(help);
        }
        if (preference) {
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
    window.FillBARSSemd = { version, takeBatch: () => takeBatch?.() || [], prepareTab,
        preference: async () => { await checking; return preference && { ...preference }; },
        restore(saved) {
            if (preference || stopped || busy || typeof saved?.type !== 'string' || !/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(saved.cert)) return;
            preference = { cert: saved.cert, type: saved.type };
            certificateButton?.remove();
            refresh();
        },
        stop() {
        stopped = true;
        preference = null;
        clearInterval(timer);
        clear();
        delete window.FillBARSSemd;
    } };
    refresh();
})();
