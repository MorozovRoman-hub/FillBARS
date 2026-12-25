using System;
using System.Collections;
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
    private static readonly HashSet<string> Profiles = new HashSet<string>(StringComparer.Ordinal) {
        "entAdult", "entChild", "surgeryAdult", "surgeryChild", "urology", "traumaAdult", "traumaChild", "dayCare"
    };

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
        public string previousRevision { get; set; }
        public int post { get; set; }
        public Row[] rows { get; set; }
        public Row patient { get; set; }
        public MovementDay movement { get; set; }
        public string episode { get; set; }
        public string unit { get; set; }
        public string protocol { get; set; }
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
        public string profile { get; set; }
        public bool? dayCare { get; set; }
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

    public sealed class MovementDay
    {
        public string date { get; set; }
        public string revision { get; set; }
        public string previousRevision { get; set; }
        public string savedAt { get; set; }
        public string author { get; set; }
        public bool confirmed { get; set; }
        public bool bootstrap { get; set; }
        public Dictionary<string, object> data { get; set; }
    }

    private sealed class MovementBundle
    {
        public bool ok { get { return true; } }
        public string date { get; set; }
        public int post { get; set; }
        public MovementDay day { get; set; }
        public MovementDay previous { get; set; }
        public bool previousExists { get; set; }
        public bool canStart { get; set; }
        public bool nextConfirmed { get; set; }
        public string bootstrapDate { get; set; }
        public object zone { get; set; }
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
                return new { ok = true, schema = 2, wardMoves = true, wardUnassign = true, patientMovementPosts = true,
                    wardProfiles = true, wardDayCare = true, transfusions = true };
            case "transfusion-list":
            case "transfusion-add":
                return Transfusions(path, request);
            case "read":
                string pathForPost = SheetPath(root, request.date, request.post);
                var dayState = ReadWardDay(root, request.date);
                return new { ok = true, schema = 2, wardMoves = true, wardUnassign = true, wardProfiles = true,
                    sheet = dayState == null ? Read(pathForPost) : dayState.sheets.FirstOrDefault(sheet => sheet.post == request.post),
                    layoutRevision = dayState == null ? null : dayState.layoutRevision,
                    placements = EffectivePlacements(root, request.date, dayState), profiles = WardProfiles(root, request.date, request.post) };
            case "write":
            case "write-vitals":
            case "write-ward-profiles":
                return new { ok = true, sheet = Save(root, request) };
            case "move-ward":
            case "unassign-ward":
                return new { ok = true, layoutRevision = MoveWard(root, request) };
            case "read-day":
                return new { ok = true, sheets = SheetsForDay(root, request.date) };
            case "movement-post-read":
                return ReadMovement(root, request.date, request.post);
            case "movement-post-write":
                return SaveMovement(root, request);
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

    // One immutable file per unit. Atomic rename also arbitrates simultaneous
    // submissions from two workstations without overwriting the first one.
    private static object Transfusions(string path, Request request)
    {
        if (!Regex.IsMatch(request.episode ?? "", @"\A[0-9a-f]{64}\z") ||
            !Regex.IsMatch(request.site ?? "", @"\A[0-9a-f]{64}\z")) throw new InvalidDataException();
        // The episode digest already includes the BARS site. Avoid two long
        // directory segments under UNC shares on .NET Framework.
        string folder = Path.Combine(path, "FillBARS-Transfusions-v1", request.episode);
        if (request.op == "transfusion-list")
        {
            var records = new List<object>();
            if (Directory.Exists(folder))
            {
                foreach (string file in Directory.EnumerateFiles(folder, "*.json"))
                {
                    string unit = Path.GetFileNameWithoutExtension(file);
                    if (!Regex.IsMatch(unit, @"\A[0-9]{14}\z")) continue;
                    if (new FileInfo(file).Length > 65536) throw new InvalidDataException();
                    records.Add(new { unit, protocol = File.ReadAllText(file, Utf8) });
                }
            }
            return new { ok = true, records };
        }
        if (!Regex.IsMatch(request.unit ?? "", @"\A[0-9]{14}\z") ||
            String.IsNullOrEmpty(request.protocol) || Utf8.GetByteCount(request.protocol) > 65536)
            throw new InvalidDataException();
        var data = Json.Deserialize<Dictionary<string, object>>(request.protocol);
        if ((string)data["episode"] != request.episode || (string)data["unit"] != request.unit)
            throw new InvalidDataException();
        Directory.CreateDirectory(folder);
        string target = Path.Combine(folder, request.unit + ".json");
        string temp = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.WriteAllText(temp, request.protocol, Utf8);
            File.Move(temp, target);
        }
        catch (IOException)
        {
            if (!File.Exists(target)) throw;
            if (File.ReadAllText(target, Utf8) != request.protocol)
                return new { ok = false, conflict = true, error = "Номер уже зарегистрирован. Сверьте записи в журнале." };
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
        return new { ok = true };
    }

    private static DateTime Date(string value)
    {
        return DateTime.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None);
    }

    private static MovementDay LoadMovementDay(string file)
    {
        // Allow other computers to commit atomically while this handle reads the old revision.
        try
        {
            using (var stream = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
            using (var reader = new StreamReader(stream, Utf8))
            {
                var day = Json.Deserialize<MovementDay>(reader.ReadToEnd());
                if (day == null || day.data == null) throw new InvalidDataException();
                return day;
            }
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private static string MovementDate(DateTime date)
    {
        return date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    }

    private static string PostMovementDirectory(string root, int post)
    {
        if (post < 1 || post > 3) throw new InvalidDataException();
        return Path.Combine(root, "movement", "post-" + post.ToString(CultureInfo.InvariantCulture));
    }

    private static MovementDay MovementBootstrap(string directory)
    {
        if (!Directory.Exists(directory)) return null;
        foreach (string file in Directory.EnumerateFiles(directory, "????-??-??.json").OrderBy(file => file, StringComparer.Ordinal))
        {
            var candidate = LoadMovementDay(file);
            if (candidate != null && candidate.bootstrap) return candidate;
        }
        return null;
    }

    private static object MovementValue(Dictionary<string, object> data, string key)
    {
        object value;
        return data.TryGetValue(key, out value) ? value : null;
    }

    private static Dictionary<string, object>[] MovementRows(Dictionary<string, object> data, string key)
    {
        var rows = MovementValue(data, key) as IEnumerable;
        return rows == null ? new Dictionary<string, object>[0] : rows.Cast<Dictionary<string, object>>().ToArray();
    }

    private static int MovementPost(Dictionary<string, object> row, string key)
    {
        return Convert.ToInt32(MovementValue(row, key), CultureInfo.InvariantCulture);
    }

    private static MovementDay LoadPostMovement(string directory, string legacy, DateTime date, int post)
    {
        string name = MovementDate(date) + ".json";
        var current = LoadMovementDay(Path.Combine(directory, name));
        if (current != null) return current;
        var combined = LoadMovementDay(Path.Combine(legacy, name));
        if (combined == null) return null;
        var previous = LoadMovementDay(Path.Combine(legacy, MovementDate(date.AddDays(-1)) + ".json"));
        var opening = MovementRows(combined.data, "opening");
        var available = (previous != null && previous.confirmed ? MovementRows(previous.data, "closing") : opening)
            .ToDictionary(row => (string)row["id"]);
        var original = MovementRows(combined.data, "events");
        var projected = new Dictionary<string, object>[original.Length];
        foreach (var item in original.Select((row, index) => new { row, index }).OrderBy(item => (string)item.row["at"], StringComparer.Ordinal))
        {
            var row = item.row;
            string type = (string)row["type"], id = (string)row["id"];
            int source = MovementPost(row, "post");
            bool canceled = MovementValue(row, "voidReason") != null;
            Dictionary<string, object> active;
            available.TryGetValue(id, out active);
            if (type == "postMove")
            {
                int destination = MovementPost(row, "to");
                bool valid = active != null && MovementPost(active, "post") == source;
                if (source == post || destination == post)
                {
                    var entry = new Dictionary<string, object>(row);
                    entry.Remove("to");
                    entry["type"] = source == post ? "postOut" : "postIn";
                    entry["post"] = post;
                    entry["otherPost"] = source == post ? destination : source;
                    if (valid && destination == post) entry["profile"] = active["profile"];
                    if (!valid) entry["migrationIssue"] = "В сводном журнале не найден пациент на исходном посту на момент перевода.";
                    projected[item.index] = entry;
                }
                if (!canceled && valid)
                {
                    var moved = new Dictionary<string, object>(active);
                    moved["post"] = destination;
                    available[id] = moved;
                }
                continue;
            }
            if (source == post) projected[item.index] = row;
            if (canceled) continue;
            if (type == "admit" || type == "transferIn")
            {
                if (active == null) available[id] = row;
            }
            else if (active != null && MovementPost(active, "post") == source) available.Remove(id);
        }
        var signatures = MovementValue(combined.data, "signatures") as Dictionary<string, object>;
        combined.data.Remove("signatures");
        if (signatures != null) combined.data["signature"] = MovementValue(signatures, post.ToString(CultureInfo.InvariantCulture));
        combined.data["opening"] = opening.Where(row => MovementPost(row, "post") == post).ToArray();
        combined.data["events"] = projected.Where(row => row != null).ToArray();
        if (combined.confirmed)
            combined.data["closing"] = MovementRows(combined.data, "closing").Where(row => MovementPost(row, "post") == post).ToArray();
        return combined;
    }

    private static MovementBundle ReadMovement(string root, string date, int post)
    {
        var parsed = Date(date);
        string directory = PostMovementDirectory(root, post);
        string legacy = Path.Combine(root, "movement");
        var day = LoadPostMovement(directory, legacy, parsed, post);
        var previous = LoadPostMovement(directory, legacy, parsed.AddDays(-1), post);
        var next = LoadPostMovement(directory, legacy, parsed.AddDays(1), post);
        // Saving the time zone used to reserve an empty first-day draft.
        bool previousExists = previous != null && (previous.confirmed || !previous.bootstrap ||
            !previous.data.ContainsKey("opening") || !previous.data.ContainsKey("events") ||
            MovementRows(previous.data, "opening").Length != 0 || MovementRows(previous.data, "events").Length != 0 ||
            MovementValue(previous.data, "reason") != null || MovementValue(previous.data, "signature") != null);
        var oldBootstrap = MovementBootstrap(legacy);
        var bootstrap = MovementBootstrap(directory) ?? oldBootstrap;
        var settings = LoadMovementDay(Path.Combine(legacy, "settings.json")) ?? oldBootstrap;
        object zone = settings == null ? null : MovementValue(settings.data, "zone");
        if (previous != null && previous.confirmed)
            previous.data = new Dictionary<string, object> { { "zone", previous.data["zone"] }, { "closing", previous.data["closing"] } };
        return new MovementBundle
        {
            date = date,
            post = post,
            day = day,
            previous = previous != null && previous.confirmed && (day == null || !day.bootstrap) ? previous : null,
            previousExists = previousExists,
            canStart = !previousExists && (day == null || (!day.bootstrap && !day.confirmed)) && (next == null || !next.confirmed),
            nextConfirmed = next != null && next.confirmed,
            bootstrapDate = bootstrap == null ? null : bootstrap.date,
            zone = zone
        };
    }

    private static MovementBundle SaveMovement(string root, Request request)
    {
        Date(request.date);
        Guid revision;
        var proposed = request.movement;
        if (proposed == null || proposed.data == null || !Guid.TryParseExact(request.revision, "D", out revision))
            throw new InvalidDataException();
        if (Utf8.GetByteCount(Json.Serialize(proposed)) > MaxMessage / 3)
            throw new InvalidOperationException("Слишком много записей в одних отчётных сутках.");
        string directory = PostMovementDirectory(root, request.post);
        Directory.CreateDirectory(directory);
        using (File.Open(Path.Combine(directory, "journal.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            var before = ReadMovement(root, request.date, request.post);
            var current = before.day;
            string currentRevision = current == null ? null : current.revision;
            if (currentRevision == request.revision) return before;
            if (currentRevision != request.baseRevision ||
                (before.previous == null ? null : before.previous.revision) != request.previousRevision)
                throw new InvalidOperationException("Журнал обновлён на другом компьютере. Откройте сутки заново и проверьте последнее действие.");
            if (before.nextConfirmed || (current != null && current.confirmed && proposed.confirmed))
                throw new InvalidOperationException("Нужно открыть подтверждённые сутки для исправления, начиная с последних.");
            if ((current != null && current.bootstrap && !proposed.bootstrap) ||
                (proposed.bootstrap && (current == null || !current.bootstrap) && !before.canStart) ||
                (proposed.confirmed && (proposed.bootstrap == (before.previous != null))))
                throw new InvalidOperationException("Начальный состав должен следовать из подтверждённых предыдущих суток или первого отчёта.");
            string zone = MovementValue(proposed.data, "zone") as string;
            if (string.IsNullOrEmpty(zone) || zone.Length > 80) throw new InvalidDataException();
            if (before.zone == null)
            {
                string journal = Path.Combine(root, "movement");
                string settingsFile = Path.Combine(journal, "settings.json");
                using (File.Open(settingsFile + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
                {
                    var settings = LoadMovementDay(settingsFile);
                    if (settings == null)
                        Persist(journal, settingsFile, new MovementDay { data = new Dictionary<string, object> { { "zone", zone } } },
                            request.revision, null);
                    else if (!string.Equals(zone, MovementValue(settings.data, "zone") as string, StringComparison.Ordinal))
                        throw new InvalidOperationException("Часовой пояс уже задан на другом посту. Откройте сутки заново.");
                }
            }
            else if (!string.Equals(zone, before.zone as string, StringComparison.Ordinal))
                throw new InvalidOperationException("Используйте установленный часовой пояс отделения.");
            proposed.date = request.date;
            proposed.revision = request.revision;
            proposed.previousRevision = request.previousRevision;
            proposed.savedAt = Timestamp();
            proposed.author = Environment.UserName;
            string file = Path.Combine(directory, request.date + ".json");
            Persist(directory, file, proposed, proposed.revision, File.Exists(file) ? currentRevision : null);
            return ReadMovement(root, request.date, request.post);
        }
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

    private static Dictionary<string, string> WardProfiles(string root, string date, int post)
    {
        var profiles = new Dictionary<string, string>();
        var parsed = Date(date);
        try
        {
            foreach (var sheet in SheetsForDay(root, MovementDate(parsed.AddDays(-1)))
                .OrderByDescending(sheet => sheet.post == post).ThenByDescending(sheet => sheet.savedAt, StringComparer.Ordinal))
                foreach (var row in sheet.rows)
                    if (row.profile != null && !profiles.ContainsKey(row.id)) profiles.Add(row.id, row.profile);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        // The movement journal is a secondary source. Its availability must not block measurements.
        try
        {
            string directory = PostMovementDirectory(root, post);
            string journal = Path.Combine(root, "movement");
            var report = LoadPostMovement(directory, journal, parsed, post);
            if (report == null || !report.confirmed)
                report = LoadPostMovement(directory, journal, parsed.AddDays(-1), post);
            if (report != null && report.confirmed)
                foreach (var row in MovementRows(report.data, "closing"))
                {
                    string id = MovementValue(row, "id") as string;
                    string profile = MovementValue(row, "profile") as string;
                    if (id != null && Profiles.Contains(profile) && !profiles.ContainsKey(id)) profiles.Add(id, profile);
                }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        catch (ArgumentException) { }
        return profiles;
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
            patient.profile = saved.profile;
            patient.dayCare = saved.dayCare ?? patient.dayCare;
        }
        else
        {
            patient.evening = null;
            patient.morning = null;
            patient.mode = null;
            patient.urine = null;
            patient.profile = null;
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
                (!string.IsNullOrEmpty(row.profile) && !Profiles.Contains(row.profile)) ||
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
        // Keep values from the revision being replaced when the client cannot supply them.
        if (old != null)
        {
            bool keepUrine = request.op == "write";
            bool keepProfile = request.op != "write-ward-profiles";
            var seen = new HashSet<string>(rows.Select(row => row.id));
            var previous = old.rows.ToDictionary(row => row.id);
            foreach (var row in rows)
            {
                Row recorded;
                if (!previous.TryGetValue(row.id, out recorded)) continue;
                if (keepUrine) row.urine = recorded.urine;
                if (keepProfile) row.profile = recorded.profile;
                if (!row.dayCare.HasValue) row.dayCare = recorded.dayCare;
            }
            rows = rows.Concat(previous.Values.Where(row => !seen.Contains(row.id) &&
                ((keepProfile && row.profile != null) || (keepUrine && row.urine.HasValue) || row.dayCare == true)).Select(row => new Row {
                id = row.id, caseId = row.caseId, cardId = row.cardId, room = row.room, bed = row.bed,
                urine = keepUrine ? row.urine : null, profile = row.profile, dayCare = row.dayCare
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
