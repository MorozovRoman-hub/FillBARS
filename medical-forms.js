(async function (scope) {
    'use strict';
    const titles = { palliative: 'Заключение ВК для паллиативной помощи', cec: 'КЭК — представление и заключение', histology: 'Гистология — направление 014/у и протокол 014-1/у', military: 'Выписка для военнослужащих', commission: 'Заключение врачебной комиссии', referral: 'Направление — форма 057/у-04', oncology: 'Извещение о впервые выявленном новообразовании', tmk: 'Заявка на телемедицинскую консультацию', skt: 'Направление на СКТ', operationConsent: 'Согласие на операцию', anesthesiaConsent: 'Согласие на анестезию', colonoscopyConsent:'Согласие на колоноскопию', bronchoscopyConsent:'Согласие на бронхоскопию', gastroscopyConsent:'Согласие на гастроскопию', thrombolysisConsent:'Согласие на тромболизис', operationProtocol:'Протокол операции', workInjury315:'Медицинское заключение 315-1/у', workInjury316:'Медицинское заключение 316-1/у', epidemicInvestigation:'Карта эпидемиологического расследования', centralCatheter:'Протокол катетеризации центральной вены' };
    Object.assign(titles, {oncologyDischarge:'Выписка онкологического пациента — форма 027-1/у',advancedOncology:'Протокол запущенной формы ЗНО — форма 027-2/у'});
    const oncologyChoiceSections = [
        {id:'sex',title:'05. Пол',rows:[16]},
        {id:'residence',title:'08. Житель',rows:[21]},
        {id:'stage',title:'16. Стадия опухолевого процесса',rows:[32,33,34,35]},
        {id:'metastases',title:'17. Локализация отдалённых метастазов',rows:[37,38,39,40,41],multiple:true},
        {id:'confirmation',title:'18. Метод подтверждения диагноза',rows:[43,44,45],multiple:true},
        {id:'detection',title:'19. Обстоятельства выявления опухоли',rows:[47,48,49,50]}
    ];
    const labels = { fullName:'ФИО пациента',surname:'Фамилия',firstName:'Имя',patronymic:'Отчество',birthDate:'Дата рождения',medicalOrganization:'Медицинская организация',organizationAddress:'Адрес организации',department:'Отделение',doctorName:'Врач',doctorPhone:'Телефон врача',doctorPosition:'Должность врача',documentDate:'Дата документа',documentNumber:'Номер документа',passport:'Документ: тип, серия, номер, кем и когда выдан',policyNumber:'Полис ОМС',snils:'СНИЛС',insurer:'Страховая организация',registeredAddress:'Адрес регистрации',actualAddress:'Фактический адрес',diagnosis:'Диагноз',icdCode:'Код МКБ',rank:'Воинское звание',startDate:'Начало лечения',endDate:'Окончание лечения',healthGroup:'Группа состояния здоровья',destination:'Куда направлен пациент',benefitCode:'Код льготы',patientPhone:'Телефон пациента',socialStatus:'Социальный статус',disability:'Инвалидность',workPlace:'Место работы и должность',vmpCode:'Код профиля и вида ВМП',purpose:'Цель направления',diseaseCourse:'Характер заболевания',referralKind:'Первичное / повторное направление',escortNeeded:'Нужно ли сопровождение',escort:'Сопровождающий: ФИО, паспорт',transport:'Способ транспортировки и обоснование',departmentHead:'Заведующий отделением',commissionChair:'Председатель врачебной комиссии',ogrn:'ОГРН',referralReason:'Обоснование направления',addressExtra:'Дополнение к адресу',firstVisitDate:'Первое обращение',diagnosisDate:'Дата установления диагноза',tumorNumber:'Порядковый номер опухоли',morphology:'Морфологический тип',tnm:'TNM',adminRepresentative:'Представитель администрации',careSetting:'Условия оказания помощи',requestType:'Тип запроса',consultationKind:'Вид консультации',specialty:'Специальность',concomitantDiagnosis:'Сопутствующие диагнозы',attachments:'Прилагаемые документы' };
    Object.assign(labels,{ethnicGroup:'Этническая группа',postalCode:'Почтовый индекс',professionalGroup:'Профессиональная группа',historyNumber:'Номер истории болезни',clinicalInfo:'Дополнительные клинические сведения',studyRestrictions:'Ограничения к исследованию',anatomicArea:'Область исследования',studyType:'Вид рентгенологического или СКТ исследования',studyPurpose:'Цель исследования',doctorContacts:'Телефон и электронная почта врача',birthYear:'Год рождения',address:'Адрес регистрации',operationName:'Название операции',age:'Возраст',protocolNumber:'Номер протокола',operationStart:'Начало операции',operationEnd:'Окончание операции',operationDuration:'Продолжительность операции',operationCode:'Код операции',bloodGroupAbo:'Группа крови ABO',bloodGroupRh:'Резус-фактор',risk:'Операционный риск',operationPlan:'План операции',operationDescription:'Описание операции',intraoperativeComplications:'Интраоперационные осложнения',equipment:'Использованное оборудование',instrumentCount:'Инструменты — результат подсчёта',swabCount:'Салфетки — результат подсчёта',bloodLoss:'Кровопотеря',anesthesia:'Анестезия',postopDiagnosis:'Послеоперационный диагноз',assistantDoctor:'Ассистент',anesthesiologist:'Анестезиолог'});
    Object.assign(labels,{employer:'Работодатель',injurySeverity:'Степень тяжести повреждения',finalDiagnosis:'Заключительный диагноз',organizationHead:'Руководитель медицинской организации',procedureStart:'Начало процедуры',procedureEnd:'Окончание процедуры',procedureDuration:'Длительность процедуры, мин'});
    const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const dateText = value => String(value || '').replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$3.$2.$1');
    function excelDate(value) {
        const m = dateText(value).match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
        if (!m) return null;
        const date = new Date(Date.UTC(+m[3], +m[2]-1, +m[1]));
        if (date.getUTCFullYear() !== +m[3] || date.getUTCMonth() !== +m[2]-1 || date.getUTCDate() !== +m[1]) return null;
        return (date.getTime() - Date.UTC(1899,11,30)) / 86400000;
    }
    function createFile(template, values) {
        values = {...template.fieldDefaults, ...values};
        const decoder = new TextDecoder(), encoder = new TextEncoder();
        return scope.__FillBARSOfficeExport__.createZip(template.entries.map(entry => {
            const bytes = Uint8Array.from(atob(entry.data), char => char.charCodeAt(0));
            if (!/\.(xml|rels)$/.test(entry.name)) return {name:entry.name,data:bytes};
            let xml = decoder.decode(bytes);
            const remainingValues = {...values};
            if(template.extension==='docx'&&entry.name==='word/document.xml'){
                const escapeText = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
                for(const [field,value] of Object.entries(values)){
                    if(typeof value!=='string'||!/[\r\n]/.test(value)) continue;
                    const token=`{{${field}}}`;
                    if(!xml.includes(token)) continue;
                    xml=xml.split(token).join(value.split(/\r\n?|\n/).map(escapeText).join('</w:t><w:br/><w:t xml:space="preserve">'));
                    delete remainingValues[field];
                }
            }
            if (template.extension === 'xlsx' && entry.name === 'xl/worksheets/sheet1.xml') {
                for (const [cell,field] of Object.entries(template.dateCells || {})) {
                    const serial = excelDate(values[field]);
                    if (serial === null) continue;
                    const pattern = new RegExp(`<((?:[\\w]+:)?c)\\b([^>]*\\br="${cell}"[^>]*)>[\\s\\S]*?<\\/\\1>`);
                    xml = xml.replace(pattern, (_match, tag, attrs) => {
                        const prefix = tag.includes(':') ? tag.split(':')[0]+':' : '';
                        return `<${tag}${attrs.replace(/\s+t="[^"]*"/,'')}><${prefix}v>${serial}</${prefix}v></${tag}>`;
                    });
                }
            }
            xml = scope.__FillBARSOfficeExport__.fillXml(xml, remainingValues);
            return {name:entry.name,data:encoder.encode(xml)};
        }));
    }
    const api = {createFile,excelDate,dateText,titles}; scope.__FillBARSMedicalForms__=api;
    if (typeof module !== 'undefined') module.exports=api;
    if (!scope.document?.getElementById('fields')) return;
    const params = new URLSearchParams(location.search), key=params.get('payload');
    const kind=params.get('template');
    let payload={};
    const fromCECPanel = kind === 'cec' && /^fillbars-cec-print-[0-9a-f-]{36}$/.test(key || '');
    try {
        if (fromCECPanel) {
            const saved = (await chrome.storage.session.get(key))[key];
            await chrome.storage.session.remove(key);
            if (saved && Date.now() - saved.generatedAt <= 600000) payload = saved;
        } else if (key?.startsWith('fillbars-medical-')) {
            payload = await scope.FillBARSDocuments.take(key, 'fillbars-medical-') || {};
        }
    } catch (_) { /* Blank form remains available. */ }
    const template=scope.__FillBARSMedicalTemplates__[kind];
    if (!template) { document.getElementById('notice').textContent='Неизвестный шаблон.'; document.getElementById('download').disabled=true;return; }
    const patient=payload.patient||{}, now=new Date();
    const values={...patient, documentDate:dateText(patient.appointmentDate||`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`),birthDate:dateText(patient.birthDate),birthYear:String(patient.birthDate||'').match(/\b(?:19|20)\d{2}\b/)?.[0]||'',address:patient.registeredAddress||'',startDate:dateText(patient.startDate),endDate:dateText(patient.endDate),doctorContacts:[patient.doctorPhone,patient.doctorEmail].filter(Boolean).join(', ')};
    for(const field of template.manualFields||[]) values[field]='';
    for(const [field,value] of Object.entries(template.fieldDefaults||{})) values[field]=value;
    if(kind==='operationProtocol'){
        values.instrumentCount='Посчитаны, счёт сходится.';
        values.swabCount='Посчитаны, счёт сходится.';
    }
    const birthMatch=values.birthDate.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if(birthMatch){const birth=new Date(+birthMatch[3],+birthMatch[2]-1,+birthMatch[1]);const today=new Date();if(birth.getFullYear()===+birthMatch[3]&&birth.getMonth()===+birthMatch[2]-1&&birth.getDate()===+birthMatch[1]) values.age=String(today.getFullYear()-birth.getFullYear()-(today.getMonth()<birth.getMonth()||(today.getMonth()===birth.getMonth()&&today.getDate()<birth.getDate())?1:0));}
    const names=String(patient.fullName||'').split(/\s+/);
    for (const [i,field] of ['surname','firstName','patronymic'].entries()) values[field] ||= names[i]||'';
    values.passport=[patient.passportType,patient.passportSeries,patient.passportNumber,patient.passportIssuer,patient.passportDate].filter(Boolean).join(' ');
    document.title=titles[kind];document.getElementById('title').textContent=titles[kind];
    const consentNotice='Черновик согласия из предоставленного вами образца. Проверьте актуальность и применимость текста в вашей медицинской организации. Вид вмешательства, решения, дата согласия и подписи не заполняются автоматически; пациент или представитель подписывает документ после информирования.';
    if(kind.endsWith('Consent')) document.getElementById('notice').textContent=consentNotice;
    if(kind==='palliative') document.getElementById('notice').textContent='В решение ВК подставлен стандартный текст о признании пациента нуждающимся в паллиативной медицинской помощи. Его можно отредактировать. Заполните осмотр, рекомендации и состав комиссии, проверьте бланк перед печатью и подписанием.';
    if(kind==='cec') document.getElementById('notice').textContent='КЭК на одном книжном листе А4: сверху представление, снизу заключение, по одному экземпляру. Решения о нетрудоспособности, МСЭ, прогнозе и цели направления заполняются вручную.';
    if (fromCECPanel && !payload.patient) document.getElementById('notice').textContent = 'Данные пациента не загрузились. Откройте бланк из плашки КЭК заново или заполните поля вручную.';
    if(kind==='histology') document.getElementById('notice').textContent='В образце две страницы: направление 014/у и протокол 014-1/у. Проверьте сведения пациента и данные о материале. Протокол исследования заполняет лаборатория; даты забора, фиксация и заключение автоматически не определяются.';
    if(kind==='operationProtocol') document.getElementById('notice').textContent='Черновик протокола: описание операции необходимо сверить с фактически выполненным вмешательством, а предзаполненную запись о совпадении счёта инструментов и салфеток — с фактическим подсчётом до печати. Неподтверждённые сведения исправьте или удалите.';
    if(kind==='workInjury315'||kind==='workInjury316') document.getElementById('notice').textContent='Заключение по форме 315-1/у или 316-1/у: степень тяжести, окончательный диагноз и подпись не определяются автоматически. Проверьте данные и заполните их после медицинской оценки.';
    if(kind==='epidemicInvestigation') document.getElementById('notice').textContent='Карта эпидемиологического расследования: автоматически подставлены только имеющиеся сведения о пациенте. Выводы расследования и остальные разделы заполняет ответственный специалист.';
    if(kind==='centralCatheter') document.getElementById('notice').textContent='Черновик протокола катетеризации и согласия. Место доступа, техника, показания, осложнения и подписи не определяются автоматически; проверьте каждую страницу.';
    if(patient.patientDataWarning) document.getElementById('notice').textContent += ' '+patient.patientDataWarning;
    document.getElementById('download').textContent='Скачать '+template.extension.toUpperCase();
    const container=document.getElementById('fields'), preview=document.getElementById('preview');preview.className=kind;
    const sourceLayout=scope.__FillBARSMedicalPrintLayouts__?.[kind];
    const sourceImage=kind==='centralCatheter';
    if(kind==='operationProtocol') document.body.classList.add('operation-editor');
    const printFields=[];
    let printFrame;
    if(sourceLayout){
        document.body.classList.add('source-layout');
        document.querySelector('.preview-note').textContent='Предпросмотр и печать построены по разметке исходного Word-бланка. При длинном тексте проверьте переносы и число страниц перед печатью.';
        printFrame=document.createElement('iframe');
        printFrame.className='source-preview-frame';
        printFrame.title='Предпросмотр исходного бланка';
        if(sourceLayout.landscape) printFrame.style.width='calc(297mm + 24px)';
        printFrame.setAttribute('sandbox','allow-same-origin allow-modals');
        printFrame.addEventListener('load',()=>{
            if(kind==='operationProtocol') printFrame.style.height='1123px';
            try{printFrame.style.height=Math.max(1123,printFrame.contentDocument.documentElement.scrollHeight+8)+'px';}
            catch(_){printFrame.style.height=(sourceLayout.pages*1160)+'px';}
        });
        preview.append(printFrame);
        if(kind==='operationProtocol') setupOperationView();
    }
    function setupOperationView(){
        const body=document.body, panel=preview.parentElement;
        const narrow=scope.matchMedia?.('(max-width: 899px)');
        const note=panel.querySelector('.preview-note');
        const hint=note.textContent;
        note.replaceChildren();
        document.getElementById('print').textContent='Печать';
        document.getElementById('download').textContent='Скачать Word';
        function switches(label,items,key,initial){
            const group=document.createElement('div');
            group.className='op-switch';
            group.setAttribute('role','group');
            group.setAttribute('aria-label',label);
            function choose(value){
                body.dataset[key]=value;
                for(const button of group.children) button.setAttribute('aria-pressed',String(button.value===value));
                fit();
            }
            for(const [value,title] of Object.entries(items)){
                const button=document.createElement('button');
                button.type='button';
                button.textContent=title;
                button.value=value;
                button.onclick=()=>choose(value);
                group.append(button);
            }
            choose(initial);
            return {group,choose};
        }
        function fit(){
            // Масштабируем только экранное представление, оставляя размеры Word-бланка для печати.
            if(!printFrame.offsetWidth || !preview.clientWidth) return;
            const width=(preview.clientWidth-2)/printFrame.offsetWidth;
            const height=(panel.clientHeight-note.offsetHeight-20)/printFrame.offsetHeight;
            const scale=Math.max(.01,Math.min(width,body.dataset.fit==='all'?height:1.35));
            preview.style.height=Math.ceil(printFrame.offsetHeight*scale)+'px';
            printFrame.style.transform='translateX(-50%) scale('+scale+')';
        }
        const view=switches('Вид редактора',{fields:'Поля',split:'Рядом',paper:'Протокол'},'view',narrow?.matches?'fields':'split');
        document.getElementById('title').after(view.group);
        narrow?.addEventListener('change',()=>{if(narrow.matches && body.dataset.view==='split') view.choose('fields');});
        const caption=document.createElement('span');
        caption.textContent='Предпросмотр';
        caption.title=hint;
        note.append(caption,switches('Масштаб',{width:'По ширине',all:'Целиком'},'fit','width').group);
        printFrame.addEventListener('load',fit);
        if(scope.ResizeObserver){
            const observer=new ResizeObserver(fit);
            observer.observe(panel);
            observer.observe(preview);
        }
    }
    if(sourceImage){
        document.body.classList.add('operation-print','central-catheter-print');
        const slots=[
            [['fullName',7.4,14.85,85,'1. ФИО пациента '],['doctorName',7.4,16.7,85,'2. ФИО врача (ей) '],['historyNumber',7.4,18.55,85,'3. Медицинская карта № '],['department',7.4,20.4,85,'4. Название отделения '],['catheterTimeLine',7.4,22.2,87,''],['doctorName',7.4,66.25,50,'ФИО врача ', ' подпись __________'],['doctorName',7.4,82.75,50,'ФИО врача ', ' подпись __________']],
            [['fullName',16,20.9,25],['department',33,20.9,17],['medicalOrganization',48,20.9,42],['diagnosis',32,31.15,53],['doctorName',67,53.9,22]]
        ];
        for(let pageNumber=1;pageNumber<=2;pageNumber++){
            const page=document.createElement('div');page.className='source-print-page';
            const artwork=document.createElement('img');artwork.src=`images/central-catheter-page-${pageNumber}.png`;artwork.alt=`Протокол катетеризации — страница ${pageNumber}`;
            page.append(artwork);
            for(const [field,left,top,width,prefix='',suffix=''] of slots[pageNumber-1]){
                const value=document.createElement('span');value.className='source-print-value central-value';value.dataset.field=field;
                Object.assign(value.style,{left:left+'%',top:top+'%',width:width+'%',maxWidth:width+'%'});
                page.append(value);printFields.push([field,value,prefix,suffix]);
            }
            preview.append(page);
        }
    }
    const refresh=()=>{
        if(sourceLayout){
            printFrame.srcdoc=sourceLayout.html.replace(/\{\{(\w+)\}\}/g,(_match,field)=>escape(values[field]||''));
        }
        else if(sourceImage){
            for(const [field,element,prefix,suffix] of printFields){
                element.textContent=field==='catheterTimeLine'
                    ? `5. Дата, время: ${values.documentDate||''}. Начало ${values.procedureStart||''}. Окончание ${values.procedureEnd||''}. Длительность ${values.procedureDuration||''} мин.`
                    : (values[field] ? prefix+values[field]+suffix : '');
            }
        }
        else if(kind==='tmk') preview.innerHTML='<table>'+template.fields.map(field=>`<tr><td>${escape(labels[field]||field)}</td><td>${escape(values[field])}</td></tr>`).join('')+'</table>';
        else preview.innerHTML=template.preview.replace(/\{\{(\w+)\}\}/g,(_m,field)=>`<span class="value">${escape(values[field]||'________')}</span>`);
    };
    if(kind==='oncologyDischarge'&&printFrame){
        printFrame.addEventListener('load',()=>{
            const doc=printFrame.contentDocument;if(!doc)return;
            for(const node of doc.querySelectorAll('[data-fillbars-field]')){
                const field=node.dataset.fillbarsField;
                if(!Object.hasOwn(template.checkboxes||{},field))continue;
                node.setAttribute('role','checkbox');node.setAttribute('tabindex','0');
                node.setAttribute('aria-label',template.checkboxes[field]);
                node.setAttribute('aria-checked',String(values[field]==='☑'));
                node.style.cursor='pointer';
                const toggle=()=>{const input=document.getElementById(field);if(!input)return;input.checked=!input.checked;input.dispatchEvent(new Event('input',{bubbles:true}));};
                node.addEventListener('click',toggle);
                node.addEventListener('keydown',event=>{if(event.key===' '||event.key==='Enter'){event.preventDefault();toggle();}});
            }
        });
    }
    const operationTimes={};
    function updateOperationDuration(){
        const {operationStart:start,operationEnd:end}=operationTimes;
        const minutes=(end-start)/60000;
        let duration='';
        if(Number.isFinite(end)){
            const message=minutes<0?'Окончание раньше начала. Проверьте дату и время.':'';
            document.getElementById('operationEnd').setCustomValidity(message);
            document.getElementById('operationEndError').textContent=message;
        }
        if(minutes>=0){
            const hours=Math.floor(minutes/60);
            duration=(hours?hours+' ч ':'')+(minutes%60)+' мин';
        }
        values.operationDuration=duration;
        document.getElementById('operationDuration').value=duration;
    }
    function operationDateTime(input,label){
        const row=document.createElement('span');
        row.className='op-datetime';
        const date=document.createElement('input');
        date.type='date';
        date.min='2000-01-01';
        date.max='2099-12-31';
        date.setAttribute('aria-label',label.textContent+' — календарь');
        date.title='Выбрать дату';
        const time=document.createElement('input');
        time.type='time';
        time.setAttribute('aria-label',label.textContent+' — выбор времени');
        time.disabled=true;
        time.title='Сначала укажите дату';
        input.placeholder='дд.мм.гг чч.мм';
        input.inputMode='numeric';
        input.title='День, месяц, год (две цифры), часы и минуты';
        const error=document.createElement('small');
        error.id=input.id+'Error';
        input.setAttribute('aria-describedby',error.id);
        function update(){
            const parts=input.value.match(/^(\d\d)\.(\d\d)\.(\d\d)(?: (.*))?$/);
            date.value=parts?'20'+parts[3]+'-'+parts[2]+'-'+parts[1]:'';
            time.value=parts?.[4]?.replace('.',':')||'';
            time.disabled=!date.value;
            time.title=date.value?'Выбрать время':'Сначала укажите дату';
            const message=!input.value?'':parts&&!date.value?'Проверьте дату':
                !date.value?'Введите дату и время':!time.value?'Введите время от 00.00 до 23.59':'';
            input.setCustomValidity(message);
            error.textContent=message;
            values[input.id]=message?'':input.value;
            // Обе части заданы по часам на бланке, без пересчёта часового пояса браузера.
            operationTimes[input.id]=date.valueAsNumber+time.valueAsNumber;
            updateOperationDuration();
            refresh();
        }
        input.addEventListener('input',()=>{
            const raw=input.value;
            let count=raw.slice(0,input.selectionStart).replace(/\D/g,'').length;
            let digits=raw.replace(/\D/g,'');
            if(/^\d{2}\.\d{2}\.20\d{2}\s\d{2}[:.]\d{2}$/.test(raw)){
                digits=digits.slice(0,4)+digits.slice(6);
                count=10;
            }
            const groups=digits.slice(0,10).match(/\d{1,2}/g)||[];
            input.value=groups.map((g,i)=>['','.','.',' ','.'][i]+g).join('');
            const pos=count+Math.max(0,Math.floor((count-1)/2));
            input.setSelectionRange(pos,pos);
            update();
        });
        input.addEventListener('keydown',event=>{
            if(input.selectionStart!==input.selectionEnd) return;
            const pos=input.selectionStart;
            if(event.key==='Backspace' && /[. ]/.test(input.value[pos-1])) input.setSelectionRange(pos-2,pos);
            if(event.key==='Delete' && /[. ]/.test(input.value[pos])) input.setSelectionRange(pos,pos+2);
        });
        date.addEventListener('change',()=>{
            const [year,month,day]=date.value.split('-');
            input.value=year?day+'.'+month+'.'+year.slice(2)+' '+(input.value.split(' ')[1]||''):'';
            update();
            input.focus();
            input.setSelectionRange(9,input.value.length);
        });
        time.addEventListener('change',()=>{
            input.value=input.value.slice(0,8)+' '+time.value.replace(':','.');
            update();
        });
        row.append(input,date,time);
        label.append(row,error);
    }
    const choiceSectionByField=new Map();
    if(kind==='oncology') for(const section of oncologyChoiceSections){
        section.fields=Object.keys(template.checkboxes||{}).filter(field=>section.rows.some(row=>field.startsWith(`check${row}x`)));
        for(const field of section.fields) choiceSectionByField.set(field,section);
    }
    for(const field of template.fields){
        if(kind==='operationProtocol'){
            const title=({protocolNumber:'Реквизиты и пациент',operationStart:'Операция',diagnosis:'Диагноз и риск',operationPlan:'Ход операции',instrumentCount:'Контроль и результат',doctorName:'Операционная бригада'})[field];
            if(title){
                const heading=document.createElement('h2');
                heading.textContent=title;
                container.append(heading);
            }
        }
        if(template.fieldSections?.[field]){
            const heading=document.createElement('h2');heading.className='field-section-title';heading.textContent=template.fieldSections[field];container.append(heading);
        }
        if(kind==='operationProtocol'&&field==='operationName'){
            const wrapper=document.createElement('div');wrapper.className='choice-section';
            const heading=document.createElement('label');heading.htmlFor='operationDraft';heading.textContent='Шаблон операции';
            const select=document.createElement('select');select.id='operationDraft';
            for(const [index,item] of [{name:'Выберите шаблон…'},...(scope.__FillBARSOperationCatalog__||[])].entries()){
                const option=document.createElement('option');option.value=index?String(index-1):'';option.textContent=item.name;select.append(option);
            }
            const appliedDefaults = new Map();
            select.addEventListener('change',()=>{
                const item = select.value && scope.__FillBARSOperationCatalog__?.[+select.value];
                if (!item) return;
                const setField = (field, value) => {
                    values[field] = value;
                    const input = document.getElementById(field);
                    if (input) input.value = value;
                };
                for (const [field, value] of appliedDefaults) {
                    if (values[field] === value) setField(field, '');
                }
                appliedDefaults.clear();
                for (const [field, value] of Object.entries(item.defaults || {})) {
                    if (String(values[field] ?? '').trim()) continue;
                    setField(field, value);
                    appliedDefaults.set(field, value);
                }
                setField('operationName', item.name);
                setField('operationDescription', item.text);
                refresh();
            });
            wrapper.append(heading,select);container.append(wrapper);
        }
        const section=choiceSectionByField.get(field);
        if(section){
            if(field!==section.fields[0]) continue;
            const wrapper=document.createElement('div');wrapper.className='choice-section';
            const heading=document.createElement('label');heading.htmlFor=`oncology-${section.id}`;heading.textContent=section.title;
            const select=document.createElement('select');select.id=`oncology-${section.id}`;select.name=section.id;
            const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=section.multiple?'Добавить вариант…':'Выберите вариант…';select.append(placeholder);
            for(const key of section.fields){
                values[key]=values[key]==='☑'?'☑':'□';
                const option=document.createElement('option');option.value=key;option.textContent=template.checkboxes[key];select.append(option);
            }
            const selected=document.createElement('div');selected.className='selected-choices';
            const updateSelected=()=>{
                selected.replaceChildren();
                if(!section.multiple) return;
                for(const key of section.fields.filter(key=>values[key]==='☑')){
                    const chip=document.createElement('button');chip.type='button';chip.className='choice-chip';
                    chip.textContent=`${template.checkboxes[key]} ×`;
                    chip.setAttribute('aria-label',`Убрать: ${template.checkboxes[key]}`);
                    chip.addEventListener('click',()=>{values[key]='□';updateSelected();refresh();});
                    selected.append(chip);
                }
            };
            select.addEventListener('change',()=>{
                if(section.multiple){if(select.value) values[select.value]='☑';select.value='';updateSelected();}
                else for(const key of section.fields) values[key]=key===select.value?'☑':'□';
                refresh();
            });
            if(!section.multiple) select.value=section.fields.find(key=>values[key]==='☑')||'';
            wrapper.append(heading,select);
            if(section.multiple){const hint=document.createElement('small');hint.textContent='Можно выбрать несколько вариантов';wrapper.append(hint,selected);updateSelected();}
            container.append(wrapper);
            continue;
        }
        const label=document.createElement('label');const options=template.options?.[field];
        const input=document.createElement(options?'select':template.multilineFields?.includes(field)||field.includes('Address')||['diagnosis','passport','referralReason','clinicalInfo','studyRestrictions','studyPurpose','operationPlan','operationDescription','intraoperativeComplications','equipment','postopDiagnosis'].includes(field)?'textarea':'input');
        if(options) for(const choice of ['',...options]){const option=document.createElement('option');option.value=choice;option.textContent=choice.trim()||'Не выбрано';input.append(option);}
        const check=Object.hasOwn(template.checkboxes||{},field);
        label.textContent=check ? template.checkboxes[field] : template.labels?.[field]||labels[field]||field;
        input.id=field;input.name=field;label.htmlFor=field;
        if(check){ input.type='checkbox';values[field]='□'; } else input.value=values[field]||'';
        if(kind==='operationProtocol' && ['operationStart','operationEnd'].includes(field)){
            operationDateTime(input,label);
            container.append(label);
            continue;
        }
        if(kind==='operationProtocol' && field==='operationDuration'){
            input.readOnly=true;
            input.placeholder='Рассчитается после ввода начала и окончания';
        }
        input.addEventListener('input',()=>{values[field]=check?(input.checked?'☑':'□'):input.value;refresh();});
        label.append(input);container.append(label);
    }
    function validOperationDates(){
        if(kind!=='operationProtocol') return true;
        const invalid=container.querySelector('.op-datetime input:invalid');
        if(!invalid) return true;
        if(document.body.dataset.view==='paper') document.querySelector('.op-switch [value=fields]').click();
        invalid.reportValidity();
        return false;
    }
    document.getElementById('print').addEventListener('click',async()=>{
        if(!validOperationDates()) return;
        if(sourceImage){
            await Promise.all([...preview.querySelectorAll('img')].map(img=>img.decode().catch(()=>undefined)));
            const clipped=[...printFields].filter(([_field,element])=>element.scrollWidth>element.clientWidth+1||element.scrollHeight>element.clientHeight+1).map(([field])=>labels[field]||field);
            if(clipped.length){document.getElementById('notice').textContent='Текст не помещается в строки исходного бланка: '+[...new Set(clipped)].join(', ')+'. Сократите текст или распечатайте отредактированный Word-файл.';return;}
        }
        if(sourceLayout){
            if(!printFrame.contentWindow){document.getElementById('notice').textContent='Предпросмотр ещё загружается. Повторите печать после появления страниц.';return;}
            printFrame.contentWindow.focus();printFrame.contentWindow.print();return;
        }
        window.print();
    });
    document.getElementById('download').addEventListener('click',()=>{
        if(!validOperationDates()) return;
        try {
            const bytes=createFile(template,values);
            const mime=template.extension==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
            const operation=kind==='operationProtocol';
            const url=URL.createObjectURL(new Blob([bytes],{type:operation?'application/octet-stream':mime}));
            const link=document.createElement('a');
            link.href=url;
            link.download=`FillBARS-${kind}-${new Date().toISOString().slice(0,10)}.${template.extension}`;
            if(operation){
                // Если браузер игнорирует download, просмотрщик не должен заменить редактор.
                link.target='_blank';
                link.rel='noopener noreferrer';
            }
            try { link.click(); }
            finally { setTimeout(()=>URL.revokeObjectURL(url),operation?30000:1000); }
        }catch(error){document.getElementById('notice').textContent='Не удалось создать файл: '+error.message;}
    });
    refresh();
})(globalThis);
