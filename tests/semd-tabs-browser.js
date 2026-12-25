// Local integration test. Pass the Playwright module location as the first argument.
const { chromium } = require(process.argv[2] || 'playwright');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const fixture = fs.readFileSync(path.join(__dirname, 'semd-fixture.html'), 'utf8').split('<script src=')[0];
const server = http.createServer((req, res) => {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
    res.end(fixture);
});
async function run() {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fillbars-semd-tabs-'));
    let browser;
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const url = 'http://127.0.0.1:' + server.address().port + '/';
        const ext = path.join(folder, 'extension');
        fs.mkdirSync(ext);
        for (const f of fs.readdirSync(root).filter(x => /\.(js|png|html|json|css)$/.test(x))) {
            fs.copyFileSync(path.join(root,f), path.join(ext,f));
        }
        const manifest = require('../manifest.json');
        manifest.host_permissions = ['http://127.0.0.1/*'];
        manifest.content_scripts = [{matches: manifest.host_permissions, js:['patient-metrics-bridge.js']}];
        fs.writeFileSync(path.join(ext,'manifest.json'), JSON.stringify(manifest));
        browser = await chromium.launchPersistentContext(path.join(folder, 'profile'), {
            executablePath: process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            headless: true, args:['--headless=new','--disable-extensions-except='+ext,'--load-extension='+ext]
        });
        const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker',{timeout:10000});
        await worker.evaluate(() => chrome.storage.local.set({'fillbars-semd:http://127.0.0.1/*':true}));
        const source = browser.pages()[0];
        source.setDefaultTimeout(10000);
        await source.goto(url);
        await source.getByText('Быстрая подпись', {exact:true}).waitFor();
        await source.getByText('СЭМД за день', {exact:false}).click();
        const boxes = source.locator('dialog input');
        assert.equal(await boxes.count(),2);
        await boxes.nth(0).check();
        await boxes.nth(1).check();
        await source.locator('[data-fb-semd-tabs]').click();
        await source.waitForFunction(() => document.querySelector('[data-fb-semd-status]')?.textContent.includes('2 из 2'), null, {timeout:30000});
        const tabs = browser.pages().filter(p => p !== source);
        assert.equal(tabs.length,2);
        assert.deepEqual((await Promise.all(tabs.map(p => p.evaluate(() => visits.slice())))).flat().sort(),[11,12]);
        for (const tab of browser.pages()) {
            assert.equal(tab.url(),url);
            assert.equal(await tab.evaluate(() => signed),false);
        }
        assert.equal(await source.evaluate(() => visits.length),0);
        console.log('PASS: two BARS tabs, distinct visits, source unchanged, no signatures');
        await source.bringToFront();
        await source.getByText('Закрыть',{exact:true}).click();
        const row = source.locator('table tr').nth(1);
        const back = async () => {
            await source.evaluate(() => { editor.hidden = true; current = diary; });
            await row.getByText('Подписать сразу').waitFor();
        };
        const installDirectArchive = () => source.evaluate(() => {
            window.rowCalls = [];
            for (const r of grid.rows) {
                Object.assign(r.clone.data, { SE_TYPE:'1', SERV_STATUS:'1' });
                r.querySelector('[name=HL]').onclick = () => rowCalls.push('editor');
            }
            window.openWindow = ({name, vars}, modal) => {
                rowCalls.push([name, vars.VISIT, modal]);
                editor.hidden = generate.hidden = false;
                current = {...diary, ...vars, form:{name, containerForm:editor}, EHR_UNIT:'VISITS',
                    EHR_UNIT_ID:vars.VISIT, getDataSet: () => ({data:[]})};
                return current;
            };
        });
        await installDirectArchive();
        await source.locator('table tr').first().getByText('Подписать').click();
        await source.waitForFunction(() => current.form?.name === 'EHR/sign');
        assert.deepEqual(await source.evaluate(() => rowCalls), [['Visit/ehr/tab','11',true]]);
        assert.equal(await source.evaluate(() => signCount),0);
        await source.evaluate(() => {
            current.form.name = 'EHR/sign_local';
            editor.style.cssText = 'height:1px;overflow:hidden';
            editor.insertAdjacentHTML('beforeend','<div>Подписываемые документы</div><label>Выберите сертификат:</label>');
            current.getControlByName = () => null;
            current.CERTS = '';
            document.querySelector('[data-fb-semd-preference]')?.remove();
        });
        const remember = source.getByText('Запомнить для подписи из списка');
        await remember.waitFor();
        assert.equal(await remember.evaluate(b => b.parentElement === document.body && getComputedStyle(b).position === 'fixed'),true);
        await remember.hover();
        assert.match(await remember.getAttribute('title'), /не подтверждён/);
        await source.evaluate(() => {
            current.getControlByName = diary.getControlByName;
            const combo = find('[name=CERTS]');
            combo.options = [{value:'A'.repeat(40)}, {value:'B'.repeat(40)}];
            window.ComboBox_getItemByValue = () => null;
        });
        const setup = source.locator('[data-fb-semd-preference]');
        await setup.click();
        await source.getByText('БАРС не передал отпечаток сертификата.').waitFor();
        await source.evaluate(() => {
            const combo = find('[name=CERTS]');
            combo.options.pop();
            combo.options[0].validToDate = Date.now()-10000;
        });
        await setup.click();
        await source.getByText('Срок действия сертификата истёк.').waitFor();
        await source.evaluate(() => {
            delete find('[name=CERTS]').options[0].validToDate;
            window.cadesplugin = {CreateObjectAsync: async name => {
                if (name !== 'CAdESCOM.Store') throw Error();
                return {
                    Open: async (scope, store, access) => { if (scope !== 2 || store !== 'My' || access !== 0) throw Error(); },
                    Certificates: { Find: async (mode, key) => {
                        if (mode !== 0 || key !== 'A'.repeat(40)) throw Error();
                        return {Count:1, Item:async () => ({Thumbprint:key, ValidFromDate:Date.now()-1000, ValidToDate:Date.now()+60000})};
                    }},
                    Close: async () => { window.closedStore = true; }
                };
            }};
        });
        await source.mouse.move(1,1);
        await setup.hover();
        assert.match(await setup.getAttribute('title'), /Сертификат распознан/);
        await source.evaluate(() => {
            current.EHR = current.EHR_DOC_TYPE = null;
            editor.insertAdjacentHTML('beforeend', '<span role="tab">Документ 90001</span>');
            current.EHR_IDS = 'VISITS:11:90001:test-type;VISITS:11:90002:test-type';
        });
        await setup.click();
        await source.getByText('Сертификат запомнен. В списке несколько записей.', {exact:false}).waitFor();
        await source.evaluate(() => {
            current.CDA_ERRORS = 'warning';
            editor.insertAdjacentHTML('beforeend', '<div id="types"><span role="tab">Протокол инструментального исследования (Редакция 3)</span><span role="tab">Направление на консультацию и во вспомогательные кабинеты</span></div>');
        });
        await setup.click();
        await source.getByText('Сертификат запомнен. В БАРС есть ошибки или предупреждения.', {exact:false}).waitFor();
        assert.equal(await source.evaluate(async () => (await FillBARSSemd.preference()).type), '');
        await source.evaluate(() => { current.CDA_ERRORS = ''; });
        await setup.click();
        await source.getByText('В форме есть протокол и направление.', {exact:false}).waitFor();
        await source.evaluate(() => find('#types').remove());
        await source.evaluate(() => { current.EHR_IDS = 'VISITS:12:90001:test-type'; });
        await setup.click();
        await source.getByText('СЭМД относится к другому визиту.').waitFor();
        await source.evaluate(() => { current.EHR_IDS = 'VISITS:11:90002:test-type'; });
        await setup.click();
        await source.getByText('Номер на вкладке отличается от номера СЭМД.').waitFor();
        await source.evaluate(() => { current.EHR_IDS = 'VISITS:11:90001:test-type:YWJj'; });
        await setup.click();
        await source.getByText('Отключить подпись из списка').waitFor();
        assert.equal(await source.evaluate(() => window.closedStore && !warnings.length),true);
        assert.equal(await source.evaluate(() => signCount),0);
        const savedCount = async () => worker.evaluate(async () =>
            Object.keys(await chrome.storage.session.get(null)).filter(k => k.startsWith('fillbars-semd-cert-')).length);
        const waitCount = async count => {
            for(let i=0; i<40 && await savedCount() !== count; i++) await new Promise(resolve => setTimeout(resolve, 50));
            assert.equal(await savedCount(), count);
        };
        await waitCount(1);
        await source.reload();
        await row.getByText('Подписать сразу').waitFor();
        await installDirectArchive();
        const other = await browser.newPage();
        await other.goto(url);
        await other.locator('table button').first().waitFor();
        assert.equal(await other.getByText('Подписать сразу').count(),0);
        await other.close();
        await source.bringToFront();
        await row.locator('button').evaluate(b => b.click());
        assert.equal(await source.evaluate(() => current === diary),true);
        for (const mode of ['certificate','multiple','warning','referral','unchanged']) {
            await source.evaluate(mode => {
                cert = (['certificate','unchanged'].includes(mode) ? 'B' : 'A').repeat(40);
                if (mode === 'unchanged') {
                    find('[name=CERTS]').options = ['A','B'].map(v => ({value:v.repeat(40)}));
                    diary.setValue = () => {};
                }
                multiple = mode === 'multiple';
                generate.addEventListener('click', () => {
                    if (mode === 'warning') current.CDA_ERRORS = 'warning';
                    if (mode === 'referral') editor.insertAdjacentHTML('beforeend', '<div id="types"><span role="tab">Протокол инструментального исследования (Редакция 3)</span><span role="tab">Направление на консультацию и во вспомогательные кабинеты</span></div>');
                }, {once:true});
            },mode);
            await row.getByText('Подписать сразу').click();
            await source.waitForFunction(() => current.form?.name === 'EHR/sign');
            if (mode === 'warning') await source.getByText('В БАРС есть ошибки или предупреждения.', {exact:false}).waitFor();
            if (mode === 'unchanged') await source.getByText('БАРС не подтвердил смену сертификата.', {exact:false}).waitFor();
            if (mode === 'referral') await source.getByText('В форме есть протокол и направление.', {exact:false}).waitFor();
            assert.equal(await source.evaluate(() => signCount),0);
            await back();
            await source.evaluate(() => find('#types')?.remove());
        }
        await source.evaluate(() => {
            multiple = false;
            cert = 'B'.repeat(40);
            find('[name=CERTS]').options = ['A','B'].map(v => ({value:v.repeat(40), label:'Тест', validToDate:Date.now()+60000}));
            window.switches = [];
            diary.setValue = function(name, value) { switches.push([name,value]); this[name] = value; };
            generate.addEventListener('click', () => {
                current.EHR = current.EHR_DOC_TYPE = null;
                current.EHR_IDS = 'VISITS:12:90003:test-type';
                editor.insertAdjacentHTML('beforeend', '<span role="tab">Документ 90003</span>');
            }, {once:true});
        });
        await row.getByText('Подписать сразу').click();
        await source.waitForFunction(() => signCount === 1);
        assert.deepEqual(await source.evaluate(() => switches), [['CERTS','A'.repeat(40)]]);
        assert.equal(await source.evaluate(() => current.CERTS),'A'.repeat(40));
        assert.deepEqual(await source.evaluate(() => rowCalls), Array(6).fill(['Visit/ehr/tab','12',true]));
        await source.evaluate(() => { editor.hidden = true; current = diary; });
        await row.getByText('Подписать',{exact:true}).waitFor();
        await source.getByText('Отключить быструю подпись').click();
        await waitCount(0);
        assert.equal(await source.evaluate(() => signCount),1);
        await source.evaluate(() => {
            cert = 'A'.repeat(40);
            generate.addEventListener('click', () => {
                current.getControlByName = () => null;
                editor.insertAdjacentHTML('beforeend','<div id="nested">Подписываемые документы<label>Выберите сертификат:</label></div>');
                const combo = find('[name=CERTS]');
                const rows = combo.options;
                combo.options = [];
                window.ComboBox_getDropList = node => node === combo ? rows : [];
                window.ComboBox_getTable = list => ({rows:list});
            }, {once:true});
        });
        await source.locator('table tr').first().getByText('Подписать').click();
        await source.getByText('Запомнить для подписи из списка').waitFor({timeout:2500});
        assert.equal(await source.evaluate(() => warnings.length),0);
        const testTab = await worker.evaluate(async () => (await chrome.tabs.query({active:true}))[0].id);
        const settings = await browser.newPage();
        await settings.goto(new URL('popup.html',worker.url()).href);
        await source.evaluate(() => {
            current.EHR = current.EHR_DOC_TYPE = null;
            current.EHR_IDS = '';
        });
        await settings.evaluate(id => initSemdCertificate(id), testTab);
        await settings.locator('#settingsToggle').click({timeout:5000});
        assert.equal(await settings.locator('#semdCertSave').innerText(),'Запомнить только сертификат');
        await settings.locator('#semdCertList').selectOption('B'.repeat(40));
        await settings.locator('#semdCertSave').click();
        await waitCount(1);
        assert.deepEqual(await source.evaluate(() => FillBARSSemd.preference()),{cert:'B'.repeat(40),type:''});
        assert.equal(await source.evaluate(() => signCount),1);
        await source.evaluate(() => {
            current.getControlByName = diary.getControlByName;
            find('#nested').remove();
            current.vars = { EHR_IDS:'VISITS:11:90003:test-type' };
        });
        await settings.evaluate(id => initSemdCertificate(id), testTab);
        assert.equal(await settings.locator('#semdCertList').inputValue(),'B'.repeat(40));
        assert.equal(await settings.locator('#semdCertSave').innerText(),'Включить до закрытия вкладки');
        await settings.locator('#semdCertSave').click();
        await settings.locator('#semdCertSave').waitFor({state:'hidden',timeout:3000});
        assert.equal(await source.evaluate(async () => (await FillBARSSemd.preference()).type),'test-type');
        assert.equal(await source.evaluate(async () => (await FillBARSSemd.preference()).cert),'B'.repeat(40));
        assert.equal(await source.evaluate(() => signCount),1);
        await settings.close();
        await source.bringToFront();
        await source.evaluate(() => {
            current = diary;
            editor.hidden = true;
            window.directCalls = [];
            window.editCalls = 0;
            diary.refreshDataSet = name => window.refreshed.push(name);
            for (const r of grid.rows) {
                Object.assign(r.clone.data, { SE_TYPE:'1', SERV_STATUS:'1' });
                r.querySelector('[name=HL]').onclick = () => window.editCalls++;
            }
            window.openWindow = ({name, vars}, modal) => {
                if (!modal || name !== 'Visit/ehr/tab' || vars.VISIT !== '12' || vars.PATIENT_ID !== '22') throw Error();
                editor.hidden = false;
                generate.hidden = false;
                generate.disabled = window.scenario === 'disabled';
                const dataset = {data:window.scenario === 'signed' ? [{IS_SIGNED:1}] : []};
                if (scenario === 'error') dataset.data.sys_error = true;
                let onClose;
                const docs = {...diary, ...vars, form:{name, containerForm:editor}, EHR_UNIT:'VISITS',
                    addListener: (event, fn) => { if (event === 'onafterclose') onClose = fn; },
                    getDataSet: () => dataset,
                    EHR_UNIT_ID:window.scenario === 'wrong' ? '11' : vars.VISIT
                };
                generate.onclick = () => {
                    directCalls.push(docs.VISIT);
                    if (scenario === 'close' || scenario === 'return') {
                        editor.hidden = true;
                        current = diary;
                        window.SYS_pages_window = [];
                        if (scenario === 'close') onClose();
                        return;
                    }
                    if (scenario === 'archive') {
                        dataset.data = [{IS_SIGNED:1}];
                        return;
                    }
                    current = {...docs,form:{name:'EHR/sign'}, getControlByName: diary.getControlByName,
                        EHR:'test', EHR_DOC_TYPE:'test-type', CERTS:cert,
                        PATIENT_ID:scenario === 'after' ? '99' : vars.PATIENT_ID};
                    window.SYS_pages_window = [current];
                };
                current = docs;
                if (scenario === 'background' || scenario === 'manual') {
                    window.SYS_countRequests = 2;
                    window.SYS_countShowState = -1;
                    window.SYS_pages_window = [docs];
                    current = diary;
                    docs.getControlByName = () => null;
                    dataset.data = null;
                    setTimeout(() => { dataset.data = []; }, scenario === 'manual' ? 2000 : 350);
                }
                return docs;
            };
        });
        for (const mode of ['wrong','disabled','signed','error','after','close','return','archive','ok','background','manual']) {
            console.log('Direct preview:', mode);
            await source.evaluate(mode => {
                window.scenario = mode;
                window.refreshed = [];
                window.SYS_pages_window = [];
                window.SYS_countRequests = window.SYS_countShowState = 0;
                current = diary;
                editor.hidden = true;
                warnings.length = directCalls.length = 0;
            },mode);
            await source.getByText('СЭМД за день', {exact:false}).click();
            const direct = source.getByText('Открыть напрямую', {exact:true});
            assert.equal(await direct.isDisabled(),true);
            await boxes.nth(1).check();
            await boxes.nth(0).check();
            assert.equal(await direct.isDisabled(),true);
            await boxes.nth(0).uncheck();
            await direct.click();
            if (mode === 'manual') {
                await source.locator('[name=EHRSignButton]').click();
                await source.waitForTimeout(400);
            }
            const finished = ['close','return','archive'].includes(mode);
            if (finished) {
                await source.waitForFunction(() => directCalls.length);
                await source.waitForTimeout(350);
                assert.deepEqual(await source.evaluate(() => refreshed), mode === 'close' ? ['DS_USUAL'] : []);
            } else await source.waitForFunction(() => warnings.length || current.form?.name === 'EHR/sign');
            assert.deepEqual(await source.evaluate(() => directCalls.slice()), finished || ['after','ok','background','manual'].includes(mode) ? ['12'] : []);
            assert.equal(await source.evaluate(() => editCalls),0);
            assert.equal(await source.evaluate(() => signCount),1);
            assert.equal(await source.evaluate(() => warnings.length),finished || ['ok','background','manual'].includes(mode) ? 0 : 1);
        }
        console.log('PASS: direct visit preview, no editor, signature or retry');
        await source.evaluate(() => {
            current = diary;
            editor.hidden = true;
            window.SYS_pages_window = [];
            window.SYS_countRequests = 0;
            window.SYS_countShowState = -1;
            editor.className = 'WinContent';
            editor.querySelector('[cmptype=TabButton]').hidden = true;
            editor.insertAdjacentHTML('beforeend','<span role="tab">Протокол инструментального исследования (Редакция 3)</span>');
            window.openWindow = ({name, vars}) => {
                editor.hidden = generate.hidden = false;
                const archive = {...diary,...vars,form:{name,containerForm:editor},EHR_UNIT:'VISITS',
                    EHR_UNIT_ID:vars.VISIT,getDataSet:()=>({data:[]})};
                generate.onclick = () => {
                    current = {...archive,form:{name:'EHR/sign',containerForm:editor},getControlByName:()=>null,CERTS:'A'.repeat(40)};
                    archive.EHR_IDS = 'VISITS:11:' + window.stateId + ':test-type';
                    if (window.stateId === '90003') {
                        const sign = find('#sign');
                        sign.hidden = true;
                        current.form.requestsCount = 1;
                        window.SYS_countRequests = 2;
                        const form = current.form;
                        if (window.archiveActive) {
                            const table = document.createElement('table');
                            editor.append(table);
                            const row = table.insertRow();
                            row.insertCell().append(find('[name=CERTS]'));
                            row.insertCell().append(sign);
                            sign.removeAttribute('name');
                            editor.form = form;
                            form.page = current;
                            window.SYS_pages_window = [archive];
                            current = archive;
                        }
                        setTimeout(() => { sign.hidden = false; }, 350);
                        setTimeout(() => { form.requestsCount = 0; }, 650);
                    }
                };
                return current = archive;
            };
        });
        await source.getByText('Отключить быструю подпись').click();
        await waitCount(0);
        await source.evaluate(() => {
            window.stateId = '90004';
            FillBARSSemd.restore({cert:'B'.repeat(40),type:''});
        });
        await source.getByText('Включить быструю подпись',{exact:true}).click();
        const first = source.locator('table tr').first();
        await first.getByText('Подписать сразу').click();
        await source.waitForTimeout(500);
        assert.match(await source.evaluate(()=>editor.innerText + warnings.join()),/Не удалось сверить номер СЭМД с архивом/);
        assert.equal(await source.evaluate(()=>signCount),1);
        await source.evaluate(() => { current = diary; editor.hidden = true; window.stateId = '90003'; });
        await first.getByText('Подписать сразу').click();
        await source.waitForFunction(()=>current.form?.name === 'EHR/sign');
        await source.keyboard.press('Escape');
        await source.waitForTimeout(900);
        assert.equal(await source.evaluate(()=>signCount),1);
        await source.evaluate(() => { current = diary; editor.hidden = true; window.archiveActive = true; });
        await first.getByText('Подписать сразу').click();
        await source.waitForTimeout(450);
        assert.equal(await source.evaluate(()=>signCount),1);
        await source.waitForFunction(()=>signCount === 2);
        assert.equal(await source.evaluate(()=>current.form.name),'Visit/ehr/tab');
        assert.equal(await source.evaluate(()=>editor.form.page.CERTS),'B'.repeat(40));
        console.log('PASS: saved certificate, nested form, state mismatch blocked, matching protocol signed once');
        await source.reload();
        await installDirectArchive();
        await first.getByText('Подписать сразу').waitFor();
        const installD3 = () => source.evaluate(() => {
            const tab = text => '<div class="div_ul"><ul class="ctrl_pageControlTabs"><li class="active" cmptype="TabSheet">'+text+'</li></ul></div>';
            generate.onclick = () => {
                const root = document.createElement('div');
                root.className = 'd3form formBackground signForm';
                root.innerHTML = '<div name="docsPage">' + tab('Протокол инструментального исследования (Редакция 3)') +
                    '<div class="ctrl_pageControlTabPage" isclone="1" keyfield="EDF_TYPE" repkeyvalue="321">' +
                    '<div name="cdaPage">' + tab('Документ 90005') +
                    '<div class="ctrl_pageControlTabPage"><table class="docTable cdaDocTable"><tr><td>Тест</td></tr></table></div></div></div></div>' +
                    '<section class="sign_footer"><div name="WARN"></div><div class="f-row">' +
                    '<div name="CERTS" cmptype="ComboBox">Сертификат</div>' +
                    '<div name="ButtonSign" cmptype="Button"><div class="btn_caption">Подписать</div></div></div></section>';
                if (window.d3case === 'extra') root.querySelector('[name=cdaPage] ul').insertAdjacentHTML('beforeend','<li cmptype="TabSheet">Документ 90006</li>');
                const combo = root.querySelector('[name=CERTS]');
                const cert = (window.d3case === 'wrong' ? 'A' : 'B').repeat(40);
                combo.setAttribute('keyvalue',cert);
                combo.options = [{value:cert,validToDate:Date.now()+60000}];
                root.querySelector('[name=ButtonSign]').onclick = () => signCount++;
                editor.append(root);
                current = {...current,form:{name:'EHR/sign',containerForm:root},
                    getControlByName:key=>root.querySelector('[name="'+key+'"]'),getValue:()=>null};
                window.SYS_countRequests = 2;
                window.SYS_countShowState = 1;
                window.SysRequetD3Count = 3;
                if (window.d3case === 'changed') {
                    setTimeout(() => { root.querySelector('[name=cdaPage] li').textContent = 'Документ 90006'; }, 220);
                }
                if (window.d3case === 'ok') root.setAttribute('aria-busy','true');
            };
        });
        await installD3();
        for (const mode of ['extra','wrong','changed','ok']) {
            await source.evaluate(mode => {
                window.d3case = mode;
                document.querySelector('.signForm')?.remove();
                editor.hidden = true;
                current = diary;
            },mode);
            await first.getByText('Подписать сразу').click();
            if (mode === 'ok') {
                await source.locator('.signForm[aria-busy=true]').waitFor();
                await source.waitForTimeout(700);
                assert.equal(await source.evaluate(()=>signCount),0);
                await source.evaluate(()=>document.querySelector('.signForm').removeAttribute('aria-busy'));
                await source.waitForFunction(()=>signCount === 1, null, {timeout:3000});
            } else {
                await source.getByText('Быстрая подпись не выполнена.',{exact:false}).waitFor({timeout:3000});
                assert.equal(await source.locator('.sign_footer [role=status]').count(),0);
                if (mode === 'changed') assert.match(await source.locator('.signForm [role=status]').innerText(),/Документ изменился/);
            }
            assert.equal(await source.evaluate(()=>signCount),mode === 'ok' ? 1 : 0);
        }
        console.log('PASS: D3 background counters, busy form, changed document, certificate and document count checked');
        for (const mode of ['success','export','onlySecond','cancel','changed','failed','wrongRecord','warning']) {
            console.log('Batch:',mode);
            await source.reload();
            await installDirectArchive();
            await installD3();
            await first.getByText('Подписать сразу').waitFor();
            await source.evaluate(mode => {
                window.steps = [];
                const open = window.openWindow, render = generate.onclick;
                window.openWindow = (...args) => {
                    const docs = open(...args);
                    const visit = docs.VISIT, records = [];
                    const state = String(90000 + Number(visit));
                    steps.push('open'+visit);
                    let after;
                    docs.addListener = (_,fn) => { after = fn; };
                    docs.getDataSet = () => ({data:records});
                    generate.onclick = () => {
                        window.d3case = mode === 'failed' ? 'wrong' : 'batch';
                        render();
                        const root = document.querySelector('.signForm');
                        root.querySelector('[name=cdaPage] li').textContent = 'Документ ' + state;
                        root.querySelector('[name=ButtonSign]').onclick = () => {
                            steps.push('sign'+visit);
                            setTimeout(() => {
                                current = docs;
                                root.remove();
                                if (mode === 'onlySecond') {
                                    current = diary;
                                    editor.hidden = true;
                                    after();
                                    return;
                                }
                                records.push({IS_SIGNED:1,VISIT_ID:visit,ID:mode === 'wrongRecord' ? '77' : state});
                                if (['export','wrongRecord','warning'].includes(mode)) setTimeout(() => {
                                    const notice = document.createElement('div');
                                    notice.className = 'WinContent';
                                    notice.style.cssText = 'position:fixed;top:200px;left:200px;background:white';
                                    notice.innerHTML = '<div>Сообщение системы</div><div>Выгрузка завершена.' +
                                        (mode === 'warning' ? ' Обнаружены ошибки.' : '') +
                                        '</div><div cmptype="Button"><span>Ок</span></div>';
                                    document.body.append(notice);
                                    current = {form:{name:'alert'}};
                                    notice.querySelector('[cmptype=Button]').onclick = () => {
                                        steps.push('ok'+visit);
                                        notice.remove();
                                        current = docs;
                                    };
                                }, 120);
                            },180);
                        };
                    };
                    window.closeWindow = (_, target) => {
                        if (target !== docs || current !== docs) throw Error('different window');
                        steps.push('close'+visit);
                        editor.hidden = true;
                        current = diary;
                        after();
                    };
                    diary.refreshDataSet = () => {
                        setTimeout(() => {
                            steps.push('confirmed'+visit);
                            const row = grid.rows[Number(visit)-11];
                            row.cells[2].innerHTML = '<span style="background:blue">Э</span>';
                            if(mode === 'changed') grid.rows[1].clone.data.PATIENT_ID = '999';
                        },250);
                    };
                    return docs;
                };
            },mode);
            await source.getByText('СЭМД за день',{exact:false}).click();
            const submit = source.locator('dialog').getByRole('button',{name:/^Подписать/});
            assert.equal(await submit.isDisabled(),true);
            await boxes.nth(1).check();
            if (mode !== 'onlySecond') await boxes.nth(0).check();
            await submit.click();
            const bar = source.locator('[data-fb-semd-batch]');
            if (mode === 'cancel') {
                await source.locator('.signForm').waitFor();
                await source.keyboard.press('Escape');
            }
            if (mode === 'wrongRecord' || mode === 'warning') {
                await source.waitForFunction(()=>steps.includes('sign11'));
                await source.waitForTimeout(1250);
                await bar.getByText('Остановить',{exact:false}).click();
            }
            await bar.getByText('Закрыть',{exact:true}).waitFor({timeout:9000});
            const one = ['open11','sign11','close11','confirmed11'];
            if (mode === 'export') one.splice(2,0,'ok11');
            const expected = ['success','export'].includes(mode) ? [...one,...one.map(s=>s.replace('11','12'))] :
                mode === 'onlySecond' ? ['open12','sign12','confirmed12'] :
                mode === 'changed' ? one : mode === 'wrongRecord' ? ['open11','sign11','ok11'] :
                mode === 'warning' ? one.slice(0,2) : ['open11'];
            assert.deepEqual(await source.evaluate(()=>steps),expected);
            assert.match(await bar.innerText(),['success','export'].includes(mode) ? /Подписано 2 из 2/ :
                mode === 'onlySecond' ? /Подписано 1 из 1/ : /остановлена/);
        }
        console.log('PASS: sequential selected signatures, confirmation, cancellation and mismatch');
        await source.close();
        await waitCount(0);
        console.log('PASS: popup choice, verified certificate switch, rejected mismatch');
    } finally {
        await browser?.close();
        server.close();
        if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('fillbars-semd-tabs-'))
            fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
