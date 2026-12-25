(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const normalize = value => String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
    const number = d => String(d.componentUnitNumber || '').replace(/\s/g,'');
    const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(value))), b=>b.toString(16).padStart(2,'0')).join('');
    const button = (parent,text,action) => {
        const node=document.createElement('button');
        node.type='button';
        node.textContent=text;
        node.onclick=action;
        parent.append(node);
        return node;
    };
    async function exchange(request) {
        let timer;
        try {
            const response=await Promise.race([
                chrome.runtime.sendNativeMessage('ru.fillbars.temperature',request),
                new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Папка не ответила вовремя.')),12000);})
            ]);
            if(!response?.ok) {
                const error=Error(response?.error || 'Нет ответа от компонента обмена.');
                error.conflict=response?.conflict;
                throw error;
            }
            return response;
        } finally {clearTimeout(timer);}
    }

    globalThis.initTransfusionJournal = async payload => {
        const info=document.createElement('div');
        const status=document.createElement('div');
        info.className=status.className='payload-warning';
        $('transfusionSheet').before(info);
        $('registerRows').before(status);
        const notify = message => {info.textContent=status.textContent=message;};
        const {hospital,patient}=payload || {};
        const origin=hospital?.origin;
        const admission=/^[1-9]\d*$/.test(hospital?.admission || '') ? hospital.admission : '';
        const identity=d=>JSON.stringify([normalize(d.patientFullName),d.patientBirthDate,normalize(d.patientHistoryNumber)]);
        const source=identity({patientFullName:patient?.fullName,patientBirthDate:patient?.birthDate,
            patientHistoryNumber:patient?.historyNumber});
        if(!/^https?:\/\//.test(origin || '') || !patient?.fullName || !patient.birthDate || !hospital.history ||
            (!admission && !hospital.start)) {
            notify('Журнал недоступен. Откройте протокол из истории болезни БАРС с ФИО, датой рождения, номером и идентификатором или датой госпитализации.');
            return;
        }
        let register,busy=false;
        document.addEventListener('transfusion-register-open',e=>{register=e.detail;});
        const site=await digest(origin);
        const episode=await digest(JSON.stringify([site,normalize(hospital.history),admission || hospital.start]));
        const prefix='transfusion-pending:'+episode+':';
        const records=new Map();
        const pending=new Map();
        let path='', connected=false, problem='';
        const controls=[];
        const toolbar=document.querySelector('.protocol-actions');
        const actionBar=document.querySelector('.register-actions');
        const snapshot=()=>globalThis.getTransfusionDrafts();
        const initial={...snapshot().rows[0]};
        const valid = record => record?.episode===episode && record.fields && identity(record.fields)===source &&
            /^\d{14}$/.test(record.unit) && record.unit===number(record.fields) &&
            record.register && typeof record.register.doctor==='string' && record.fields.transfusionDate &&
            Object.values(record.fields).every(value=>typeof value==='string') &&
            Object.values(record.register).every(value=>typeof value==='string');
        const report = () => notify('Журнал госпитализации · записей '+records.size+'. '+
            (connected?'Общая папка подключена. ':'Общая история недоступна. '+problem+' ')+
            (pending.size?'Ожидают отправки — '+pending.size+'. ':'')+
            'Для сохранения откройте «Лист регистрации». Протоколы с отметкой ✓ доступны для повторной печати.');
        async function run(task){
            if(busy)return;
            busy=true;
            const locked=[...controls,$('openRegister'),$('backToProtocol'),$('readLabels'),$('printRegister'),$('labelDrafts')];
            const editor=document.querySelector('.register-editor');
            editor.inert=true;
            const restore=locked.filter(el=>!el.disabled);
            locked.forEach(el=>el.disabled=true);
            try {await task();}
            catch(error){notify('Журнал · '+error.message);}
            finally {
                restore.forEach(el=>el.disabled=false);
                editor.inert=false;
                busy=false;
                sync.hidden=!pending.size;
            }
        }
        function attach(record,index){
            if(!valid(record))throw Error('Несовпадение данных пациента или повреждение записи. Проверьте журнал.');
            if(records.has(record.unit))return;
            globalThis.attachTransfusionRecord(record,index);
            records.set(record.unit,record);
        }
        async function network(){
            const key='temperature-settings:'+origin;
            return (await chrome.storage.local.get(key))[key]?.path || '';
        }
        async function load(){
            notify('Проверяю журнал госпитализации…');
            connected=false;
            path=await network();
            let remote=[];
            try {
                if(!path)throw Error('Укажите сетевую папку в настройках температурного листа.');
                const response=await exchange({op:'transfusion-list',path,site,episode});
                if(!Array.isArray(response.records))throw Error('Обновите компонент обмена.');
                remote=response.records;
                connected=true;
            }catch(error){problem=path?'Проверьте сетевую папку и версию компонента обмена Windows.':error.message;}
            const combined=new Map();
            for(const item of remote){
                const record=JSON.parse(item.protocol);
                if(!valid(record)||record.unit!==item.unit)throw Error('Общие записи не прошли сверку личности и номера. Загрузка остановлена.');
                combined.set(item.unit,record);
            }
            const keys=chrome.storage.local.getKeys ? await chrome.storage.local.getKeys() :
                Object.keys(await chrome.storage.local.get(null));
            const local=await chrome.storage.local.get(keys.filter(k=>k.startsWith(prefix)));
            pending.clear();
            const conflicts=[];
            for(const [key,record] of Object.entries(local)){
                if(!valid(record)||key!==prefix+record.unit)throw Error('Локальные записи не прошли сверку личности и номера.');
                const shared=combined.get(record.unit);
                if(shared?.id===record.id){
                    await chrome.storage.local.remove(key);
                    continue;
                }
                pending.set(record.unit,record);
                if(shared)conflicts.push(record.unit);
                else combined.set(record.unit,record);
            }
            for(const record of [...combined.values()].sort((a,b)=>a.fields.transfusionDate.localeCompare(b.fields.transfusionDate))){
                const existing=records.get(record.unit);
                if(existing && existing.id!==record.id) conflicts.push(record.unit);
                else attach(record);
            }
            report();
            if(conflicts.length) notify('Конфликт номеров · '+[...new Set(conflicts)].join(', ')+'. Локальная запись сохранена отдельно. Сверьте с общей папкой до печати.');
        }
        async function persist(record,local){
            if(!local){
                if(!connected || path!==await network())throw Error('Обновите историю и проверьте настройки общей папки.');
                await exchange({op:'transfusion-add',site,path,episode,unit:record.unit,protocol:JSON.stringify(record)});
                return;
            }
            const key=prefix+record.unit;
            await navigator.locks.request(key,async()=>{
                if((await chrome.storage.local.get(key))[key])throw Error('Этот номер уже сохранён локально. Обновите историю.');
                await chrome.storage.local.set({[key]:record});
            });
            pending.set(record.unit,record);
        }
        async function save(){
            const {rows,header}=register;
            const selected=rows.filter(r=>r.include&&!r.fixed);
            if(!selected.length)throw Error('Отметьте хотя бы один новый пакет.');
            const all=snapshot().rows;
            const batch=selected.map(row=>{
                const d=all[row.index];
                if(identity(d)!==source || d.fixed)throw Error('Проверьте пациента и госпитализацию.');
                if(!/^\d{14}$/.test(row.number)||!row.name||!row.day||!row.doctor.trim()||
                    !Number.isInteger(Number(row.ml))||Number(row.ml)<=0)throw Error('Нужны компонент, 14 цифр номера, объём, дата и врач для каждого выбранного пакета.');
                if(all.filter(item=>number(item)===row.number).length!==1||records.has(row.number))throw Error('Повтор номера '+row.number+'. Проверьте протоколы.');
                const fields={...d,componentUnitNumber:row.number,transfusionDate:row.day,
                    componentVolume:row.ml,transfusionDoctor:row.doctor===patient.doctorFullName?patient.doctorName:row.doctor};
                const record={episode,id:crypto.randomUUID(),unit:row.number,savedAt:new Date().toISOString(),fields,
                    register:{staff:row.staff,complications:row.complications,doctor:row.doctor,room:header.room,card:header.card}};
                if(!valid(record))throw Error('Неполные данные протокола.');
                return {record,index:row.index};
            });
            const local=!connected;
            const target=local?'только на этом компьютере в профиле браузера. Общая история недоступна':'в общей папке '+path;
            if(!confirm('Сохранить '+target+'?\n'+patient.fullName+' · № '+hospital.history+'\n'+
                batch.map(({record:r})=>r.unit+' · '+r.fields.transfusionDate+' · '+r.fields.componentVolume+' мл').join('\n')+
                '\nПодтверждаю проведение трансфузий, фактические объёмы и результаты наблюдений. Записи доступны только для чтения.'))return;
            let count=0;
            try {
                for(const {record,index} of batch){
                    await persist(record,local);
                    attach(record,index);
                    count++;
                }
                report();
            } catch(error) {
                if(!error.conflict)connected=false;
                throw Error('Сохранено '+count+' из '+batch.length+'. '+error.message+' Обновите историю перед повтором.');
            } finally {
                if(count) $('backToProtocol').onclick();
            }
        }
        const history=button(toolbar,'История трансфузий',()=>run(async()=>{
            await load();
            if(records.size) $('openRegister').onclick();
        }));
        const add=button(toolbar,'Новый протокол',()=>globalThis.newTransfusionDraft(initial));
        const sync=button(toolbar,'Отправить локальные записи',()=>run(async()=>{
            await load();
            if(!connected||!pending.size)return;
            if(!confirm('Передать локальные протоколы ('+pending.size+') для '+patient.fullName+' в '+path+'?'))return;
            for(const [unit,record] of pending){
                await persist(record,false);
                await chrome.storage.local.remove(prefix+unit);
                pending.delete(unit);
            }
            report();
        }));
        sync.hidden=true;
        const saveButton=button(actionBar,'Сохранить в журнал',()=>run(save));
        controls.push(history,add,sync,saveButton);
        document.querySelector('.register-editor p').textContent='Отметьте проведённые трансфузии. При сохранении в журнал будут учтены дата, фактический объём, врач и дополнения к листу. Сверьте показатели наблюдения в каждом протоколе. Записи с отметкой ✓ доступны только для чтения.';
        await run(load);
    };
})();
