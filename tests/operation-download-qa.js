const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
    const browser = await chromium.launch({
        executablePath: process.env.BROWSER_EXE || 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
        headless: true
    });
    try {
        const page = await browser.newPage({ acceptDownloads: true });
        const url = pathToFileURL(path.resolve(__dirname, '../medical-forms.html')).href + '?template=operationProtocol';
        page.setDefaultTimeout(6000);
        await page.goto(url);
        await page.selectOption('#operationDraft', '0');
        await page.fill('#bloodLoss', '20');
        const start = page.locator('#operationStart');
        await start.fill('2902251130');
        assert.equal(await start.evaluate(el => el.validity.valid), false);
        await page.click('#download');
        assert.equal(await start.evaluate(el => el === document.activeElement), true);
        await start.clear();
        await start.pressSequentially('2512260835');
        assert.equal(await start.inputValue(), '25.12.26 08.35');
        await page.fill('label[for=operationStart] input[type=date]', '2026-12-24');
        assert.equal(await start.inputValue(), '24.12.26 08.35');
        await page.fill('label[for=operationEnd] input[type=date]', '2026-12-24');
        assert.equal(await page.inputValue('#operationEnd'), '24.12.26 ');
        await page.fill('label[for=operationEnd] input[type=time]', '11:42');
        assert.equal(await page.inputValue('#operationEnd'), '24.12.26 11.42');
        const duration = page.locator('#operationDuration');
        const end = page.locator('#operationEnd');
        assert.equal(await duration.inputValue(), '3 ч 7 мин');
        await start.fill('2412262350');
        assert.equal(await duration.inputValue(), '');
        assert.equal(await end.evaluate(el => el.validity.valid), false);
        await end.fill('2512260015');
        assert.equal(await duration.inputValue(), '25 мин');
        assert.equal(await end.evaluate(el => el.validity.valid), true);
        await end.clear();
        assert.equal(await duration.inputValue(), '');
        await start.fill('2412260835');
        await end.fill('2412261142');
        await page.frameLocator('iframe').getByText('3 ч 7 мин').first().waitFor();
        await page.frameLocator('iframe').getByText('24.12.26 11.42').first().waitFor();
        async function checkEditor(name) {
            assert.equal(page.url(), url);
            assert.equal(await page.inputValue('#operationName'), name);
            assert.equal(await page.inputValue('#bloodLoss'), '20');
            assert.equal(await page.inputValue('#operationDraft'), '0');
        }
        for (const name of ['Тест операции 111', 'Тест операции 222']) {
            await page.fill('#operationName', name);
            const event = page.waitForEvent('download');
            await page.click('#download');
            const dl = await event;
            assert.equal(await dl.failure(), null);
            assert.match(dl.suggestedFilename(), /operationProtocol-.*\.docx$/);
            const bytes = fs.readFileSync(await dl.path());
            for (const value of [name, '24.12.26 08.35', '24.12.26 11.42', '3 ч 7 мин']) assert(bytes.includes(Buffer.from(value)));
            assert.equal(page.context().pages().length, 1);
            await checkEditor(name);
        }
        // Имитируем открытие документа как обычной ссылки вместо загрузки.
        await page.evaluate(() => {
            const click = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function () {
                this.removeAttribute('download');
                this.href = 'about:blank';
                click.call(this);
            };
        });
        const viewer = page.context().waitForEvent('page', { timeout: 6000 });
        await page.click('#download');
        await (await viewer).close();
        await checkEditor('Тест операции 222');
        console.log('OK: two DOCX downloads and viewer fallback');
        for (const width of [390, 800, 1024, 1366, 1536]) {
            await page.setViewportSize({ width, height: 700 });
            await page.click(width < 900 ? 'button[value=paper]' : 'button[value=split]');
            for (const mode of ['width', 'all']) {
                await page.click('button[value=' + mode + ']');
                await page.waitForFunction(() => {
                    const frame = document.querySelector('iframe');
                    const panel = document.querySelector('section');
                    const rect = frame.getBoundingClientRect();
                    const bounds = panel.getBoundingClientRect();
                    const doc = frame.contentDocument.documentElement;
                    return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right &&
                        doc.scrollWidth <= doc.clientWidth && doc.scrollHeight <= doc.clientHeight &&
                        document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight &&
                        (document.body.dataset.fit !== 'all' || panel.scrollHeight <= panel.clientHeight);
                });
            }
            await checkEditor('Тест операции 222');
        }
        console.log('OK: responsive operation preview');
    } finally {
        await browser.close();
    }
})();
