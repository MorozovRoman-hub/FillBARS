(() => {
    'use strict';
    if (globalThis.FillBARSPatientMetricsBridge === '6.2.68') return;
    globalThis.FillBARSPatientMetricsBridge = '6.2.68';

    const key = `fillbars-patient-metrics:${location.protocol}//${location.hostname}/*`;
    const semdKey = key.replace('patient-metrics', 'semd');
    const historyKey = `fillbars-history-metrics:${location.protocol}//${location.hostname}/*`;
    const repeatKey = `fillbars-lab-repeat:${location.protocol}//${location.hostname}/*`;
    const daysKey = `fillbars-lab-repeat-days:${location.protocol}//${location.hostname}/*`;
    let pending = Promise.resolve();

    document.addEventListener('click', async event => {
        if (event.isTrusted && event.target.closest?.('[data-fb-semd-preference]')) {
            // Read the result after the native page has handled the click.
            setTimeout(() => chrome.runtime.sendMessage({ type: 'fillbars-semd-preference' }).catch(() => {}), 0);
            return;
        }
        const trigger = event.target.closest?.('[data-fb-semd-tabs]');
        const dialog = trigger?.closest('dialog[open]');
        const status = dialog?.querySelector('[data-fb-semd-status]');
        if (!event.isTrusted || !status || trigger.disabled || dialog.dataset.running) return;
        dialog.dataset.running = '1';
        const checked = [...dialog.querySelectorAll('input:checked')];
        dialog.querySelectorAll('input,button').forEach(el => { el.disabled = true; });
        status.textContent = 'Открываю вкладки БАРС. Эту страницу можно оставить в фоне.';
        try {
            const result = await chrome.runtime.sendMessage({ type: 'fillbars-semd-tabs', base: document.baseURI });
            if (!result?.total) throw Error();
            checked.forEach((box, index) => {
                const badge = document.createElement('strong');
                const failed = result.failed.includes(index + 1);
                badge.textContent = failed ? ' · Проверьте вручную' : ' · Форма открыта';
                badge.style.color = failed ? '#9a4500' : '#176754';
                box.closest('label')?.append(badge);
            });
            status.textContent = 'Открыто форм подписи — ' + result.ready + ' из ' + result.total + '. ' +
                (result.failed.length ? 'Проверьте отмеченные строки вручную.' : 'Перейдите по вкладкам и подпишите документы.');
        } catch {
            status.textContent = 'Не удалось подтвердить открытие. Проверьте вкладки, дату и список перед повтором.';
        } finally {
            (dialog.querySelector('[data-fb-semd-close]') || dialog.querySelector('button:last-of-type'))?.removeAttribute('disabled');
        }
    }, true);

    function apply() {
        pending = pending.catch(() => {}).then(async () => {
            await chrome.runtime.sendMessage({ type: 'fillbars-patient-metrics' });
        }).catch(() => {});
    }

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && [key, semdKey, historyKey, repeatKey, daysKey].some(key => Object.hasOwn(changes, key))) apply();
    });
    apply();
})();
