const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('Журнал: две госпитализации, повторное открытие, локальная очередь и синхронизация',async()=>{
    const remote=new Map(),storage={},origin='https://test.invalid';
    storage['temperature-settings:'+origin]={path:'test'};
    let connected=true;
    async function open(admission='100'){
        const dom=new JSDOM(read('transfusion.html'),{runScripts:'outside-only',url:'https://test.invalid/transfusion.html'});
        const w=dom.window;
        w.scrollTo=()=>{};
        w.confirm=()=>true;
        Object.defineProperty(w,'crypto',{value:crypto});
        w.TextEncoder=TextEncoder;
        w.navigator.locks={request:(_,fn)=>fn()};
        w.chrome={storage:{local:{
            getKeys:async()=>Object.keys(storage),
            get:async k=>Object.fromEntries([k].flat().filter(i=>i in storage).map(i=>[i,storage[i]])),
            set:async v=>Object.assign(storage,structuredClone(v)),
            remove:async k=>delete storage[k]
        }},runtime:{sendNativeMessage:async(_,q)=>{
            if(!connected)throw Error('offline');
            if(q.op==='transfusion-list')return {ok:true,records:[...remote.values()].filter(r=>r.episode===q.episode)};
            assert.equal(q.op,'transfusion-add');
            assert(!remote.has(q.episode+q.unit));
            remote.set(q.episode+q.unit,q);
            return {ok:true};
        }}};
        const $=id=>w.document.getElementById(id);
        const click=label=>[...w.document.querySelectorAll('button')].find(el=>el.textContent===label).onclick();
        await new Promise(resolve=>w.addEventListener('load',resolve));
        for(const f of ['transfusion','label-review','transfusion-register','transfusion-journal']) w.eval(read(f+'.js'));
        const patient={fullName:'Тест Пациент',birthDate:'1999-02-01',historyNumber:'123',doctorName:'Врач А.Б.',doctorFullName:'Врач Андрей Борисович'};
        w.__FillBARSTransfusionProtocol__.render({patient});
        w.initTransfusionRegister(patient);
        await w.initTransfusionJournal({hospital:{origin,admission,history:'123'},patient});
        const save=async n=>{
            $('componentName').value='Эритроцитарная взвесь';
            $('componentUnitNumber').value=String(n).padStart(14,'0');
            $('componentVolume').value='300';
            $('transfusionDate').value='2026-02-01';
            $('openRegister').click();
            const staff=w.document.querySelector('[name=staff]:not(:disabled)');
            staff.value='Тест сотрудник';
            staff.dispatchEvent(new w.Event('input'));
            await click('Сохранить в журнал');
            assert($('register').hidden,w.document.querySelector('#register .payload-warning').textContent);
        };
        return {w,$,click,save};
    }
    const a=await open();
    await a.save(1);
    assert.equal(remote.size,1);
    assert(a.$('componentVolume').disabled);
    a.w.close();
    const b=await open();
    assert.equal(b.$('labelDrafts').options.length,2);
    b.$('openRegister').click();
    assert.match(b.$('registerPages').textContent,/Тест сотрудник/);
    b.$('backToProtocol').click();
    await b.save(2);
    assert.equal(remote.size,2);
    b.w.close();
    const c=await open('101');
    assert(c.$('labelDrafts').hidden);
    c.w.close();
    connected=false;
    const d=await open();
    await d.save(3);
    assert.equal(remote.size,2);
    d.w.close();
    connected=true;
    const e=await open();
    assert.equal(e.$('labelDrafts').options.length,4);
    await e.click('Отправить локальные записи');
    assert.equal(remote.size,3);
    assert.equal(Object.keys(storage).length,1);
    e.w.close();
});
