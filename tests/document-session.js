'use strict';
const fs = require('node:fs');
module.exports = (window, key, payload) => {
    const data = key ? { [key]: { created:Date.now(), payload } } : {};
    window.chrome = {
        storage: { session: {
            async get(keys) {
                if (keys === null) return { ...data };
                return Object.fromEntries([].concat(keys).filter(k => k in data).map(k => [k, data[k]]));
            },
            async set(items) { Object.assign(data, items); },
            async remove(keys) { for (const k of [].concat(keys)) delete data[k]; }
        } },
        runtime: { getURL: route => 'https://extension.invalid/' + route }
    };
    window.eval(fs.readFileSync(require.resolve('../document-transfer.js'), 'utf8'));
    return data;
};
