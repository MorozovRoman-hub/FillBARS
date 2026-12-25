(() => {
    'use strict';
    const prepare = document.getElementById('prepareDischarge');
    const apply = document.getElementById('applyDischarge');
    const status = document.getElementById('dischargeStatus');
    const preview = document.getElementById('dischargePreview');
    const run = (target,action,input={}) => chrome.scripting.executeScript({
        target, world:'MAIN', func:dischargeAction, args:[action,input]
    });
    let draft;
    function selected() {
        const values = {};
        for (const box of preview.querySelectorAll('input:checked')) {
            const id = box.dataset.group;
            values[id] = (values[id] ? values[id]+'\n' : '')+box.value;
        }
        return values;
    }
    preview.onchange = () => { apply.disabled = !Object.keys(selected()).length; };
    function line(parent,tag,text) {
        const element = document.createElement(tag);
        element.textContent = text;
        parent.append(element);
        return element;
    }
    async function handle(write) {
        prepare.disabled = true;
        apply.hidden = true;
        status.textContent = write ? 'Проверяем форму…' : 'Читаем текущую историю болезни…';
        const values = selected();
        preview.replaceChildren();
        try {
            const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
            const target = {tabId:tab.id,allFrames:true};
            if (!write) await chrome.scripting.executeScript({target,world:'MAIN',files:['kidney-bars-adapter.js']});
            const frames = (await run(target,'probe')).filter(frame=>frame.result);
            if (frames.length !== 1 || !frames[0].result.ready) {
                status.textContent = frames.length === 1 ? frames[0].result.error : 'Откройте одно окно выписного эпикриза в БАРС.';
                return;
            }
            const doc = frames[0].documentId;
            if (!doc || (write && (draft.doc !== doc || draft.tabId !== tab.id))) {
                status.textContent = 'Окно изменилось. Подготовьте черновик заново.';
                return;
            }
            if (!write) draft = {doc,tabId:tab.id,token:crypto.randomUUID()};
            const [{result}] = await run({tabId:tab.id,documentIds:[doc]},write?'apply':'preview',{...draft,values});
            if (result.error) { status.textContent = result.error; return; }
            if (write) {
                status.textContent = 'Заполнено полей — '+result.count+'. Проверьте текст в БАРС. Приём не сохранён.';
                return;
            }
            draft.signature = result.signature;
            status.textContent = 'История № '+result.number+'. '+(result.groups.length?'Отметьте нужные записи.':'Нет доступных записей.');
            const visits = new Map(result.groups.filter(g=>g.visit).map(g=>[g.visit,g.source]));
            const panels = new Map();
            if (visits.size > 1) {
                const label = line(preview,'label','Осмотр для выписки');
                const select = line(label,'select','');
                line(select,'option','Выберите осмотр').value = '';
                for (const [visit,source] of visits) {
                    line(select,'option',source).value = visit;
                    const panel = line(preview,'div','');
                    panel.hidden = true;
                    panels.set(visit,panel);
                }
                select.onchange = () => {
                    for (const [visit,panel] of panels) {
                        panel.hidden = visit !== select.value;
                        if (panel.hidden) for (const box of panel.querySelectorAll('input')) box.checked = false;
                    }
                };
            }
            for (const group of result.groups) {
                const parent = panels.get(group.visit) || preview;
                line(parent,'h4',group.title);
                if (parent === preview) line(parent,'small',group.source);
                if (group.reason) line(parent,'p',group.reason+' — только просмотр');
                if (group.options) {
                    const label = line(parent,'label','БАРС использует другой код поля. Выберите текст из этого осмотра и проверьте его.');
                    const select = line(label,'select','');
                    line(select,'option','Выберите поле осмотра').value = '';
                    group.options.forEach(({label,text},i)=>{
                        line(select,'option',label+' — '+text.slice(0,70)).value = String(i);
                    });
                    const detail = line(parent,'p','');
                    detail.style.whiteSpace = 'pre-wrap';
                    const confirm = line(parent,'label','Перенести в «'+group.title+'»');
                    const box = document.createElement('input');
                    box.type = 'checkbox';
                    box.dataset.group = group.id;
                    confirm.prepend(box);
                    confirm.style.display = 'none';
                    select.onchange = () => {
                        box.checked = false;
                        detail.textContent = box.value = group.options[select.value]?.text || '';
                        confirm.style.display = box.value && !group.reason ? 'block' : 'none';
                    };
                }
                for (const item of group.items) {
                    const label = line(parent,'label','');
                    label.style.cssText = 'padding:6px 0;white-space:pre-wrap;cursor:pointer;border-bottom:1px solid #dfe8e3';
                    if (group.reason) {
                        label.textContent = item;
                        continue;
                    }
                    const box = document.createElement('input');
                    box.type = 'checkbox';
                    box.value = item;
                    box.dataset.group = group.id;
                    label.append(box,' '+item);
                }
            }
            for (const warning of result.warnings) line(preview,'p',warning);
            apply.hidden = !result.groups.some(group=>!group.reason);
            apply.disabled = true;
        } catch {
            status.textContent = write ? 'Связь с формой потеряна. Проверьте поля в БАРС.' : 'Не удалось прочитать форму. Проверьте активную вкладку БАРС.';
        } finally { prepare.disabled = false; }
    }
    prepare.onclick = () => handle(false);
    apply.onclick = () => handle(true);
})();
