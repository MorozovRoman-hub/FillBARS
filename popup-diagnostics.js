'use strict';
// Popup diagnostic log and export. Uses the shared popup storage and status helpers.
function classifyExtensionError(errorMessage) {
    const normalized = String(errorMessage || '').toLowerCase();
    if (!normalized) {
        return null;
    }
    if (normalized.includes('cannot access') || normalized.includes('не удается получить доступ')) {
        return 'tab_access_denied';
    }
    if (normalized.includes('frame') && (normalized.includes('removed') || normalized.includes('not found'))) {
        return 'frame_unavailable';
    }
    if (normalized.includes('message port closed') || normalized.includes('receiving end does not exist')) {
        return 'extension_context_closed';
    }
    if (normalized.includes('cannot be scripted') || normalized.includes('chrome://')) {
        return 'restricted_page';
    }
    return 'extension_api_error';
}

function sendDiagnosticWorkerMessage(action, payload = {}) {
    if (!globalThis.chrome?.runtime?.sendMessage) {
        return Promise.resolve(null);
    }

    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage({
                namespace: DIAGNOSTIC_MESSAGE_NAMESPACE,
                action,
                ...payload
            }, (response) => {
                // Reading lastError suppresses the expected warning when an old,
                // not-yet-reloaded extension has no diagnostic worker.
                const runtimeError = chrome.runtime.lastError;
                resolve(runtimeError ? null : response || null);
            });
        } catch (error) {
            resolve(null);
        }
    });
}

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

function getDiagnosticRuns() {
    if (Array.isArray(diagnosticRunsSnapshot)) {
        return diagnosticRunsSnapshot.slice();
    }

    const stored = readJsonStorage(DIAGNOSTIC_RUNS_STORAGE_KEY, []);
    return Array.isArray(stored)
        ? stored.filter((run) => run && typeof run === 'object')
            .sort((left, right) => String(right.startedAt || '').localeCompare(String(left.startedAt || '')))
        : [];
}

function upsertDiagnosticRun(run) {
    let sanitizedRun;
    try {
        sanitizedRun = sanitizeDiagnosticValue(run);
    } catch (error) {
        console.warn('[FillBARS] Диагностическое событие пропущено: не удалось безопасно подготовить данные.', error);
        return null;
    }
    if (!sanitizedRun?.id) {
        return null;
    }

    const runs = getDiagnosticRuns().filter((entry) => entry.id !== sanitizedRun.id);
    const nextRuns = [sanitizedRun, ...runs]
        .sort((left, right) => String(right.startedAt || '').localeCompare(String(left.startedAt || '')))
        .slice(0, MAX_DIAGNOSTIC_RUNS);
    diagnosticRunsSnapshot = nextRuns;

    try {
        writeJsonStorage(DIAGNOSTIC_RUNS_STORAGE_KEY, nextRuns);
    } catch (error) {
        console.warn('[FillBARS] Не удалось сохранить полный диагностический журнал, сокращаю историю.', error);
        try {
            writeJsonStorage(DIAGNOSTIC_RUNS_STORAGE_KEY, nextRuns.slice(0, 3));
        } catch (fallbackError) {
            console.error('[FillBARS] Локальное хранилище диагностических логов недоступно.', fallbackError);
        }
    }

    void sendDiagnosticWorkerMessage('upsert', { run: sanitizedRun });

    return sanitizedRun;
}

function createDiagnosticRun(profileName, assignmentSettings) {
    const startedAt = new Date().toISOString();
    const run = {
        schemaVersion: 1,
        id: generateId('diagnostic'),
        extensionVersion: EXTENSION_VERSION,
        startedAt,
        completedAt: null,
        durationMs: null,
        status: 'running',
        profileName,
        assignmentStage: assignmentSettings?.assignmentStage || ASSIGNMENT_STAGE_ANALYSES,
        events: [{ time: startedAt, event: 'popup:run_started', details: {} }]
    };
    upsertDiagnosticRun(run);
    return run;
}

function appendDiagnosticRunEvent(run, event, details = {}) {
    if (!run) {
        return;
    }

    try {
        run.events = Array.isArray(run.events) ? run.events : [];
        run.events.push({
            time: new Date().toISOString(),
            event,
            details: sanitizeDiagnosticValue(details)
        });
        run.events = run.events.slice(-MAX_DIAGNOSTIC_EVENTS);
        upsertDiagnosticRun(run);
    } catch (error) {
        console.warn('[FillBARS] Не удалось добавить диагностическое событие.', error);
    }
}

function completeDiagnosticRun(run, status, summary = {}, pageEvents = []) {
    if (!run) {
        return;
    }

    try {
        const completedAt = new Date().toISOString();
        const safePageEvents = Array.isArray(pageEvents)
            ? pageEvents.map((entry) => sanitizeDiagnosticValue(entry)).filter(Boolean)
            : [];
        run.events = [...(run.events || []), ...safePageEvents, {
            time: completedAt,
            event: 'popup:run_finished',
            details: { status }
        }]
            .sort((left, right) => String(left.time || '').localeCompare(String(right.time || '')))
            .slice(-MAX_DIAGNOSTIC_EVENTS);
        run.status = status;
        run.completedAt = completedAt;
        run.durationMs = Math.max(0, Date.parse(completedAt) - Date.parse(run.startedAt));
        run.summary = sanitizeDiagnosticValue(summary);
        upsertDiagnosticRun(run);
    } catch (error) {
        console.warn('[FillBARS] Не удалось завершить диагностический журнал.', error);
    }

    if (!document.getElementById('diagnosticPanel')?.classList.contains('hidden')) {
        renderDiagnosticPanel();
    }
}

function getSelectedDiagnosticRun(runs = getDiagnosticRuns()) {
    return runs.find((run) => run.id === selectedDiagnosticRunId) || runs[0] || null;
}

async function refreshDiagnosticRunsFromWorker() {
    const response = await sendDiagnosticWorkerMessage('get_runs');
    if (!response?.ok || !Array.isArray(response.runs)) {
        return getDiagnosticRuns();
    }

    const runs = response.runs.slice(0, MAX_DIAGNOSTIC_RUNS);
    diagnosticRunsSnapshot = runs;
    try {
        writeJsonStorage(DIAGNOSTIC_RUNS_STORAGE_KEY, runs);
    } catch (error) {
        console.warn('[FillBARS] Не удалось обновить локальную копию диагностических логов.', error);
    }
    return runs;
}

function renderDiagnosticPanelContents() {
    const panel = document.getElementById('diagnosticPanel');
    const summary = document.getElementById('diagnosticSummary');
    const output = document.getElementById('diagnosticLog');
    const selector = document.getElementById('diagnosticRunSelect');
    if (!panel || !summary || !output || !selector) {
        return;
    }

    const runs = getDiagnosticRuns();
    const selected = getSelectedDiagnosticRun(runs);
    selectedDiagnosticRunId = selected?.id || '';
    selector.textContent = '';
    for (const run of runs) {
        const option = document.createElement('option');
        option.value = run.id;
        option.textContent = `${run.startedAt || 'без времени'} — ${run.status || 'unknown'} — ${run.profileName || 'без профиля'}`;
        selector.appendChild(option);
    }
    selector.disabled = runs.length === 0;
    selector.value = selectedDiagnosticRunId;
    summary.textContent = selected
        ? `Сохранено запусков: ${runs.length}. Выбран: ${selected.status}, ${selected.startedAt}.`
        : 'Диагностических запусков пока нет.';
    output.value = selected ? JSON.stringify(selected, null, 2) : '';
    panel.classList.remove('hidden');
}

async function renderDiagnosticPanel() {
    renderDiagnosticPanelContents();
    await refreshDiagnosticRunsFromWorker();
    renderDiagnosticPanelContents();
}

function closeDiagnosticPanel() {
    document.getElementById('diagnosticPanel')?.classList.add('hidden');
}

async function copyLatestDiagnosticLog() {
    await refreshDiagnosticRunsFromWorker();
    renderDiagnosticPanelContents();
    const selected = getSelectedDiagnosticRun();
    const text = selected ? JSON.stringify(selected, null, 2) : '';
    if (!text) {
        setStatus('❌ Диагностический журнал пока пуст', '#f44336');
        return;
    }

    try {
        await navigator.clipboard.writeText(text);
    } catch (error) {
        const output = document.getElementById('diagnosticLog');
        output?.focus();
        output?.select();
        if (!document.execCommand('copy')) {
            throw error;
        }
    }
    setStatus('✅ Выбранный диагностический запуск скопирован');
}

async function exportLatestDiagnosticLog() {
    await refreshDiagnosticRunsFromWorker();
    renderDiagnosticPanelContents();
    const selected = getSelectedDiagnosticRun();
    if (!selected) {
        setStatus('❌ Диагностический журнал пока пуст', '#f44336');
        return;
    }

    const blob = new Blob([JSON.stringify(selected, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const timestamp = String(selected.startedAt || new Date().toISOString()).replace(/[:.]/g, '-');
    link.href = url;
    link.download = `fillbars-diagnostic-${timestamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('✅ Диагностический JSON подготовлен');
}

async function clearDiagnosticRuns() {
    if (!confirm('Удалить все локальные диагностические логи FillBARS?')) {
        return;
    }
    await sendDiagnosticWorkerMessage('clear');
    diagnosticRunsSnapshot = [];
    try {
        localStorage.removeItem(DIAGNOSTIC_RUNS_STORAGE_KEY);
    } catch (error) {
        console.warn('[FillBARS] Не удалось очистить резервную копию диагностических логов.', error);
    }
    selectedDiagnosticRunId = '';
    renderDiagnosticPanelContents();
    setStatus('✅ Диагностические логи удалены');
}
