'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
assert.equal(manifest.version,require('../package.json').version);
const lock = require('../package-lock.json');
assert.equal(lock.version, manifest.version);
assert.equal(lock.packages[''].version, manifest.version);
for(const file of ['popup.js','bars-adapter.js','fill-runner.js','patient-details-adapter.js']){
    const script=fs.readFileSync(path.join(root,file),'utf8');
    const match=script.match(/const\s+(?:EXTENSION_VERSION|VERSION)\s*=\s*['"]([^'"]+)['"]/);
    assert.equal(match?.[1],manifest.version,`${file}: runtime version must match manifest`);
}
assert(fs.existsSync(path.join(root,'images/consent-operation-page-1.png')));
assert(fs.existsSync(path.join(root,'images/consent-operation-page-2.png')));
assert.equal(manifest.manifest_version,3);
assert.equal(manifest.minimum_chrome_version,'109');
assert.deepEqual(manifest.permissions,['activeTab','scripting','storage','nativeMessaging']);
assert(!manifest.host_permissions && !manifest.externally_connectable);
assert.deepEqual(manifest.optional_host_permissions,['https://*/*','http://*/*']);
for(const asset of [...Object.values(manifest.icons || {}), ...Object.values(manifest.action.default_icon)]){
    assert(!asset.startsWith('./') && !asset.includes('\\'), 'Icon path must match ZIP entry exactly: '+asset);
    assert(fs.existsSync(path.join(root,asset)), 'Missing manifest icon: '+asset);
}
for(const file of ['popup.js','popup-diagnostics.js','document-transfer.js','diary-core.js','diary-background.js','diary-bars-adapter.js','diary-hidden-adapter.js','diary-launch.js','diary-window.js','diaries.js','background.js','browser-compat.js','cec-reminders.js','patient-metrics.js','patient-metrics-bridge.js']){
    new vm.Script(fs.readFileSync(path.join(root,file),'utf8'),{filename:file});
}
for(const html of ['popup.html','diaries.html','temperature.html','patient-movement.html','clinical-tools.html']){
    const content=fs.readFileSync(path.join(root,html),'utf8');
    for(const [,src] of content.matchAll(/(?:src|href)="([^"]+)"/g)){
        if(src.startsWith('http')||src.startsWith('#'))continue;
        assert(fs.existsSync(path.join(root,src.split('#')[0])),html+': missing '+src);
    }
}
const popup=fs.readFileSync(path.join(root,'popup.html'),'utf8');
// Background images are referenced from CSS, not HTML src/href attributes.
for(const file of fs.readdirSync(root).filter(name=>/\.(html|css)$/.test(name))){
    const content=fs.readFileSync(path.join(root,file),'utf8');
    for(const [,value] of content.matchAll(/url\(\s*([^)]*?)\s*\)/g)){
        const asset=value.replace(/^["']|["']$/g,'').trim();
        if(/^(?:data:|https?:|#)/i.test(asset))continue;
        assert(fs.existsSync(path.join(root,asset.split(/[?#]/)[0])),file+': missing CSS asset '+asset);
    }
}
assert(popup.indexOf('id="openDiaries"')>popup.indexOf('id="refreshKidney"'));
const activePopup=popup.replace(/<!--[\s\S]*?-->/g,'');
assert.match(activePopup, /id="cecCheck"[^>]*>КЭК<\/button>\s*<button id="openClinicalTools"[^>]*>f<\/button>/);
assert(activePopup.indexOf('id="profileSelect"')<activePopup.indexOf('id="medicalTemplate"'));
assert(activePopup.indexOf('id="medicalTemplate"')<activePopup.indexOf('id="appointmentDate"'));
assert(!activePopup.includes('id="openPrintSheet"')&&!activePopup.includes('id="openBloodRequest"')&&!activePopup.includes('id="openTransfusionProtocol"'));
for(const option of ['printSheet','bloodRequest','transfusionProtocol'])assert(activePopup.includes(`value="${option}"`));
assert(!activePopup.includes('id="saveJournalEntry"'));
assert(!activePopup.includes('id="openJournal"'));
const model=require('../diary-core');
const adapter=require('../diary-bars-adapter');
assert.deepEqual(adapter.FIELD_NAMES,Object.keys(model.fields({...model.createRow(),diary:'Текст'})));
console.log('Manifest, scripts, assets, popup entry and field contract: OK');
