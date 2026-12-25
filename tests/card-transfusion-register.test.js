const {test} = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');

test('Transfusion register isolates patients, paginates, preserves edits and blocks duplicate units',()=>{
    const dom=new JSDOM(read('transfusion.html'),{runScripts:'outside-only'});
    try {
        const w=dom.window;
        w.scrollTo=()=>{};
        const $=id=>w.document.getElementById(id);
        const row={patientFullName:'Тест',patientBirthDate:'2000-01-01',patientHistoryNumber:'77',
            componentName:'Эритроцитарная взвесь',componentVolume:'303',transfusionDate:'2026-03-01',
            transfusionDoctor:'Врач А. Б.'};
        const rows=Array.from({length:15},(_,i)=>({...row,componentUnitNumber:String(i).padStart(14,'0')}));
        rows.push({...row,patientFullName:'Другой пациент',componentUnitNumber:'99999'});
        w.getTransfusionDrafts=()=>({rows,active:0});
        w.__FillBARSTransfusionProtocol__={normalizeDateForInput:s=>s};
        w.eval(read('transfusion-register.js'));
        w.initTransfusionRegister({fullName:'Тест',birthDate:'2000-01-01',historyNumber:'77',
            medicalCardNumber:'123456',doctorName:'Врач А. Б.',doctorFullName:'Врач Алексей Борисович'});
        $('openRegister').click();
        assert.equal($('registerCard').value,'123456');
        assert.equal($('registerRows').children.length,15);
        assert.equal($('registerPages').children.length,2);
        const cells=$('registerPages').querySelector('tbody tr').cells;
        assert.deepEqual(Array.from(cells,c=>c.textContent),[row.componentName+'\n№ 00000000000000','0,303','1','01.03.2026','Врач Алексей Борисович','','','','']);
        const staff=$('registerRows').querySelector('[name=staff]');
        staff.value='Тест медработника';
        staff.dispatchEvent(new w.Event('input'));
        $('backToProtocol').click();
        rows[1].componentUnitNumber=rows[0].componentUnitNumber;
        $('openRegister').click();
        assert.equal($('printRegister').disabled,true);
        $('registerRows').querySelectorAll('[name=include]')[1].click();
        assert.equal($('printRegister').disabled,false);
        assert.equal($('registerPages').children.length,1);
        assert.ok($('registerPages').textContent.includes(staff.value));
    } finally {dom.window.close();}
});
