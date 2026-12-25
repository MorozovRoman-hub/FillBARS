(() => {
    'use strict';
    const byId = id => document.getElementById(id);
    const dialog = byId('labelReview');
    const files = byId('labelFiles');
    const photo = byId('labelPhoto');
    const form = byId('labelForm');
    const sheet = byId('transfusionSheet');
    const select = byId('labelDrafts');
    const controls = [...sheet.querySelectorAll('[data-user-field]')];
    const fields = {
        componentName: 'Компонент', componentUnitNumber: '№ единицы (14 цифр)',
        componentVolume: 'Объём по этикетке, мл', donorAbo: 'Группа донора',
        donorRh: 'Резус донора', donorAntigens: 'Антигены донора',
        collectionDate: 'Дата заготовки', expirationDate: 'Годна по',
        componentDetails: 'Уточнение компонента / карантинизация', donorOrganization: 'Организация заготовки',
        componentNotes: 'Дополнительные сведения'
    };
    const optional = ['componentDetails','componentNotes','donorAntigens'];
    const patientFields = ['patientFullName','patientBirthDate','patientHistoryNumber','department',
        'recipientAbo','recipientRh','recipientAntigens','recipientAntibodies','transfusionDoctor'];
    const drafts = [null];
    let active = 0;
    let batch;
    const values = () => drafts[active]?.fixed ? drafts[active] : Object.fromEntries(controls.map(el => [el.id, el.value]));
    globalThis.getTransfusionDrafts = () => ({
        active,
        rows: drafts.map((draft,i) => i === active ? values() : {...draft})
    });

    function titleFor(index, name) {
        if (!index) return 'Исходный протокол';
        return (name === 'Свежезамороженная плазма' ? 'СЗП' : name || 'Пакет') + ' ' + index;
    }
    function switchDraft(index, fresh = false) {
        drafts[active] = values();
        active = index;
        sheet.dataset.labelDraft = index || drafts[index].fixed ? 'true' : '';
        byId('clearButton').disabled=!!drafts[index].fixed;
        for (const control of controls) {
            control.value = drafts[index][control.id] || '';
            control.disabled=!!drafts[index].fixed;
        }
        if (fresh) globalThis.__FillBARSTransfusionProtocol__.applyObservationDefaults();
        byId('indication').dispatchEvent(new Event('change'));
        drafts.forEach((d,i) => {
            const title = d.fixed ? d.componentName+' · '+d.transfusionDate : titleFor(i,d.componentName);
            const unit = d.componentUnitNumber ? ' · ' + d.componentUnitNumber : '';
            select.options[i] = new Option((d.fixed?'✓ ':'') + title + unit, String(i));
        });
        select.value = String(index);
        select.hidden = false;
    }
    select.onchange = () => switchDraft(Number(select.value));
    // department-journal:start
    globalThis.attachTransfusionRecord = (record,index) => {
        if(index === undefined) index = drafts.length;
        drafts[index] = {...record.fields, fixed:record.register};
        switchDraft(active);
    };
    globalThis.newTransfusionDraft = initial => {
        drafts.push({...initial});
        switchDraft(drafts.length-1,true);
    };
    // department-journal:end
    byId('componentUnitNumber').addEventListener('input', () => {
        if (!select.hidden) select.options[active].text = titleFor(active,byId('componentName').value) +
            ' · ' + byId('componentUnitNumber').value;
    });

    for (const [key,title] of Object.entries(fields)) {
        const input = byId(key).cloneNode(true);
        input.removeAttribute('id');
        input.removeAttribute('data-user-field');
        input.name = key;
        input.required = !optional.includes(key);
        if (key === 'donorOrganization') input.setAttribute('list','labelOrganizations');
        if (key === 'componentUnitNumber') input.pattern = '[0-9]{14}';
        if (key === 'componentVolume') input.min = '1';
        if (key === 'componentName') {
            for (const option of [...input.options]) {
                if (option.value && !['Свежезамороженная плазма','Эритроцитарная взвесь'].includes(option.value)) option.remove();
            }
        }
        const label = document.createElement('label');
        label.append(title,input);
        byId('labelFields').append(label);
    }
    byId('labelFields').oninput = () => {
        byId('labelVerified').checked = false;
        byId('labelError').textContent = '';
    };
    function releasePhoto() {
        if (photo.src) URL.revokeObjectURL(photo.src);
        photo.removeAttribute('src');
        photo.classList.remove('zoom');
    }
    function finish() {
        const old = batch;
        batch = null;
        old?.worker?.terminate();
        releasePhoto();
        form.reset();
        byId('labelNotice').textContent = '';
        byId('labelProgress').textContent = '';
        dialog.close();
    }
    dialog.oncancel = e => { e.preventDefault(); finish(); };
    byId('labelClose').onclick = finish;
    photo.onclick = () => photo.classList.toggle('zoom');
    byId('readLabels').onclick = () => files.click();

    async function next() {
        const job = batch;
        if (++job.index >= job.files.length) return finish();
        releasePhoto();
        const file = job.files[job.index];
        const patient = [job.patient.patientFullName, job.patient.patientHistoryNumber].filter(Boolean).join(' · ');
        const status = 'Фото ' + (job.index+1) + ' из ' + job.files.length + ' · ' + (patient || 'Данные пациента отсутствуют');
        byId('labelProgress').textContent = status + ' · Распознавание…';
        byId('labelError').textContent = '';
        form.hidden = true;
        byId('labelSkip').disabled = true;
        try {
            if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error('Выберите JPEG, PNG или WebP.');
            photo.src = URL.createObjectURL(file);
            if (!job.worker) {
                const worker = await FillBarsLabelOCR.loadReader();
                if (job !== batch) return worker.terminate();
                job.worker = worker;
            }
            const result = await FillBarsLabelOCR.scan(job.worker,file);
            if (job !== batch) return;
            job.result = result;
            for (const key of Object.keys(fields)) form.elements[key].value = result.values[key];
            byId('labelVerified').checked = false;
            byId('labelProgress').textContent = status + ' · Нажмите на фото для увеличения';
            byId('labelNotice').textContent = (result.conflict ? 'Номера расходятся. Переснимите этикетку.' :
                result.id ? 'Штрихкод ' + result.id : 'Штрихкод не прочитан. Обязательно сверьте номер вручную.') +
                ' Печать на этикетке — ' + (result.printed || 'не распознана') + '. Проверьте все значения.';
            if (result.dateWarning) {
                byId('labelNotice').textContent += ' Срок годности прочитан неоднозначно. Обязательно сверьте дату с этикеткой.';
            }
            form.querySelector('button').disabled = result.conflict;
            form.hidden = false;
        } catch (error) {
            if (job !== batch) return;
            byId('labelProgress').textContent = status + ' · ' + (error.message || 'Ошибка распознавания. Попробуйте другое фото.');
        } finally {
            if (job === batch) byId('labelSkip').disabled = false;
        }
    }
    byId('labelSkip').onclick = next;
    byId('clearButton').addEventListener('click', () => {
        queueMicrotask(() => {
            if (!select.hidden) switchDraft(active);
        });
    });
    files.onchange = () => {
        if (!files.files.length || batch) return;
        batch = {files:[...files.files],index:-1,patient:Object.fromEntries(patientFields.map(k=>[k,byId(k).value]))};
        files.value = '';
        dialog.showModal();
        next();
    };
    form.onsubmit = e => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(form));
        const error = byId('labelError');
        if (batch.result.conflict || !byId('labelVerified').checked) return;
        if (batch.result.id && v.componentUnitNumber !== batch.result.id) {
            error.textContent = 'Номер расходится со штрихкодом. Переснимите этикетку.';
            return;
        }
        if (v.collectionDate > v.expirationDate) {
            error.textContent = 'Срок годности раньше заготовки. Проверьте даты.';
            return;
        }
        drafts[active] = values();
        if (drafts.some(d => d.componentUnitNumber.replace(/\s/g,'') === v.componentUnitNumber)) {
            error.textContent = 'Для этого номера уже есть протокол.';
            return;
        }
        drafts.push({...batch.patient,...v});
        switchDraft(drafts.length-1, true);
        next();
    };
})();
