'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('one blood request prints six components with independent quantities, indications and corresponding ABO/Rh', async t => {
    const { window } = new JSDOM(read('blood-request.html'), { url: 'https://extension.invalid/blood-request.html', runScripts: 'outside-only' });
    t.after(() => window.close());
    window.eval(read('blood-request.js'));
    await new Promise(resolve => window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    const $ = id => window.document.getElementById(id);
    const choose = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new window.Event('change', { bubbles: true }));
    };

    const names = ['Эритроцитарная масса', 'Свежезамороженная плазма', 'Концентрат тромбоцитов',
        'Криопреципитат', 'Эритроцитарная взвесь', 'Эритроцитсодержащий компонент'];
    const indications = ['Восполнение объема циркулирующих эритроцитов', 'Восполнение факторов свертывания крови'];
    const componentSuffix = index => index === 1 ? '' : String(index);
    assert.equal($('releaseRows').rows.length, 3);
    assert.equal($('removeComponent').hidden, true);
    window.__FillBARSBloodRequest__.render({ patient: { bloodGroupAbo: 'A(II)', bloodGroupRh: 'Rh(-)' } });
    for (const [offset, name] of names.entries()) {
        const index = offset + 1;
        const suffix = componentSuffix(index);
        if (index > 1) {
            $('addComponent').click();
            assert.equal(window.document.activeElement, $('componentName' + suffix));
        }
        choose('componentName' + suffix, name);
        choose('indication' + suffix, indications[offset % 2]);
        $('componentQuantity' + suffix).value = String(index);
        assert.equal($('releasedComponent' + index).value, name);
        assert.equal($('releasedBloodGroup' + index).value, 'A(II) Rh(-)');
        assert.equal($('releasedVolume' + index).value, '');
    }
    assert.equal($('releaseRows').rows.length, names.length);
    $('releasedBloodGroup2').value = 'O(I) Rh(-)';
    choose('recipientAbo', 'B(III)');
    choose('recipientRh', 'Rh(+)');
    assert.equal($('releasedBloodGroup2').value, 'O(I) Rh(-)');
    for (const index of [1, 3, 4, 5, 6]) assert.equal($('releasedBloodGroup' + index).value, 'B(III) Rh(+)');

    $('releasedCollectionDate6').value = '2026-12-13';
    window.dispatchEvent(new window.Event('beforeprint'));
    for (const [offset, name] of names.entries()) {
        const index = offset + 1;
        const suffix = componentSuffix(index);
        assert.equal($('componentPrintValue' + suffix).textContent, name);
        assert.equal($('indicationPrintValue' + suffix).textContent, indications[offset % 2]);
        assert.equal($('componentQuantity' + suffix).value, String(index));
        assert.equal($('releasedComponentPrint' + index).textContent, name);
    }
    assert.equal($('releasedCollectionDate6').value, '13.12.2026');
    window.dispatchEvent(new window.Event('afterprint'));
    assert.equal($('releasedCollectionDate6').value, '2026-12-13');

    $('removeComponent').click();
    assert.equal($('componentName6'), null);
    assert.equal($('releasedCollectionDate6').value, '2026-12-13');
    assert.equal($('releasedComponent6').value, names[5]);
    $('addComponent').click();
    choose('componentName7', names[5]);
    assert.equal($('releasedComponent7').value, names[5]);
    assert.equal($('releasedBloodGroup7').value, 'B(III) Rh(+)');
    $('removeComponent').click();
    assert.equal($('releasedComponent7'), null);
    assert.equal($('releasedComponent5').value, names[4]);

    window.__FillBARSBloodRequest__.clearEnteredData(null);
    assert.equal($('releaseRows').rows.length, 3);
    assert.equal($('additionalComponents').children.length, 0);
    assert.equal($('removeComponent').hidden, true);
    assert.equal($('releasedBloodGroup2').value, '');
    $('addComponent').click();
    choose('componentName2', names[1]);
    choose('recipientAbo', 'AB(IV)');
    choose('recipientRh', 'Rh(+)');
    assert.equal($('releasedBloodGroup2').value, 'AB(IV) Rh(+)');
    $('removeComponent').click();
    assert.equal($('releasedComponent2').value, '');
    assert.equal($('releasedBloodGroup2').value, '');
});
