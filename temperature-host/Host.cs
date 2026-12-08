using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class Host
{
    private const int MaxMessage = 1000000;
    private static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = MaxMessage };
    private static readonly Regex Site = new Regex("^[0-9a-f]{64}$");
    private static readonly Regex Id = new Regex("^[0-9]{1,20}$");
    private static readonly Regex SheetName = new Regex(@"^\d{4}-\d{2}-\d{2}-[123]\.json$");
    private static readonly Regex DayName = new Regex(@"^\d{4}-\d{2}-\d{2}-wards\.json$");

    public sealed class Request
    {
        public string op { get; set; }
        public string path { get; set; }
        public string site { get; set; }
        public string date { get; set; }
        public string next { get; set; }
        public string id { get; set; }
        public string revision { get; set; }
        public string baseRevision { get; set; }
        public int post { get; set; }
        public Row[] rows { get; set; }
        public Row patient { get; set; }
    }

    public sealed class Row
    {
        public string id { get; set; }
        public string caseId { get; set; }
        public string cardId { get; set; }
        public string room { get; set; }
        public string bed { get; set; }
        public decimal? evening { get; set; }
        public decimal? morning { get; set; }
        public string mode { get; set; }
        public int? urine { get; set; }
    }

    public sealed class Sheet
    {
        public string date { get; set; }
        public int post { get; set; }
        public string revision { get; set; }
        public string savedAt { get; set; }
        public string author { get; set; }
        public Row[] rows { get; set; }
    }

    public sealed class Placement
    {
        public string id { get; set; }
        public string room { get; set; }
        public string bed { get; set; }
        public int post { get; set; }
    }

    public sealed class WardDay
    {
        public string date { get; set; }
        public string revision { get; set; }
        public string layoutRevision { get; set; }
        public Placement[] placements { get; set; }
        public Sheet[] sheets { get; set; }
    }

    private static int Main()
    {
        using (var input = new BinaryReader(Console.OpenStandardInput()))
        using (var output = new BinaryWriter(Console.OpenStandardOutput()))
        {
            try
            {
                int length = input.ReadInt32();
                if (length < 2 || length > MaxMessage) throw new InvalidDataException();
                byte[] data = input.ReadBytes(length);
                if (data.Length != length) throw new EndOfStreamException();
                var request = Json.Deserialize<Request>(Utf8.GetString(data));
                WriteResponse(output, Process(request));
            }
            catch (InvalidOperationException error)
            {
                WriteResponse(output, new { ok = false, error = error.Message });
            }
            catch (UnauthorizedAccessException)
            {
                WriteResponse(output, new { ok = false, error = "Windows запретила доступ к сетевой папке." });
            }
            catch (IOException)
            {
                WriteResponse(output, new { ok = false, error = "Нет доступа к файлам ведомости или она занята другим компьютером. Повторите попытку." });
            }
            catch (Exception)
            {
                WriteResponse(output, new { ok = false, error = "Компонент обмена получил некорректные данные." });
            }
        }
        return 0;
    }

    private static void WriteResponse(BinaryWriter output, object result)
    {
        byte[] data = Utf8.GetBytes(Json.Serialize(result));
        if (data.Length > MaxMessage) throw new InvalidOperationException("Результат обмена слишком велик.");
        output.Write(data.Length);
        output.Write(data);
        output.Flush();
    }

    private static object Process(Request request)
    {
        if (request == null || !Site.IsMatch(request.site ?? "")) throw new InvalidDataException();
        string path = request.path ?? "";
        if (!Regex.IsMatch(path, @"^\\\\[^\\/:?*]+\\[^\\/:?*]+(?:\\[^\\/:?*]+)*$") ||
            path.Split('\\').Any(part => part == "." || part == ".." || part.EndsWith(".") || part.EndsWith(" ")))
            throw new InvalidOperationException("Укажите сетевой путь Windows вида \\\\сервер\\папка.");
        if (!Directory.Exists(path)) throw new InvalidOperationException("Сетевая папка недоступна или не существует.");
        string root = Path.Combine(path, "FillBARS-Temperature-v1", request.site);
        switch (request.op)
        {
            case "probe":
                Directory.EnumerateFileSystemEntries(path).Take(1).ToArray();
                return new { ok = true, schema = 2, wardMoves = true, wardUnassign = true };
            case "read":
                string pathForPost = SheetPath(root, request.date, request.post);
                var dayState = ReadWardDay(root, request.date);
                return new { ok = true, schema = 2, wardMoves = true, wardUnassign = true,
                    sheet = dayState == null ? Read(pathForPost) : dayState.sheets.FirstOrDefault(sheet => sheet.post == request.post),
                    layoutRevision = dayState == null ? null : dayState.layoutRevision,
                    placements = EffectivePlacements(root, request.date, dayState) };
            case "write":
            case "write-vitals":
                return new { ok = true, sheet = Save(root, request) };
            case "move-ward":
            case "unassign-ward":
                return new { ok = true, layoutRevision = MoveWard(root, request) };
            case "read-day":
                return new { ok = true, sheets = SheetsForDay(root, request.date) };
            case "summary":
                if (Date(request.next) != Date(request.date).AddDays(1)) throw new InvalidDataException();
                var summary = new List<Sheet>();
                foreach (string day in new[] { request.date, request.next })
                    summary.AddRange(SheetsForDay(root, day));
                return new { ok = true, sheets = summary, checkedAt = Timestamp() };
            case "history":
                if (!Id.IsMatch(request.id ?? "")) throw new InvalidDataException();
                var history = new List<Sheet>();
                if (Directory.Exists(root))
                {
                    var dates = Directory.EnumerateFiles(root, "*.json").Select(Path.GetFileName)
                        .Where(name => SheetName.IsMatch(name) || DayName.IsMatch(name))
                        .Select(name => name.Substring(0, 10)).Distinct();
                    foreach (string date in dates)
                    foreach (var sheet in SheetsForDay(root, date))
                    {
                        sheet.rows = sheet.rows.Where(row => row.id == request.id).ToArray();
                        if (sheet.rows.Length > 0) history.Add(sheet);
                    }
                }
                return new { ok = true, sheets = history };
            default:
                throw new InvalidDataException();
        }
    }

    private static DateTime Date(string value)
    {
        return DateTime.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None);
    }

    private static string SheetPath(string root, string date, int post)
    {
        Date(date);
        if (post < 1 || post > 3) throw new InvalidDataException();
        return Path.Combine(root, date + "-" + post + ".json");
    }

    private static string Timestamp()
    {
        return DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
    }

    private static string DayPath(string root, string date)
    {
        Date(date);
        return Path.Combine(root, date + "-wards.json");
    }

    private static WardDay ReadWardDay(string root, string date)
    {
        try
        {
            using (var stream = File.Open(DayPath(root, date), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var reader = new StreamReader(stream, Utf8))
            {
                if (stream.Length > MaxMessage) throw new InvalidDataException();
                var state = Json.Deserialize<WardDay>(reader.ReadToEnd());
                if (state == null || state.date != date || state.sheets == null || state.placements == null)
                    throw new InvalidDataException();
                return state;
            }
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private static Sheet[] SheetsForDay(string root, string date)
    {
        var state = ReadWardDay(root, date);
        return state != null ? state.sheets : ReadLegacyDay(root, date);
    }

    private static Placement[] EffectivePlacements(string root, string date, WardDay current)
    {
        // Only an explicit later placement ends a removal. Historical sheets
        // remain intact; future rosters must not silently restore the BARS bed.
        var known = (current == null ? new Placement[0] : current.placements).ToDictionary(entry => entry.id);
        if (Directory.Exists(root))
            foreach (string previous in Directory.EnumerateFiles(root, "*-wards.json").Select(Path.GetFileName)
                .Where(name => DayName.IsMatch(name) && String.CompareOrdinal(name.Substring(0, 10), date) < 0)
                .OrderByDescending(name => name, StringComparer.Ordinal))
            {
                var day = ReadWardDay(root, previous.Substring(0, 10));
                foreach (var placement in day.placements)
                    if (!known.ContainsKey(placement.id)) known.Add(placement.id, placement);
            }
        var today = new HashSet<string>((current == null ? new Placement[0] : current.placements).Select(entry => entry.id));
        return known.Values.Where(entry => entry.post == 0 || today.Contains(entry.id)).ToArray();
    }

    private static Sheet[] ReadLegacyDay(string root, string date)
    {
        return Enumerable.Range(1, 3).Select(post => Read(SheetPath(root, date, post))).Where(sheet => sheet != null).ToArray();
    }

    private static Sheet Read(string file)
    {
        try
        {
            using (var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var reader = new StreamReader(stream, Utf8))
            {
                if (stream.Length > MaxMessage) throw new InvalidDataException();
                var sheet = Json.Deserialize<Sheet>(reader.ReadToEnd());
                Guid revision;
                if (sheet == null || sheet.rows == null || !Guid.TryParseExact(sheet.revision, "D", out revision) ||
                    Path.GetFileName(file) != Path.GetFileName(SheetPath("", sheet.date, sheet.post)))
                    throw new InvalidDataException();
                return sheet;
            }
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private static bool TemperatureIsValid(decimal? value)
    {
        return !value.HasValue || value >= 20m && value <= 50m && decimal.Round(value.Value, 1) == value;
    }

    private static Sheet NewSheet(Request request, int post, Row[] rows)
    {
        return new Sheet {
            date = request.date, post = post, rows = rows, revision = request.revision,
            savedAt = Timestamp(), author = Environment.UserDomainName + "\\" + Environment.UserName
        };
    }

    private static void UnfreezeLegacyLock(string path)
    {
        if (File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReadOnly) != 0)
            File.SetAttributes(path, File.GetAttributes(path) & ~FileAttributes.ReadOnly);
    }

    private static string FreezeLegacyWrites(string root, string date, Func<string> commit)
    {
        var locks = new List<FileStream>();
        try
        {
            for (int post = 1; post <= 3; post++)
            {
                string path = SheetPath(root, date, post) + ".lock";
                UnfreezeLegacyLock(path);
                locks.Add(File.Open(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.ReadWrite));
            }
            // Legacy hosts acquire these locks for writing. Keep the legacy sheets readable as an archive.
            foreach (var held in locks)
                File.SetAttributes(held.Name, File.GetAttributes(held.Name) | FileAttributes.ReadOnly);
            return commit();
        }
        catch
        {
            if (!File.Exists(DayPath(root, date)))
                foreach (var held in locks) UnfreezeLegacyLock(held.Name);
            throw;
        }
        finally
        {
            foreach (var held in locks) held.Dispose();
        }
    }

    private static string MoveWard(string root, Request request)
    {
        var patient = request.patient;
        bool removing = request.op == "unassign-ward";
        Guid revision;
        var room = Regex.Match(patient == null ? "" : patient.room ?? "", @"^([1-9][0-9]?)[A-ZА-ЯЁ]?$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (patient == null || !Id.IsMatch(patient.id ?? "") ||
            (!string.IsNullOrEmpty(patient.caseId) && !Id.IsMatch(patient.caseId)) ||
            (!string.IsNullOrEmpty(patient.cardId) && !Id.IsMatch(patient.cardId)) ||
            (removing ? !string.IsNullOrEmpty(patient.room) || !string.IsNullOrEmpty(patient.bed) : !room.Success) ||
            (patient.bed ?? "").Length > 40 || request.post < 0 || request.post > 3 ||
            !Guid.TryParseExact(request.revision, "D", out revision))
            throw new InvalidDataException();
        int number = removing ? 0 : int.Parse(room.Groups[1].Value, CultureInfo.InvariantCulture);
        if (number > 26) throw new InvalidDataException();
        int destination = removing ? 0 : number <= 9 ? 1 : number <= 18 ? 2 : 3;
        if (removing) patient.room = patient.bed = "";
        string file = DayPath(root, request.date);
        Directory.CreateDirectory(root);
        using (File.Open(file + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            var old = ReadWardDay(root, request.date);
            if (old != null && old.layoutRevision == request.revision) return old.layoutRevision;
            if ((old == null ? null : old.layoutRevision) != request.baseRevision)
                throw new InvalidOperationException("Размещение уже изменилось на другом компьютере. Откройте ведомость заново.");
            var placements = EffectivePlacements(root, request.date, old);
            var existing = placements.FirstOrDefault(entry => entry.id == patient.id);
            if (existing != null && existing.post != request.post)
                throw new InvalidOperationException("Пациент уже перенесён на другой пост. Откройте ведомость заново.");
            Func<string> commit = () => CommitMove(root, file, request, old, destination);
            return old == null ? FreezeLegacyWrites(root, request.date, commit) : commit();
        }
    }

    private static string CommitMove(string root, string file, Request request, WardDay old, int destination)
    {
        var patient = request.patient;
        var placements = old == null ? new Placement[0] : old.placements;
        var sheets = (old == null ? ReadLegacyDay(root, request.date) : old.sheets).ToDictionary(sheet => sheet.post);
        var affected = new HashSet<int>(sheets.Values.Where(sheet => sheet.rows.Any(row => row.id == patient.id))
            .Select(sheet => sheet.post)) { destination };
        if (request.post != 0) affected.Add(request.post);
        var saved = sheets.Values.OrderByDescending(sheet => sheet.post == request.post)
            .ThenByDescending(sheet => sheet.savedAt, StringComparer.Ordinal)
            .SelectMany(sheet => sheet.rows).FirstOrDefault(row => row.id == patient.id);
        if (saved != null)
        {
            patient.evening = saved.evening;
            patient.morning = saved.morning;
            patient.mode = saved.mode;
            patient.urine = saved.urine;
        }
        else
        {
            patient.evening = null;
            patient.morning = null;
            patient.mode = null;
            patient.urine = null;
        }
        foreach (int post in affected)
        {
            Sheet sheet;
            var rows = sheets.TryGetValue(post, out sheet) ? sheet.rows.Where(row => row.id != patient.id) : Enumerable.Empty<Row>();
            if (post == destination) rows = rows.Concat(new[] { patient });
            sheets[post] = NewSheet(request, post, rows.ToArray());
        }
        var updated = new WardDay {
            date = request.date, revision = request.revision, layoutRevision = request.revision,
            sheets = sheets.Values.OrderBy(sheet => sheet.post).ToArray(),
            placements = placements.Where(entry => entry.id != patient.id).Concat(new[] {
                new Placement { id = patient.id, room = patient.room, bed = patient.bed, post = destination }
            }).ToArray()
        };
        Persist(root, file, updated, request.revision, old == null ? null : old.revision);
        return updated.layoutRevision;
    }

    private static Sheet Save(string root, Request request)
    {
        Guid guid;
        if (!Guid.TryParseExact(request.revision, "D", out guid) ||
            (request.baseRevision != null && !Guid.TryParseExact(request.baseRevision, "D", out guid)) ||
            request.rows == null || request.rows.Length > 1500)
            throw new InvalidDataException();
        var seen = new HashSet<string>();
        foreach (var row in request.rows)
            if (row == null || !Id.IsMatch(row.id ?? "") || !seen.Add(row.id) ||
                (!string.IsNullOrEmpty(row.caseId) && !Id.IsMatch(row.caseId)) ||
                (!string.IsNullOrEmpty(row.cardId) && !Id.IsMatch(row.cardId)) ||
                (row.room ?? "").Length > 40 || (row.bed ?? "").Length > 40 || (row.mode ?? "").Length > 100 ||
                !TemperatureIsValid(row.evening) || !TemperatureIsValid(row.morning) ||
                (row.urine.HasValue && (row.urine.Value < 0 || row.urine.Value > 99999)))
                throw new InvalidDataException();
        string file = SheetPath(root, request.date, request.post);
        Directory.CreateDirectory(root);
        using (File.Open(DayPath(root, request.date) + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            var day = ReadWardDay(root, request.date);
            if (day == null)
            {
                UnfreezeLegacyLock(file + ".lock");
                using (File.Open(file + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
                    return SaveSheet(root, file, request, null);
            }
            return SaveSheet(root, file, request, day);
        }
    }

    private static Sheet SaveSheet(string root, string file, Request request, WardDay day)
    {
        var old = day == null ? Read(file) : day.sheets.FirstOrDefault(item => item.post == request.post);
        if (old != null && old.revision == request.revision) return old;
        if ((old == null ? null : old.revision) != request.baseRevision)
            throw new InvalidOperationException("Ведомость уже изменилась на другом компьютере. Локальная копия сохранена. Требуется сверить версии.");
        var rows = request.rows;
        // Older extensions omit urine. Keep those readings when an older client saves the sheet.
        if (request.op != "write-vitals" && old != null)
        {
            var seen = new HashSet<string>(rows.Select(row => row.id));
            var previous = old.rows.Where(row => row.urine.HasValue).ToDictionary(row => row.id);
            foreach (var row in rows)
            {
                Row recorded;
                if (previous.TryGetValue(row.id, out recorded)) row.urine = recorded.urine;
            }
            rows = rows.Concat(previous.Values.Where(row => !seen.Contains(row.id)).Select(row => new Row {
                id = row.id, caseId = row.caseId, cardId = row.cardId, room = row.room, bed = row.bed, urine = row.urine
            })).ToArray();
        }
        // Also protect a fresh day's sheet from restoring yesterday's removal.
        {
            var actual = EffectivePlacements(root, request.date, day).ToDictionary(entry => entry.id);
            foreach (var row in rows)
            {
                Placement placement;
                if (!actual.TryGetValue(row.id, out placement)) continue;
                if (placement.post != request.post)
                    throw new InvalidOperationException("Пациент уже перенесён на другой пост. Откройте ведомость заново.");
                row.room = placement.room;
                row.bed = placement.bed;
            }
        }
        var sheet = NewSheet(request, request.post, rows);
        if (day == null) Persist(root, file, sheet, request.revision, old == null ? null : old.revision);
        else
        {
            string previousRevision = day.revision;
            day.revision = request.revision;
            day.sheets = day.sheets.Where(item => item.post != request.post).Concat(new[] { sheet }).ToArray();
            Persist(root, DayPath(root, request.date), day, request.revision, previousRevision);
        }
        return sheet;
    }

    private static void Persist(string root, string file, object state, string revision, string previousRevision)
    {
        string temporary = file + "." + revision + ".tmp";
        try
        {
            using (var stream = File.Open(temporary, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                byte[] payload = Utf8.GetBytes(Json.Serialize(state));
                if (payload.Length > MaxMessage) throw new InvalidDataException();
                stream.Write(payload, 0, payload.Length);
                stream.Flush(true);
            }
            if (previousRevision == null) File.Move(temporary, file);
            else
            {
                string archive = Path.Combine(root, "revisions");
                Directory.CreateDirectory(archive);
                File.Replace(temporary, file, Path.Combine(archive, Path.GetFileNameWithoutExtension(file) + "-" + previousRevision + ".json"));
            }
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }
}
