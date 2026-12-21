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
        await source.locator('table tr').first().getByText('Подписать').click();
        await source.waitForFunction(() => current.form?.name === 'EHR/sign');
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
        const other = await browser.newPage();
        await other.goto(url);
        await other.locator('table button').first().waitFor();
        assert.equal(await other.getByText('Подписать сразу').count(),0);
        await other.close();
        await source.bringToFront();
        await row.locator('button').evaluate(b => b.click());
        assert.equal(await source.evaluate(() => current === diary),true);
        for (const mode of ['certificate','multiple','warning','referral']) {
            await source.evaluate(mode => {
                cert = (mode === 'certificate' ? 'B' : 'A').repeat(40);
                multiple = mode === 'multiple';
                generate.addEventListener('click', () => {
                    if (mode === 'warning') current.CDA_ERRORS = 'warning';
                    if (mode === 'referral') editor.insertAdjacentHTML('beforeend', '<div id="types"><span role="tab">Протокол инструментального исследования (Редакция 3)</span><span role="tab">Направление на консультацию и во вспомогательные кабинеты</span></div>');
                }, {once:true});
            },mode);
            await row.getByText('Подписать сразу').click();
            await source.waitForFunction(() => current.form?.name === 'EHR/sign');
            if (mode === 'warning') await source.getByText('В БАРС есть ошибки или предупреждения.', {exact:false}).waitFor();
            if (mode === 'referral') await source.getByText('В форме есть протокол и направление.', {exact:false}).waitFor();
            assert.equal(await source.evaluate(() => signCount),0);
            await back();
            await source.evaluate(() => find('#types')?.remove());
        }
        await source.evaluate(() => {
            multiple = false;
            cert = '';
            generate.addEventListener('click', () => {
                current.EHR = current.EHR_DOC_TYPE = null;
                current.EHR_IDS = 'VISITS:12:90003:test-type';
                editor.insertAdjacentHTML('beforeend', '<span role="tab">Документ 90003</span>');
            }, {once:true});
        });
        await row.getByText('Подписать сразу').click();
        await source.waitForFunction(() => signCount === 1);
        await source.evaluate(() => { editor.hidden = true; current = diary; });
        await row.getByText('Подписать',{exact:true}).waitFor();
        await source.getByText('Отключить быструю подпись').click();
        await waitCount(0);
        assert.equal(await source.evaluate(() => signCount),1);
        await source.evaluate(() => { cert = 'A'.repeat(40); });
        await source.locator('table tr').first().getByText('Подписать').click();
        await source.getByText('Запомнить для подписи из списка').click();
        await waitCount(1);
        await source.close();
        await waitCount(0);
        console.log('PASS: trusted row click, one mock signature, no duplicates or certificate substitution');
    } finally {
        await browser?.close();
        server.close();
        if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('fillbars-semd-tabs-'))
            fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
