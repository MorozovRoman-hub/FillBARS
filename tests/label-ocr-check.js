// Run with node tests/label-ocr-check.js. Only synthetic identifiers are used.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const context = { URL, location: {href:'http://localhost/transfusion.html'} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../label-ocr.js'),'utf8'), context);
const parse = overrides => context.FillBarsLabelOCR.parseLabel({
    text:'000001 000002\nСвежезамороженная плазма\n250 мл\nИз 450 мл цельной крови\n63 мл',
    id:'00000100000203', suffix:'03', donor:'Код донора 000001234', group:'АВ(IV) Rh- отрицательная',
    expiry:'Годна по 01.04.2029', production:'01.04.2026', donation:'01.04.2026',
    quarantineText:'', ...overrides
});
const result = parse({});
assert.equal(result.conflict,false);
assert.equal(result.values.donorAbo,'AB(IV)');
assert.equal(result.values.donorRh,'Rh(-)');
assert.equal(result.values.componentVolume,'250');
assert.equal(result.values.componentNotes,'Код донора 000001234');
assert.equal(result.values.collectionDate,'2026-04-01');
assert.equal(result.values.expirationDate,'2029-04-01');
assert.equal(parse({expiry:'31.02.2029'}).values.expirationDate,'');
assert.equal(parse({donation:'02.04.2026'}).values.collectionDate,'');
assert.equal(parse({group:''}).values.donorAbo,'');
assert.equal(parse({group:''}).values.donorRh,'');
assert.equal(parse({text:'250 мл\n310 мл'}).values.componentVolume,'');
assert.equal(parse({id:''}).values.componentUnitNumber,'00000100000203');
assert.equal(parse({id:'',suffix:''}).values.componentUnitNumber,'');
assert.equal(parse({suffix:'99'}).conflict,true);
assert.equal(parse({id:'99999999999903'}).values.componentUnitNumber,'');
const red = {
    product:'Эритроцитная взвесь с удаленным лейкотромбоцитным слоем',
    groups:['0(1)','О(I)'], phenotype:'С-с+0+Е+е+', kell:'К-(Отр.',
    codes:['000001234','000001234'], volume:'287 мл',
    dates:['01.04.2029','0104 2029','01 04 2029']
};
const unit = {red, text:'Эритроцитная взвесь\nC-c+D+E+e+\n287 мл', group:'Rh положительная'};
const fields = parse(unit).values;
assert.equal(fields.componentName,'Эритроцитарная взвесь');
assert.equal(fields.componentDetails,'с удалённым лейкотромбоцитным слоем');
assert.equal(fields.donorAbo,'O(I)');
assert.equal(fields.donorRh,'Rh(+)');
assert.equal(fields.donorAntigens,'C-c+D+E+e+, K− (отр.)');
assert.equal(fields.componentVolume,'287');
assert.equal(fields.expirationDate,'2029-04-01');
assert.ok(parse({...unit,expiry:'01.01.2029'}).dateWarning);
const ambiguous = parse({...unit,red:{...red,dates:['01.04.2029','01.01.2029'],
    codes:['000001234','000001235'],phenotype:'C+c+D+E+e+'}});
assert.equal(ambiguous.values.expirationDate,'');
assert.equal(ambiguous.values.componentNotes,'');
assert.equal(ambiguous.values.donorAntigens,'K− (отр.)');
console.log('PASS — label OCR parser');
