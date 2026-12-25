((scope) => {
    'use strict';

    const lastRoom = 26;
    const wardTemperatureLimits = Object.freeze({ min: 31, max: 42.9 });
    const id = value => /^\d{1,20}$/.test(String(value ?? '')) &&
        (typeof value !== 'number' || Number.isSafeInteger(value)) ? String(value) : '';

    function day(date = new Date()) {
        return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')].join('-');
    }

    function offset(value, days) {
        const [year, month, date] = String(value).split('-').map(Number);
        return day(new Date(year, month - 1, date + days, 12));
    }

    const roomParts = room => /^(?:палата\s*)?(?:№\s*)?([1-9]\d*)\s*([а-яёa-z]?)\.?$/i.exec(String(room ?? '').trim());

    function roomKey(room) {
        const parts = roomParts(room);
        return (parts ? parts[1] + parts[2] : String(room ?? '').trim().replace(/\s+/g, ' ')).toLowerCase();
    }

    function bedNumber(bed, room) {
        const label = String(bed ?? '').trim();
        const parts = /^(.+?)\s*[-–—]\s*(.+)$/.exec(label);
        const suffix = parts && roomParts(parts[1]) && roomKey(parts[1]) === roomKey(room) ? parts[2] : label;
        return suffix.replace(/^(?:койка\s*)?(?:№\s*)?/i, '').trim();
    }

    function station(room) {
        const match = roomParts(room);
        if (!match) return 0;
        const number = Number(match[1]);
        if (number <= 9) return 1;
        if (number <= 18) return 2;
        return number <= lastRoom ? 3 : 0;
    }

    // Keep only bed assignments. Previous observations never become today's rows.
    function wardLayout(date, sheets, explicit = []) {
        const layout = new Map(explicit.map(p => [p.id, p]));
        const blocked = new Set(layout.keys());
        for (const day of [date, offset(date, -1)]) {
            const candidates = new Map();
            for (const sheet of sheets) {
                if (sheet?.date !== day || ![1,2,3].includes(sheet.post)) continue;
                for (const row of sheet.rows || []) {
                    if (!id(row.id) || blocked.has(row.id)) continue;
                    const post = station(row.room);
                    if (!post || (post !== sheet.post && !(sheet.post === 2 && isRoomNine(row)))) continue;
                    const entry = { id:row.id, post, room:row.room, bed:row.bed || '',
                        caseId:row.caseId, cardId:row.cardId, fromDate:day };
                    const other = candidates.get(row.id);
                    if (other === null || (other && (roomKey(other.room) !== roomKey(entry.room) ||
                        bedNumber(other.bed,other.room) !== bedNumber(entry.bed,entry.room)))) {
                        candidates.set(row.id,null);
                    } else candidates.set(row.id,entry);
                }
            }
            for (const [key,entry] of candidates) {
                blocked.add(key);
                if (entry) layout.set(key,entry);
            }
        }
        return [...layout.values()];
    }

    function matchingPlacement(patient, placement) {
        return placement && placement.id === patient.id &&
            !['caseId','cardId'].some(key=>patient[key] && placement[key] && patient[key] !== placement[key]);
    }

    function parse(value) {
        const input = String(value ?? '').trim().replace(',', '.');
        if (!input) return null;
        const number = Number(input);
        if (!/^\d{2}(?:\.\d)?$/.test(input) || number < 20 || number > 50) return NaN;
        return number;
    }

    function maskTemperature(value) {
        const text = String(value ?? '').trim();
        if (/^\d{0,2}$/.test(text)) return text;
        if (/^\d{3}$/.test(text)) return text.slice(0, 2) + ',' + text[2];
        return /^\d{2}[,.]\d?$/.test(text) ? text.replace('.', ',') : null;
    }

    function parseWardTemperature(value) {
        const text = String(value ?? '').trim();
        if (!text) return null;
        if (!/^\d{2}(?:,\d?)?$/.test(text) || wardTemperatureOutOfRange(text)) return NaN;
        return parse(text.replace(/,$/, ''));
    }

    function wardTemperatureOutOfRange(value) {
        const text = String(value ?? '').trim();
        if (!/^\d{2}(?:,\d?)?$/.test(text)) return false;
        const temperature = Number(text.replace(',', '.'));
        return temperature < wardTemperatureLimits.min || temperature > wardTemperatureLimits.max;
    }

    function format(value) {
        return value == null ? '—' : Number(value).toFixed(1).replace('.', ',');
    }

    function parseUrine(value) {
        const text = String(value ?? '').trim();
        return text ? (/^\d{1,5}$/.test(text) ? Number(text) : NaN) : null;
    }

    function isRoomNine(row) {
        return roomParts(row.room)?.[1] === '9';
    }

    function isOutsideDepartment(row) {
        return Number(roomParts(row.room)?.[1]) > lastRoom;
    }

    function currentPostSheets(sheets) {
        const firstPost = new Set(sheets.filter(sheet => sheet.post === 1).flatMap(sheet =>
            sheet.rows.map(row => sheet.date + ':' + row.id)));
        return sheets.map(sheet => sheet.post !== 2 ? sheet : {
            ...sheet,
            rows: sheet.rows.filter(row => !isRoomNine(row) || !firstPost.has(sheet.date + ':' + row.id))
        });
    }

    function latestEntries(sheets, onlyId) {
        const bySlot = new Map();
        for (const sheet of currentPostSheets(sheets)) {
            for (const row of sheet.rows) {
                if (onlyId && row.id !== onlyId) continue;
                for (const [slot, date] of [['evening', offset(sheet.date, -1)], ['morning', sheet.date]]) {
                    const value = row[slot];
                    if (value == null) continue;
                    const key = [row.id, date, slot].join(':');
                    if ((bySlot.get(key)?.savedAt ?? '') > sheet.savedAt) continue;
                    bySlot.set(key, { id: row.id, date, slot, value, savedAt: sheet.savedAt });
                }
            }
        }
        return [...bySlot.values()].sort((a, b) => a.date.localeCompare(b.date) || b.slot.localeCompare(a.slot));
    }

    function latestUrine(sheets, onlyId) {
        const byDay = new Map();
        for (const sheet of currentPostSheets(sheets)) {
            for (const row of sheet.rows) {
                if (row.id !== onlyId || !Number.isInteger(row.urine)) continue;
                if ((byDay.get(sheet.date)?.savedAt ?? '') <= sheet.savedAt) {
                    byDay.set(sheet.date, { date: sheet.date, value: row.urine, savedAt: sheet.savedAt });
                }
            }
        }
        return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
    }

    function registerMeasurements(entries, admission, urine = []) {
        function dayNumber(value) {
            const text = String(value ?? '').trim();
            const iso = /^(\d{4}-\d{2}-\d{2})(?:\s|T|$)/.exec(text)?.[1];
            const local = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s|$)/.exec(text);
            const date = iso || (local && [local[3], local[2], local[1]].join('-'));
            if (!date) return NaN;
            const milliseconds = Date.parse(date + 'T00:00:00Z');
            return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString().slice(0, 10) === date
                ? milliseconds / 86400000 : NaN;
        }

        const start = dayNumber(admission);
        const slots = { morning: '06:00', evening: '18:00' };
        const stay = date => {
            const day = dayNumber(date) - start + 1;
            return day >= 1 ? day : '';
        };
        const columns = entries.filter(entry => Object.hasOwn(slots, entry.slot) && Number.isFinite(entry.value))
            .map(({ date, slot, value }) => ({ date, time: slots[slot], day: stay(date), value }));
        const morning = new Map(columns.filter(column => column.time === slots.morning).map(column => [column.date, column]));
        for (const { date, value } of urine) {
            const column = morning.get(date);
            if (column) column.urine = value;
            else columns.push({ date, time: '', day: stay(date), urine: value });
        }
        return columns.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    }

    function roomMap(sheets, knownRooms, threshold) {
        const rooms = new Map();
        const detectedThreshold = Number.isFinite(threshold);
        const collect = room => {
            const post = station(room);
            if (!post) return null;
            const key = roomKey(room);
            if (!rooms.has(key)) rooms.set(key, { key, post, measured: 0, high: 0 });
            return rooms.get(key);
        };
        for (let room = 1; room <= lastRoom; room++) collect(room);
        for (const room of knownRooms) collect(room);

        const patients = new Map();
        for (const sheet of currentPostSheets(sheets)) {
            for (const row of sheet.rows) {
                const room = collect(row.room);
                const patientId = id(row.id);
                if (!room || !patientId || ![row.evening, row.morning].some(Number.isFinite)) continue;
                let patient = patients.get(patientId);
                if (!patient) {
                    patient = { room, savedAt: sheet.savedAt };
                    patients.set(patientId, patient);
                }
                if (sheet.savedAt >= patient.savedAt) {
                    patient.room = room;
                    patient.savedAt = sheet.savedAt;
                }
                for (const slot of ['evening', 'morning']) {
                    if (Number.isFinite(row[slot]) && (!patient[slot] || sheet.savedAt >= patient[slot].savedAt)) {
                        patient[slot] = { value: row[slot], savedAt: sheet.savedAt };
                    }
                }
            }
        }
        for (const patient of patients.values()) {
            patient.room.measured++;
            if (detectedThreshold && [patient.evening, patient.morning].some(entry => entry && entry.value >= threshold)) {
                patient.room.high++;
            }
        }

        const collator = new Intl.Collator('ru', { numeric: true });
        return [...rooms.values()].sort((a, b) => collator.compare(a.key, b.key)).map(room => ({
            ...room, tone: !detectedThreshold || !room.measured ? 'unknown' :
                ['normal', 'one', 'two', 'many'][Math.min(3, room.high)]
        }));
    }

    const api = {
        id, day, offset, station, roomKey, bedNumber, parse, maskTemperature, parseWardTemperature, wardTemperatureOutOfRange,
        wardTemperatureLimits, parseUrine, format, lastRoom,
        isRoomNine, isOutsideDepartment, latestEntries, latestUrine, registerMeasurements, roomMap, wardLayout, matchingPlacement
    };
    scope.FillBARSTemperatureCore = api;
    if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
