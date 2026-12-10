(() => {
    'use strict';
    const form = 'https://docs.google.com/forms/d/e/1FAIpQLSfzNi2cQixB0YKH9rtmhkML680caVtsqRq33oTo23UTB8ShVQ/viewform';
    const floorByPost = { 1: '5 этаж', 2: '4 этаж', 3: '3 этаж' };
    const fields = {
        floor: 599446628, date: 1172739080, signature: 196599506, closing: 2062772892,
        transferIn: 577474561, transferOut: 1045204079, death: 1286960867, plannedOperations: 729950831
    };
    const profiles = {
        // Google Forms question IDs for [closing, admit, discharge].
        entAdult: [153673967, 323897804, 1416483727],
        entChild: [1606567545, 524545702, 2079208032],
        surgeryAdult: [596344940, 2067993382, 1293226367],
        surgeryChild: [1721532750, 615668239, 1938722187],
        urology: [676252912, 641561759, 1169346488],
        traumaAdult: [661890127, 1340846906, 1207092662],
        traumaChild: [1998704432, 1373535927, 1611891769],
        dayCare: [2069753495, 1225608451, 311661181]
    };
    const profileColumns = ['closing', 'admit', 'discharge'];
    const core = typeof module === 'undefined' ? globalThis.FillBARSPatientMovement : require('./patient-movement-core');

    function link(bundle, enteredOperations) {
        if (!bundle?.day?.confirmed || !bundle.day.data.signature) throw new Error('Сначала подтвердите отчёт поста.');
        if (!core.validPost(bundle.post)) throw new Error('Откройте отчёт поста заново.');
        const { result } = core.report(bundle);
        if (result.errors.length) throw new Error('Сверьте расхождения в отчёте перед открытием формы.');
        const plannedOperations = bundle.day.data.plannedOperations ?? enteredOperations;
        if (!core.validOperationCount(plannedOperations)) throw new Error('Введите целое число пациентов, готовящихся к операции, или 0.');
        const url = new URL(form);
        url.searchParams.set('usp', 'pp_url');
        const set = (id, value) => url.searchParams.set('entry.' + id, String(value));
        set(fields.floor, floorByPost[bundle.post]);
        set(fields.date, bundle.date);
        set(fields.signature, bundle.day.data.signature);
        set(fields.plannedOperations, plannedOperations);
        for (const column of ['closing', 'transferIn', 'transferOut', 'death']) {
            set(fields[column], result.entries[column].length);
        }
        for (const [profile, ids] of Object.entries(profiles)) {
            const rows = core.summary(result, profile);
            profileColumns.forEach((column, index) => set(ids[index], rows[column].length));
        }
        return url.href;
    }

    const api = { link };
    if (typeof module !== 'undefined') module.exports = api;
    else globalThis.FillBARSPatientMovementForm = api;
})();
