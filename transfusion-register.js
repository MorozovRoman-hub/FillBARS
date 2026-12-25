(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const clean = value => String(value || '').trim().replace(/\s+/g,' ');
    const identity = d => JSON.stringify([d.patientFullName,d.patientBirthDate,d.patientHistoryNumber]
        .map(v => clean(v).toLowerCase()));
    const unit = d => clean(d.componentUnitNumber).replace(/\s/g,'');
    const date = value => value ? value.split('-').reverse().join('.') : '';
    const litres = ml => Number(ml)>0 && Number.isFinite(Number(ml))
        ? (Number(ml)/1000).toFixed(3).replace('.',',') : '';
    const element = (tag,text='') => {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    };
    function makePage(header,rows) {
        const page = element('article');
        const title = element('div','ЛИСТ РЕГИСТРАЦИИ ТРАНСФУЗИИ\n(ПЕРЕЛИВАНИЯ) ДОНОРСКОЙ КРОВИ И (ИЛИ) ЕЕ КОМПОНЕНТОВ');
        title.className = 'register-title';
        const info = element('div');
        info.className = 'register-info';
        for(const [caption,value] of [
            ['Фамилия, имя, отчество (при наличии)',header.name],
            ['Дата рождения',date(header.birth)],
            ['№ медицинской карты',header.card],['№ палаты',header.room]
        ]) {
            const item = element('span',caption+' ');
            item.append(element('b',value || '________'));
            info.append(item);
        }
        const table = element('table');
        const columns = element('colgroup');
        for (const width of [16,6,6,9,13,11,13,11,15]) {
            const col = element('col');
            col.style.width = width+'%';
            columns.append(col);
        }
        table.append(columns);
        const head = table.createTHead();
        const top = head.insertRow(), bottom = head.insertRow();
        for(const caption of [
            'Наименование компонента крови','Количество','Дата проведения трансфузии',
            'Фамилия, имя, отчество (при наличии) лечащего врача (врача-специалиста), проводившего трансфузию',
            'Подпись лечащего врача (врача-специалиста), проводившего трансфузию',
            'Фамилия, имя, отчество (при наличии) медицинского работника, ответственного за выполнение трансфузии',
            'Подпись медицинской сестры, ответственной за выполнение трансфузии',
            'Информация о наличии посттрансфузионных осложнений (да/нет)'
        ]) {
            const cell = element('th',caption);
            if(caption==='Количество') cell.colSpan=2;
            else cell.rowSpan=2;
            top.append(cell);
        }
        bottom.append(element('th','литр'),element('th','единицы'));
        const body = table.createTBody();
        for(let i=0;i<14;i++){
            const row = body.insertRow(), d = rows[i];
            const entries = d ? [[d.name,d.number && '№ '+d.number].filter(Boolean).join('\n'),
                litres(d.ml),'1',date(d.day),d.doctor,'',d.staff,'',d.complications] : Array(9).fill('');
            for(const text of entries) row.insertCell().textContent=text;
        }
        page.append(title,info,table);
        return page;
    }
    globalThis.initTransfusionRegister = patient => {
        const saved = new Map(), headers = new Map();
        const source = identity({patientFullName:patient.fullName,patientBirthDate:globalThis.__FillBARSTransfusionProtocol__.normalizeDateForInput(patient.birthDate),
            patientHistoryNumber:patient.historyNumber});
        let rows,header,excluded;
        const show = () => {
            const selected = rows.filter(d=>d.include);
            const ids = selected.map(d=>d.number).filter(Boolean);
            const duplicate = new Set(ids).size !== ids.length;
            const warnings = [];
            if(!header.name || !header.birth || !header.card) warnings.push('Заполните данные пациента.');
            if(header.fallback && header.card===header.fallback) warnings.push('Вместо номера карты подставлен № истории болезни. Проверьте его.');
            if(excluded) warnings.push('Пропущено протоколов с другими данными пациента — '+excluded+'.');
            if(duplicate) warnings.push('Повторяется номер компонента. Снимите отметку с дубликата или исправьте протокол.');
            if(!selected.length) warnings.push('Нет выбранных протоколов с компонентом крови.');
            if(selected.some(d=>!d.day || !d.number || !d.name || !litres(d.ml) || !d.doctor || !d.staff || !d.complications))
                warnings.push('Есть незаполненные поля. Проверьте лист перед печатью.');
            $('registerStatus').textContent=warnings.join(' ');
            $('printRegister').disabled=duplicate || !selected.length;
            const pages = $('registerPages');
            pages.replaceChildren();
            if(duplicate) return;
            for(let i=0;i<selected.length;i+=14)
                pages.append(makePage(header,selected.slice(i,i+14)));
        };
        function editRow(row) {
            const box = element('div');
            box.className='register-row';
            for(const [key,caption,type] of [
                ['include',[row.name,row.number && '№ '+row.number].filter(Boolean).join(' · '),'checkbox'],
                ['ml','Объём, мл','number'],['day','Дата трансфузии','date'],
                ['doctor','Врач','text'],['staff','Ответственный медработник','text'],
                ['complications','Осложнения','select']
            ]) {
                const label = element('label',caption);
                const input = element(type==='select'?'select':'input');
                input.name=key;
                input.disabled=Boolean(row.fixed && key!=='include');
                input.autocomplete='off';
                if(type==='select') input.append(new Option('—',''),new Option('Да','Да'),new Option('Нет','Нет'));
                else input.type=type;
                if(type==='number'){input.min='1';input.step='1';}
                if(type==='checkbox'){input.checked=row[key];label.prepend(input);}
                else {input.value=row[key];label.append(input);}
                input.oninput=()=>{
                    row[key]=type==='checkbox'?input.checked:input.value;
                    show();
                };
                box.append(label);
            }
            return box;
        }
        function open() {
            const snapshot = globalThis.getTransfusionDrafts();
            const current = snapshot.rows[snapshot.active];
            const key = identity(current);
            if(!headers.has(key)) headers.set(key,{
                name:current.patientFullName,birth:current.patientBirthDate,
                card:(source===key && patient.medicalCardNumber) || current.patientHistoryNumber,room:'',
                fallback:source===key && patient.medicalCardNumber ? '' : current.patientHistoryNumber
            });
            header=headers.get(key);
            $('registerPatient').textContent=[header.name,date(header.birth)].filter(Boolean).join(' · ') || 'Пациент не указан';
            for(const [id,field] of [['registerCard','card'],['registerRoom','room']]){
                $(id).value=header[field] || '';
                $(id).oninput=()=>{header[field]=$(id).value;show();};
            }
            rows=[];
            excluded=0;
            snapshot.rows.forEach((d,i)=>{
                if(!clean(d.componentName) && !unit(d)) return;
                if(identity(d)!==key){excluded++;return;}
                const name=clean(d.componentName), number=unit(d);
                const rowKey=JSON.stringify([key,i,name,number]);
                const doctor=source===key && d.transfusionDoctor && d.transfusionDoctor===patient.doctorName
                    ? patient.doctorFullName || d.transfusionDoctor : d.transfusionDoctor;
                const fromProtocol={ml:d.componentVolume || '',day:d.transfusionDate || '',doctor:doctor || ''};
                const row=saved.get(rowKey) || {name,number,include:true,staff:'',complications:'',previous:{}};
                row.index=i;
                row.fixed=!!d.fixed;
                if(d.fixed){
                    Object.assign(row,{staff:d.fixed.staff,complications:d.fixed.complications});
                    fromProtocol.doctor=d.fixed.doctor;
                    if(!header.room && d.fixed.room) header.room=$('registerRoom').value=d.fixed.room;
                    if(d.fixed.card && (!header.card || header.card===header.fallback)) header.card=$('registerCard').value=d.fixed.card;
                }
                for(const field of Object.keys(fromProtocol)){
                    if(row.previous[field]!==fromProtocol[field]) row[field]=fromProtocol[field] || '';
                }
                row.previous=fromProtocol;
                saved.set(rowKey,row);
                rows.push(row);
            });
            rows.sort((a,b)=>(a.day || '9999').localeCompare(b.day || '9999'));
            $('registerRows').replaceChildren(...rows.map(editRow));
            show();
            document.dispatchEvent(new CustomEvent('transfusion-register-open',{detail:{rows,header}}));
            document.body.classList.add('register-open');
            $('register').hidden=false;
            window.scrollTo(0,0);
        }
        $('openRegister').disabled=false;
        $('openRegister').onclick=open;
        $('backToProtocol').onclick=()=>{
            $('register').hidden=true;
            document.body.classList.remove('register-open');
            $('openRegister').focus();
        };
        $('printRegister').onclick=()=>window.print();
    };
})();
