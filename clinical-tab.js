(() => {
    'use strict';

    const clinical = globalThis.FillBARSClinicalPopup;
    async function refresh() {
        clinical.setBusy(true);
        try {
            const result = await chrome.runtime.sendMessage({ type: 'fillbars-read-clinical-tools' });
            if (!result?.ok) throw new Error('clinical_source_unavailable');
            if (!result.data) {
                const instruction = result.ambiguous ? 'Оставьте открытой одну историю болезни'
                    : 'Откройте историю болезни пациента';
                clinical.setData(null, undefined, `${instruction} в исходной вкладке БАРС и нажмите «Из БАРС». Доступен и ручной ввод.`);
                return;
            }
            clinical.setData(result.data, globalThis.FillBARSKidney.ageAt(result.data.birthDate));
        } catch {
            clinical.setData(null, undefined, 'Исходная вкладка БАРС недоступна. Откройте инструменты снова кнопкой f или заполните поля вручную.');
        } finally {
            clinical.setBusy(false);
        }
    }
    clinical.bindRefresh(refresh);
    void refresh();
})();
