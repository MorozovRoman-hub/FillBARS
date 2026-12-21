const DIAGNOSTIC_MESSAGE_NAMESPACE = 'fillbars-diagnostics-v1';
const DIAGNOSTIC_RUNS_STORAGE_KEY = 'fillbarsDiagnosticRunsV1';
const MAX_DIAGNOSTIC_RUNS = 12;
const MAX_DIAGNOSTIC_EVENTS = 220;
const RUNNING_STALE_MS = 5 * 60 * 1000;

let diagnosticOperationQueue = Promise.resolve();

function sanitizeDiagnosticValue(value, key = '', seen = new WeakSet(), depth = 0) {
    const blockedKeys = /^(error|location|title|url|href|patient|persmedcard|medicalcardnumber|fullname|birthdate|fio|text|innertext|textcontent|label)$/i;
    if (blockedKeys.test(key)) {
        return undefined;
    }

    if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }

    if (typeof value === 'string') {
        return value
            .replace(/(?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>]+/gi, '[адрес удалён]')
            .slice(0, 1600);
    }

    if (typeof value !== 'object') {
        return String(value).slice(0, 500);
    }

    if (depth >= 7) {
        return '[глубина ограничена]';
    }
    if (seen.has(value)) {
        return '[циклическая ссылка]';
    }
    seen.add(value);

    if (Array.isArray(value)) {
        return value.slice(0, 100)
            .map((entry) => sanitizeDiagnosticValue(entry, key, seen, depth + 1))
            .filter((entry) => entry !== undefined);
    }

    return Object.fromEntries(
        Object.entries(value)
            .slice(0, 80)
            .map(([entryKey, entryValue]) => [
                entryKey,
                sanitizeDiagnosticValue(entryValue, entryKey, seen, depth + 1)
            ])
            .filter(([, entryValue]) => entryValue !== undefined)
    );
}

async function getDiagnosticRuns() {
    const stored = await chrome.storage.local.get(DIAGNOSTIC_RUNS_STORAGE_KEY);
    const runs = stored[DIAGNOSTIC_RUNS_STORAGE_KEY];
    return Array.isArray(runs)
        ? runs.filter((run) => run && typeof run === 'object')
            .sort((left, right) => String(right.startedAt || '').localeCompare(String(left.startedAt || '')))
            .slice(0, MAX_DIAGNOSTIC_RUNS)
        : [];
}

async function saveDiagnosticRuns(runs) {
    const limitedRuns = sanitizeDiagnosticValue(runs)
        .slice(0, MAX_DIAGNOSTIC_RUNS)
        .map((run) => ({
            ...run,
            events: Array.isArray(run.events) ? run.events.slice(-MAX_DIAGNOSTIC_EVENTS) : []
        }));

    try {
        await chrome.storage.local.set({ [DIAGNOSTIC_RUNS_STORAGE_KEY]: limitedRuns });
    } catch (error) {
        const compactRuns = limitedRuns.slice(0, 3).map((run) => ({
            ...run,
            events: (run.events || []).slice(-80)
        }));
        await chrome.storage.local.set({ [DIAGNOSTIC_RUNS_STORAGE_KEY]: compactRuns });
    }
}

function eventFingerprint(event) {
    if (event?.id) {
        return `id:${event.id}`;
    }
    try {
        return JSON.stringify([event?.time || '', event?.event || '', event?.details || null]);
    } catch (error) {
        return `${event?.time || ''}:${event?.event || ''}`;
    }
}

function mergeEvents(existingEvents = [], incomingEvents = []) {
    const byFingerprint = new Map();
    for (const rawEvent of [...existingEvents, ...incomingEvents]) {
        const event = sanitizeDiagnosticValue(rawEvent);
        if (event && typeof event === 'object') {
            byFingerprint.set(eventFingerprint(event), event);
        }
    }

    return Array.from(byFingerprint.values())
        .sort((left, right) => String(left.time || '').localeCompare(String(right.time || '')))
        .slice(-MAX_DIAGNOSTIC_EVENTS);
}

function mergeStatus(existingStatus, incomingStatus) {
    if (existingStatus === 'success' || incomingStatus === 'success') {
        return 'success';
    }
    if (existingStatus === 'partial' || incomingStatus === 'partial') {
        return 'partial';
    }
    if (incomingStatus && incomingStatus !== 'running') {
        return incomingStatus;
    }
    return existingStatus || incomingStatus || 'running';
}

function mergeRun(existingRun, incomingRun) {
    const existing = existingRun && typeof existingRun === 'object' ? existingRun : {};
    const incoming = sanitizeDiagnosticValue(incomingRun) || {};
    const status = mergeStatus(existing.status, incoming.status);

    return {
        ...existing,
        ...incoming,
        id: incoming.id || existing.id,
        status,
        completedAt: status === 'running'
            ? null
            : (incoming.completedAt || existing.completedAt || new Date().toISOString()),
        events: mergeEvents(existing.events, incoming.events),
        summary: {
            ...(existing.summary && typeof existing.summary === 'object' ? existing.summary : {}),
            ...(incoming.summary && typeof incoming.summary === 'object' ? incoming.summary : {})
        }
    };
}

function finalizeStaleRuns(runs, excludedRunId = '') {
    const now = Date.now();
    const completedAt = new Date(now).toISOString();
    return runs.map((run) => {
        const startedAtMs = Date.parse(run?.startedAt || '');
        if (run?.id === excludedRunId
            || run?.status !== 'running'
            || !Number.isFinite(startedAtMs)
            || now - startedAtMs < RUNNING_STALE_MS) {
            return run;
        }

        return {
            ...run,
            status: 'failed',
            completedAt,
            durationMs: Math.max(0, now - startedAtMs),
            summary: {
                ...(run.summary && typeof run.summary === 'object' ? run.summary : {}),
                reason: 'runner_timeout_or_popup_closed'
            },
            events: mergeEvents(run.events, [{
                time: completedAt,
                event: 'diagnostic:stale_run_recovered',
                details: { staleAfterMs: RUNNING_STALE_MS }
            }])
        };
    });
}

async function recoverStaleDiagnosticRuns(excludedRunId = '') {
    const runs = await getDiagnosticRuns();
    const recovered = finalizeStaleRuns(runs, excludedRunId);
    if (recovered.some((run, index) => run !== runs[index])) {
        await saveDiagnosticRuns(recovered);
    }
    return recovered;
}

async function upsertDiagnosticRun(incomingRun) {
    if (!incomingRun?.id) {
        return null;
    }

    const runs = await recoverStaleDiagnosticRuns(incomingRun.id);
    const existing = runs.find((run) => run.id === incomingRun.id) || null;
    const merged = mergeRun(existing, incomingRun);
    const nextRuns = [merged, ...runs.filter((run) => run.id !== merged.id)]
        .sort((left, right) => String(right.startedAt || '').localeCompare(String(left.startedAt || '')))
        .slice(0, MAX_DIAGNOSTIC_RUNS);
    await saveDiagnosticRuns(nextRuns);
    return merged;
}

async function appendDiagnosticEvent(message, sender) {
    const runs = await getDiagnosticRuns();
    const existing = runs.find((run) => run.id === message.runId) || {
        schemaVersion: 1,
        id: message.runId,
        extensionVersion: message.extensionVersion || '',
        startedAt: message.time || new Date().toISOString(),
        completedAt: null,
        durationMs: null,
        status: 'running',
        events: []
    };
    const details = {
        ...(message.details && typeof message.details === 'object' ? message.details : {}),
        tabId: sender?.tab?.id ?? undefined,
        frameId: sender?.frameId ?? undefined
    };
    const incoming = {
        ...existing,
        events: [...(existing.events || []), {
            id: message.id || undefined,
            time: message.time || new Date().toISOString(),
            event: String(message.event || 'page:diagnostic_event'),
            details
        }]
    };
    return upsertDiagnosticRun(incoming);
}

async function completePageRun(message, sender) {
    const completedAt = message.time || new Date().toISOString();
    const runs = await getDiagnosticRuns();
    const existing = runs.find((run) => run.id === message.runId) || {
        schemaVersion: 1,
        id: message.runId,
        extensionVersion: message.extensionVersion || '',
        startedAt: completedAt,
        events: []
    };
    const incomingStatus = ['success', 'partial', 'failed'].includes(message.status)
        ? message.status
        : 'failed';
    const incoming = {
        ...existing,
        status: incomingStatus,
        completedAt,
        durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(existing.startedAt || completedAt)),
        summary: {
            ...(message.summary && typeof message.summary === 'object' ? message.summary : {}),
            completedBy: 'page_bridge',
            tabId: sender?.tab?.id ?? undefined,
            frameId: sender?.frameId ?? undefined
        },
        events: [...(existing.events || []), {
            time: completedAt,
            event: 'page:run_finished',
            details: {
                status: incomingStatus,
                tabId: sender?.tab?.id ?? undefined,
                frameId: sender?.frameId ?? undefined
            }
        }]
    };
    return upsertDiagnosticRun(incoming);
}

function probeScheduleResumeState() {
    const scheduleForms = Array.from(document.querySelectorAll('.form-schedule'))
        .filter((form) => {
            if (!form.isConnected) {
                return false;
            }
            const rect = form.getBoundingClientRect();
            const style = window.getComputedStyle(form);
            return rect.width > 0
                && rect.height > 0
                && style.display !== 'none'
                && style.visibility !== 'hidden';
        });
    return {
        scheduleFormCount: scheduleForms.length,
        runnerActive: !!globalThis.__FillBARS_ACTIVE_RUN_V1__?.promise
    };
}

function invokeFillBARSScheduleResume(profileName, assignmentSettings, filledCount, diagnosticRunId, diagnosticBridgeToken) {
    const runner = globalThis.__FillBARS_RUNNER__;
    if (!runner || typeof runner.run !== 'function') {
        return {
            resumed: false,
            reason: 'runner_missing'
        };
    }

    const lockSlot = '__FillBARS_ACTIVE_RUN_V1__';
    if (globalThis[lockSlot]?.promise) {
        return {
            resumed: false,
            reason: 'runner_active'
        };
    }

    const resumeSettings = {
        ...(assignmentSettings && typeof assignmentSettings === 'object' ? assignmentSettings : {}),
        assignmentStage: 'schedule',
        resumeScheduleOnly: true,
        resumeFilledCount: Number(filledCount) || 0
    };
    const promise = Promise.resolve().then(() => runner.run(
        {},
        profileName || 'Продолжение расписания',
        resumeSettings,
        diagnosticRunId,
        diagnosticBridgeToken
    ));
    globalThis[lockSlot] = { runId: diagnosticRunId, promise, resumedSchedule: true };
    return promise.finally(() => {
        if (globalThis[lockSlot]?.promise === promise) {
            delete globalThis[lockSlot];
        }
    });
}

function executeScript(options) {
    return new Promise((resolve, reject) => {
        chrome.scripting.executeScript(options, (results) => {
            const error = chrome.runtime.lastError?.message;
            if (error) {
                reject(new Error(error));
                return;
            }
            resolve(results || []);
        });
    });
}

async function resumeScheduleRun(message, sender) {
    const tabId = sender?.tab?.id;
    const frameId = sender?.frameId;
    const continuation = message?.continuation;
    const assignmentSettings = continuation?.assignmentSettings;
    const targetCabinet = String(assignmentSettings?.targetCabinet || '').trim();
    const validRequest = Number.isInteger(tabId)
        && Number.isInteger(frameId)
        && typeof message?.runId === 'string'
        && message.runId.length > 0
        && typeof message?.token === 'string'
        && message.token.length >= 16
        && assignmentSettings?.assignmentStage === 'schedule'
        && targetCabinet.length > 0;
    if (!validRequest) {
        return { resumed: false, reason: 'invalid_schedule_resume_request' };
    }

    const target = { tabId, frameIds: [frameId] };
    const probeResults = await executeScript({
        target,
        world: 'MAIN',
        func: probeScheduleResumeState
    });
    const probe = probeResults[0]?.result || {};
    if (probe.scheduleFormCount < 1) {
        return { resumed: false, reason: 'schedule_form_not_found' };
    }
    if (probe.runnerActive) {
        return { resumed: false, reason: 'runner_active' };
    }

    await appendDiagnosticEvent({
        runId: message.runId,
        extensionVersion: message.extensionVersion || '',
        time: new Date().toISOString(),
        event: 'background:schedule_resume_started',
        details: {
            scheduleFormCount: probe.scheduleFormCount
        }
    }, sender);

    await executeScript({
        target,
        world: 'MAIN',
        files: ['bars-adapter.js', 'fill-runner.js']
    });
    const resumeResults = await executeScript({
        target,
        world: 'MAIN',
        func: invokeFillBARSScheduleResume,
        args: [
            String(continuation.profileName || ''),
            assignmentSettings,
            Number(continuation.filledCount) || 0,
            message.runId,
            message.token
        ]
    });
    const result = resumeResults[0]?.result || null;
    return {
        resumed: result?.resumed !== false,
        reason: result?.reason || 'schedule_resume_finished'
    };
}

async function handleDiagnosticMessage(message, sender) {
    switch (message.action) {
        case 'upsert':
            return { run: await upsertDiagnosticRun(message.run) };
        case 'append':
            return { run: await appendDiagnosticEvent(message, sender) };
        case 'page_complete':
            return { run: await completePageRun(message, sender) };
        case 'resume_schedule':
            return await resumeScheduleRun(message, sender);
        case 'get_runs':
            return { runs: await recoverStaleDiagnosticRuns() };
        case 'clear':
            await chrome.storage.local.remove(DIAGNOSTIC_RUNS_STORAGE_KEY);
            return { cleared: true };
        default:
            throw new Error('unknown_diagnostic_action');
    }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'fillbars-open-clinical-tools' || message?.type === 'fillbars-read-clinical-tools') {
        if (sender.id !== chrome.runtime.id) return false;
        const operation = message.type === 'fillbars-open-clinical-tools'
            ? openClinicalTools(sender, message.fromHistory === true) : readClinicalTools(sender);
        operation.then(result => sendResponse({ ok: true, ...result }), () => sendResponse({ ok: false }));
        return true;
    }
    if (message?.type === 'fillbars-append-clinical-note') {
        if (sender.id !== chrome.runtime.id) return false;
        appendClinicalNote(sender, message).then(sendResponse, () => sendResponse({ ok: false }));
        return true;
    }
    if (message?.type === 'fillbars-semd-preference') {
        if (sender.id !== chrome.runtime.id || !sender.tab?.id || !sender.documentId || !/^https?:\/\//.test(sender.url || '')) return false;
        saveSemdPreference(sender).then(() => sendResponse(true), () => sendResponse(false));
        return true;
    }
    if (message?.type === 'fillbars-semd-tabs') {
        if (sender.id !== chrome.runtime.id || !sender.tab?.id || !/^https?:\/\//.test(sender.url || '')) return false;
        openSemdTabs(sender, message.base).then(sendResponse, () => sendResponse({ total: 0 }));
        return true;
    }
    if (message?.type === 'fillbars-patient-metrics') {
        if (sender.id !== chrome.runtime.id || !sender.tab?.id || !/^https?:\/\//.test(sender.url || '')) return false;
        updatePatientMetrics(sender).then(
            () => sendResponse({ ok: true }),
            () => sendResponse({ ok: false })
        );
        return true;
    }
    if (message?.type === 'fillbars-cec-print') {
        if (sender.id !== chrome.runtime.id || !sender.tab?.id) return false;
        openCECPrintTemplate(message.patient).then(
            () => sendResponse({ opened: true }),
            () => sendResponse({ opened: false })
        );
        return true;
    }
    if (!message || message.namespace !== DIAGNOSTIC_MESSAGE_NAMESPACE) {
        return false;
    }

    diagnosticOperationQueue = diagnosticOperationQueue
        .catch(() => undefined)
        .then(() => handleDiagnosticMessage(message, sender));
    diagnosticOperationQueue.then(
        (result) => sendResponse({ ok: true, ...result }),
        () => sendResponse({ ok: false, error: 'diagnostic_storage_failed' })
    );
    return true;
});

const clinicalToolsPage = () => chrome.runtime.getURL('clinical-tools.html');

function clinicalWebOrigin(url) {
    return /^https?:\/\//i.test(url || '') ? new URL(url).origin : null;
}

async function openClinicalTools(sender, fromHistory) {
    const page = new URL(clinicalToolsPage());
    const fromPopup = sender.url === chrome.runtime.getURL('popup.html');
    const [tab] = fromPopup ? await chrome.tabs.query({ active: true, currentWindow: true }) : [sender.tab];
    if (!tab?.id) throw new Error('invalid_clinical_source');
    const sourceOrigin = clinicalWebOrigin(tab.url);
    const frameOrigin = fromPopup ? sourceOrigin : clinicalWebOrigin(sender.origin ?? sender.url);
    if (!frameOrigin) {
        if (!fromPopup) throw new Error('invalid_clinical_origin');
        await chrome.tabs.create({ url: page.href, windowId: tab.windowId });
        return;
    }
    // The popup is invoked on the outer tab. The patient card may live in a BARS iframe.
    if (!fromPopup) page.searchParams.set('origin', frameOrigin);
    const historyFrame = fromHistory && !fromPopup && Number.isInteger(sender.frameId) && sender.frameId >= 0;
    if (historyFrame) {
        page.searchParams.set('frame', String(sender.frameId));
        if (sender.documentId) page.searchParams.set('document', sender.documentId);
    }
    if (sourceOrigin || !historyFrame || !sender.documentId) {
        page.searchParams.set('source', sourceOrigin || frameOrigin);
    }
    await chrome.tabs.create({ url: page.href, openerTabId: tab.id, windowId: tab.windowId });
}

async function clinicalSource(sender, allowPopup = false) {
    if (allowPopup && sender.url === chrome.runtime.getURL('popup.html')) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id || !clinicalWebOrigin(tab.url)) throw new Error('invalid_clinical_source');
        return { target: { tabId: tab.id, allFrames: true }, origin: null };
    }
    const page = new URL(sender.url);
    if (page.href.split(/[?#]/)[0] !== clinicalToolsPage() || !Number.isInteger(sender.tab?.openerTabId)) {
        throw new Error('invalid_clinical_page');
    }
    const origin = page.searchParams.get('origin');
    const source = await chrome.tabs.get(sender.tab.openerTabId);
    const sourceOrigin = page.searchParams.get('source');
    const documentId = page.searchParams.get('document');
    const frameId = page.searchParams.get('frame');
    if (frameId !== null && !/^\d+$/.test(frameId)) throw new Error('invalid_clinical_frame');
    // A permitted embedded document can be addressed directly when the browser hides the outer tab URL.
    const pinnedDocument = frameId !== null && documentId && origin;
    if (sourceOrigin ? clinicalWebOrigin(source.url) !== sourceOrigin : !pinnedDocument) {
        throw new Error('invalid_clinical_source');
    }
    // The browser checks the existing activeTab or site permission when executing these scripts.
    const target = frameId === null ? { tabId: source.id, allFrames: true }
        : documentId ? { tabId: source.id, documentIds: [documentId] }
        : { tabId: source.id, frameIds: [Number(frameId)] };
    return { target, origin };
}

async function readClinicalTools(sender) {
    const { target, origin } = await clinicalSource(sender);
    await executeScript({ target, world: 'MAIN', files: ['diary-bars-adapter.js', 'kidney-bars-adapter.js'] });
    const results = await executeScript({ target, world: 'MAIN', args: [origin], func: expectedOrigin => {
        if (expectedOrigin && globalThis.origin !== expectedOrigin) return null;
        return globalThis.FillBARSKidneyBars?.read();
    } });
    const matches = results.map(item => item.result).filter(result => result?.historyFound);
    if (matches.length !== 1 || matches[0].error) return { ambiguous: matches.length > 1 || !!matches[0]?.error };
    const { birthDate, sex, weight, height, clinicalContext, clinicalLabs, clinicalVitals } = matches[0];
    return { data: { birthDate, sex, weight, height, clinicalContext, clinicalLabs, clinicalVitals } };
}

async function appendClinicalNote(sender, { historyKey, text }) {
    if (typeof historyKey !== 'string' || !historyKey || typeof text !== 'string' || !text.trim()) return { ok: false };
    const { target, origin } = await clinicalSource(sender, true);
    await executeScript({ target, world: 'MAIN', files: ['diary-bars-adapter.js', 'kidney-bars-adapter.js'] });
    const checked = await executeScript({ target, world: 'MAIN', args: [origin], func: expectedOrigin => {
        if (expectedOrigin && globalThis.origin !== expectedOrigin) return null;
        return globalThis.FillBARSKidneyBars?.readHistoryContext();
    } });
    const histories = checked.filter(entry => entry.result?.historyFound);
    if (histories.length !== 1 || histories[0].result.historyKey !== historyKey) {
        return { ok: false, message: 'Открытая история отличается от истории, для которой рассчитан результат, или её не удалось проверить.' };
    }
    const { frameId, documentId } = histories[0];
    if (!documentId && !Number.isInteger(frameId)) return { ok: false };
    const exactTarget = documentId ? { tabId: target.tabId, documentIds: [documentId] } : { tabId: target.tabId, frameIds: [frameId] };
    const [written] = await executeScript({ target: exactTarget, world: 'MAIN', args: [origin, historyKey, text], func: (expectedOrigin, key, note) => {
        if (expectedOrigin && globalThis.origin !== expectedOrigin) return null;
        return globalThis.FillBARSKidneyBars?.appendClinicalNote(key, note);
    } });
    const { ok, inserted, alreadyPresent, message } = written?.result || {};
    return { ok: ok === true, inserted, alreadyPresent, message };
}

const semdBatches = new Set();
const semdSessionKey = tabId => 'fillbars-semd-cert-' + tabId;
chrome.tabs.onRemoved?.addListener(tabId => { void chrome.storage.session.remove(semdSessionKey(tabId)); });

async function saveSemdPreference(sender) {
    const url = new URL(sender.url);
    const key = semdSessionKey(sender.tab.id);
    const [result] = await executeScript({ target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
        world: 'MAIN', func: () => window.FillBARSSemd?.preference() });
    const saved = result?.result;
    if (!saved) return chrome.storage.session.remove(key);
    if (!/^(?:[A-F0-9]{40}|[A-F0-9]{64})$/.test(saved.cert) || typeof saved.type !== 'string' || saved.type.length > 100) return;
    await chrome.storage.session.set({ [key]: { origin: url.origin, path: url.pathname, cert: saved.cert, type: saved.type } });
}
async function openSemdTabs(sender, base) {
    const source = sender.tab.id;
    const url = new URL(sender.url), entry = new URL('./', base);
    const key = 'fillbars-semd:' + url.protocol + '//' + url.hostname + '/*';
    if (entry.origin !== url.origin || entry.username || entry.password || semdBatches.has(source)) return;
    semdBatches.add(source);
    try {
        if ((await chrome.storage.local.get(key))[key] !== true) return;
        const target = sender.documentId ? { tabId: source, documentIds: [sender.documentId] }
            : { tabId: source, frameIds: [sender.frameId] };
        const [selection] = await executeScript({ target, world: 'MAIN', func: () => window.FillBARSSemd?.takeBatch() });
        const tasks = selection?.result;
        if (!Array.isArray(tasks) || !tasks.length || new Set(tasks.map(t => t.visit)).size !== tasks.length ||
            tasks.some(t => ![t.key, t.visit, t.patient].every(v => /^[1-9]\d*$/.test(v)) || !t.day)) return;
        const failed = [];
        const jobs = [];
        for (const [index, task] of tasks.entries()) {
            try {
                // Only the BARS entry point goes in browser history. No patient data in URLs.
                const tab = await chrome.tabs.create({ url: entry.href, active: false, windowId: sender.tab.windowId,
                    openerTabId: source, index: sender.tab.index + index + 1 });
                jobs.push(prepareSemdTab(tab.id, entry, task, key).catch(() => false).then(ok => {
                    if (!ok) failed.push(index + 1);
                }));
            } catch { failed.push(index + 1); }
        }
        await Promise.all(jobs);
        return { total: tasks.length, ready: tasks.length - failed.length, failed: failed.sort((a,b) => a-b) };
    } finally { semdBatches.delete(source); }
}

async function prepareSemdTab(tabId, entry, task, key) {
    const end = Date.now() + 30000;
    while (Date.now() < end) {
        await new Promise(resolve => setTimeout(resolve, 400));
        const tab = await chrome.tabs.get(tabId);
        if (tab.status !== 'complete' || !tab.url || tab.url === 'about:blank') continue;
        const url = new URL(tab.url);
        if (url.origin !== entry.origin || ![entry.pathname, entry.pathname + 'index.php'].includes(url.pathname)) return false;
        if ((await chrome.storage.local.get(key))[key] !== true) return false;
        const target = { tabId, frameIds: [0] };
        const [loaded] = await executeScript({ target, world: 'MAIN', files: ['semd-diary.js'] });
        if (!loaded?.documentId) return false;
        const [result] = await executeScript({ target: { tabId, documentIds: [loaded.documentId] }, world: 'MAIN',
            args: [entry.origin, task], func: (origin, visit) =>
                location.origin === origin && window.FillBARSSemd?.prepareTab(visit) });
        return result?.result === true;
    }
    return false;
}

async function updatePatientMetrics(sender) {
    const target = { tabId: sender.tab.id, frameIds: [sender.frameId] };
    const url = new URL(sender.url);
    const key = `fillbars-patient-metrics:${url.protocol}//${url.hostname}/*`;
    const historyKey = `fillbars-history-metrics:${url.protocol}//${url.hostname}/*`;
    const repeatKey = `fillbars-lab-repeat:${url.protocol}//${url.hostname}/*`;
    const daysKey = `fillbars-lab-repeat-days:${url.protocol}//${url.hostname}/*`;
    const semdKey = key.replace('patient-metrics', 'semd');
    const semdEnabled = (await chrome.storage.local.get(semdKey))[semdKey] === true;
    const sessionKey = semdSessionKey(sender.tab.id);
    if (semdEnabled) {
        const [loaded] = await executeScript({ target, world: 'MAIN', files: ['semd-diary.js'] });
        const saved = (await chrome.storage.session.get(sessionKey))[sessionKey];
        if (loaded?.documentId && saved?.origin === url.origin && saved.path === url.pathname) {
            await executeScript({ target: { tabId: sender.tab.id, documentIds: [loaded.documentId] }, world: 'MAIN',
                args: [saved], func: pref => window.FillBARSSemd?.restore(pref) });
        }
    } else {
        await chrome.storage.session.remove(sessionKey);
        await executeScript({ target, world: 'MAIN', func: () => { globalThis.FillBARSSemd?.stop(); } });
    }
    const keys = [key, historyKey, repeatKey, daysKey];
    const run = async () => {
        const settings = await chrome.storage.local.get(keys);
        return executeScript({ target, world: 'MAIN', args: [settings[key] === true, settings[historyKey] === true,
            { enabled: settings[repeatKey] === true, days: settings[daysKey] }], func: (value, history, repeat) => {
            const metrics = globalThis.FillBARSPatientMetrics;
            if (!metrics) return false;
            metrics.update(value, history, repeat);
            return true;
        } });
    };
    if ((await run())[0]?.result) return;
    const settings = await chrome.storage.local.get(keys);
    if (settings[key] !== true && settings[historyKey] !== true && settings[repeatKey] !== true) return;
    await executeScript({ target, world: 'MAIN', files: [
        'kidney-function.js', 'lab-markers.js', 'kidney-bars-adapter.js', 'patient-metrics.js'
    ] });
    await run();
}

async function openCECPrintTemplate(patient) {
    const fullName = typeof patient?.fullName === 'string' ? patient.fullName.trim() : '';
    if (!fullName || fullName.length > 200) throw new Error('cec_missing_patient');
    const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate || '') ? patient.birthDate : '';
    const key = `fillbars-cec-print-${crypto.randomUUID()}`;
    const url = chrome.runtime.getURL(`medical-forms.html?template=cec&payload=${key}`);
    await chrome.storage.session.set({ [key]: { patient: { fullName, birthDate }, generatedAt: Date.now() } });
    try {
        await chrome.tabs.create({ url });
    } catch (error) {
        await chrome.storage.session.remove(key);
        throw error;
    }
}

chrome.runtime.onStartup.addListener(() => {
    void restoreBarsListScripts().catch(() => {});
    diagnosticOperationQueue = diagnosticOperationQueue
        .catch(() => undefined)
        .then(() => recoverStaleDiagnosticRuns());
});

chrome.runtime.onInstalled.addListener(() => { void restoreBarsListScripts(true).catch(() => {}); });

const clinicalHistoryScriptId = 'fillbars-clinical-history';
let clinicalHistoryRegistration = Promise.resolve();

function syncClinicalHistory(injectOpenTabs = false) {
    clinicalHistoryRegistration = clinicalHistoryRegistration.catch(() => {}).then(async () => {
        if (!chrome.permissions.getAll) return;
        const { origins = [] } = await chrome.permissions.getAll();
        const matches = origins.filter(origin => /^https?:\/\/[\w.-]+\/\*$/.test(origin)).sort();
        const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [clinicalHistoryScriptId] });
        if (!matches.length) {
            if (registered) await chrome.scripting.unregisterContentScripts({ ids: [clinicalHistoryScriptId] });
            return;
        }
        if (!registered) {
            await chrome.scripting.registerContentScripts([{
                id: clinicalHistoryScriptId, matches, allFrames: true, persistAcrossSessions: true, js: ['clinical-history.js']
            }]);
        } else if ([...registered.matches].sort().join() !== matches.join()) {
            await chrome.scripting.updateContentScripts([{ id: clinicalHistoryScriptId, matches }]);
        }
        if (injectOpenTabs) {
            const tabs = await chrome.tabs.query({ url: matches });
            await Promise.allSettled(tabs.filter(tab => tab.id).map(tab => executeScript({
                target: { tabId: tab.id, allFrames: true }, files: ['clinical-history.js']
            })));
        }
    });
    void clinicalHistoryRegistration.catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => syncClinicalHistory(true));
chrome.runtime.onStartup.addListener(() => syncClinicalHistory());
chrome.permissions.onAdded?.addListener(() => syncClinicalHistory(true));
chrome.permissions.onRemoved?.addListener(() => syncClinicalHistory());
syncClinicalHistory();

async function restoreBarsListScripts(reconnect = false) {
    const settings = await chrome.storage.local.get(null);
    const registered = new Set((await chrome.scripting.getRegisteredContentScripts()).map(script => script.id));
    for (const [key, enabled] of Object.entries(settings)) {
        const entry = /^fillbars-(patient-metrics|semd|history-metrics|lab-repeat|cec-auto|epicrisis-enabled):(https?:\/\/[\w.\-]+\/\*)$/.exec(key);
        if (!entry || enabled !== true) continue;
        const [, feature, match] = entry;
        const cec = feature === 'cec-auto' || feature === 'epicrisis-enabled';
        const id = `${cec ? 'cec' : 'patient-metrics'}-${Array.from(new TextEncoder().encode(match), byte => byte.toString(16).padStart(2, '0')).join('')}`;
        if (registered.has(id) && !(reconnect && feature === 'semd')) continue;
        if (!await chrome.permissions.contains({ origins: [match] })) continue;
        if (!registered.has(id)) await chrome.scripting.registerContentScripts([{
            id, matches: [match], allFrames: true, persistAcrossSessions: true,
            ...(cec ? { js: ['cec-reminders.js'], css: ['cec-reminders.css'] } : { js: ['patient-metrics-bridge.js'] })
        }]).catch(() => {});
        registered.add(id);
        if (!cec) {
            const tabs = await chrome.tabs.query({ url: [match] });
            await Promise.allSettled(tabs.filter(tab => tab.id).map(tab => executeScript({
                target: { tabId: tab.id, allFrames: true }, files: ['patient-metrics-bridge.js']
            })));
        }
    }
}

importScripts('diary-core.js', 'diary-background.js', 'diary-window.js');
importScripts('temperature-core.js', 'patient-movement-core.js', 'temperature-background.js');
void restoreBarsListScripts().catch(() => {});
