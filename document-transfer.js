(() => {
    'use strict';
    const prefixes = ['barsPrintPayload:', 'barsBloodRequestPayload:', 'barsTransfusionPayload:', 'fillbars-medical-'];
    const own = key => prefixes.some(prefix => key.startsWith(prefix));
    const valid = item => Number.isFinite(item?.created) && Date.now() >= item.created && Date.now() - item.created < 600000;
    const session = () => chrome.storage.session;

    async function cleanup() {
        // Old releases used persistent localStorage for one-time transfers.
        for (const key of Object.keys(localStorage)) if (own(key)) localStorage.removeItem(key);
        const storage = session();
        const keys = storage.getKeys ? (await storage.getKeys()).filter(own) : null;
        const entries = await storage.get(keys);
        const expired = Object.keys(entries).filter(key => own(key) && !valid(entries[key]));
        if (expired.length) await storage.remove(expired);
    }

    async function open(prefix, route, payload) {
        const key = prefix + crypto.randomUUID();
        await session().set({ [key]: { created: Date.now(), payload } });
        try {
            await chrome.tabs.create({ url: chrome.runtime.getURL(route + encodeURIComponent(key)) });
        } catch (error) {
            await session().remove(key);
            throw error;
        }
    }

    async function take(key, prefix) {
        if (!prefixes.includes(prefix) || !key.startsWith(prefix)) return null;
        try {
            const item = (await session().get(key))[key];
            await session().remove(key);
            return valid(item) ? item.payload : null;
        } catch { return null; }
    }
    function localDate(date = new Date()) {
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }

    globalThis.FillBARSDocuments = { open, take, cleanup, localDate };
})();
