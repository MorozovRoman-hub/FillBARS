using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Setup
{
    internal const string HostName = "ru.fillbars.temperature";
    internal const string ResourceName = "FillBARSTemperatureHost.exe";
    internal static readonly Regex ExtensionId = new Regex("^[a-p]{32}$");
    private static readonly Regex Profile = new Regex(@"^(Default|Profile \d+)$");
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    private static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

    internal sealed class Browser
    {
        internal readonly string Key;
        internal readonly string Label;
        internal readonly string Data;
        internal readonly string RegistryKey;

        internal Browser(string key, string label, string data, string registry)
        {
            Key = key;
            Label = label;
            Data = data;
            RegistryKey = @"Software\" + registry + @"\NativeMessagingHosts\" + HostName;
        }

        public override string ToString() { return Label; }
    }

    internal static readonly Browser[] Browsers = {
        new Browser("yandex", "Яндекс Браузер", @"Yandex\YandexBrowser\User Data", "Chromium"),
        new Browser("chrome", "Google Chrome", @"Google\Chrome\User Data", @"Google\Chrome"),
        new Browser("edge", "Microsoft Edge", @"Microsoft\Edge\User Data", @"Microsoft\Edge")
    };

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 0) return QuietInstall(args);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new SetupForm())
        {
            Application.Run(window);
            return window.Installed ? 0 : 1;
        }
    }

    private static int QuietInstall(string[] args)
    {
        if (args.Length != 3 || args[0] != "--quiet" || !ExtensionId.IsMatch(args[2])) return 2;
        Browser browser = Browsers.FirstOrDefault(item => item.Key == args[1]);
        if (browser == null) return 2;
        try { Install(browser, args[2]); return 0; }
        catch { return 1; }
    }

    internal static string[] Detect(Browser browser)
    {
        return Detect(Path.Combine(Local, browser.Data));
    }

    internal static string[] Detect(string userDataPath)
    {
        var ids = new SortedSet<string>(StringComparer.Ordinal);
        if (!Directory.Exists(userDataPath)) return ids.ToArray();
        foreach (string directory in Directory.GetDirectories(userDataPath))
        {
            if (!Profile.IsMatch(Path.GetFileName(directory))) continue;
            foreach (string name in new[] { "Preferences", "Secure Preferences" })
            {
                var prefs = ReadObject(Path.Combine(directory, name));
                var settings = Field(Field(prefs, "extensions"), "settings") as Dictionary<string, object>;
                if (settings == null) continue;
                foreach (var extension in settings)
                {
                    if (!ExtensionId.IsMatch(extension.Key)) continue;
                    var metadata = extension.Value as Dictionary<string, object>;
                    if (IsFillBars(Field(metadata, "manifest") as Dictionary<string, object>))
                    {
                        ids.Add(extension.Key);
                        continue;
                    }
                    var path = Field(metadata, "path") as string;
                    if (string.IsNullOrEmpty(path)) continue;
                    if (!Path.IsPathRooted(path)) path = Path.Combine(directory, "Extensions", path);
                    if (IsFillBars(ReadObject(Path.Combine(path, "manifest.json")))) ids.Add(extension.Key);
                }
            }
        }
        return ids.ToArray();
    }

    private static object Field(object value, string key)
    {
        var record = value as Dictionary<string, object>;
        object result;
        return record != null && record.TryGetValue(key, out result) ? result : null;
    }

    private static bool IsFillBars(Dictionary<string, object> manifest)
    {
        string name = Field(manifest, "name") as string;
        return name != null && name.StartsWith("FillBARS Card", StringComparison.OrdinalIgnoreCase);
    }

    private static Dictionary<string, object> ReadObject(string path)
    {
        try
        {
            using (var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                if (stream.Length > Json.MaxJsonLength) return null;
                using (var reader = new StreamReader(stream, Utf8))
                    return Json.DeserializeObject(reader.ReadToEnd()) as Dictionary<string, object>;
            }
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    internal static void Install(Browser browser, string id)
    {
        if (!ExtensionId.IsMatch(id)) throw new ArgumentException("Проверьте ID расширения.");
        string path = PrepareFiles(Path.Combine(Local, "FillBARS", "TemperatureHost"), browser, id);
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(browser.RegistryKey))
        {
            if (key == null) throw new IOException("Не удалось создать регистрацию для текущего пользователя.");
            key.SetValue("", path, RegistryValueKind.String);
            if (!string.Equals(key.GetValue("") as string, path, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Не удалось проверить регистрацию компонента.");
        }
    }

    internal static string PrepareFiles(string root, Browser browser, string id)
    {
        byte[] payload;
        using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
        {
            if (resource == null) throw new InvalidDataException("В установщике отсутствует компонент обмена.");
            using (var buffer = new MemoryStream())
            {
                resource.CopyTo(buffer);
                payload = buffer.ToArray();
            }
        }
        string hash;
        using (var sha = SHA256.Create())
            hash = BitConverter.ToString(sha.ComputeHash(payload)).Replace("-", "").ToLowerInvariant();

        string binaryRoot = Path.Combine(root, hash.Substring(0, 16));
        Directory.CreateDirectory(binaryRoot);
        string binary = Path.Combine(binaryRoot, ResourceName);
        if (!File.Exists(binary) || !File.ReadAllBytes(binary).SequenceEqual(payload))
            WriteAtomically(binary, payload);

        string manifest = Path.Combine(root, HostName + "." + browser.Key + ".json");
        string content = Json.Serialize(new {
            name = HostName,
            description = "FillBARS access to a departmental temperature folder",
            path = binary,
            type = "stdio",
            allowed_origins = new[] { "chrome-extension://" + id + "/" }
        });
        WriteAtomically(manifest, Utf8.GetBytes(content));
        return manifest;
    }

    private static void WriteAtomically(string path, byte[] data)
    {
        string temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temporary, data);
            if (File.Exists(path)) File.Replace(temporary, path, null);
            else File.Move(temporary, path);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }
}

internal sealed class SetupForm : Form
{
    private readonly ComboBox browser = new ComboBox();
    private readonly ComboBox id = new ComboBox();
    private readonly Label hint = new Label();
    private readonly Button install = new Button();
    internal bool Installed { get; private set; }

    internal SetupForm()
    {
        Text = "БАРСук — установка компонента обмена";
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Font;
        ClientSize = new Size(520, 315);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        Font = new Font("Segoe UI", 10F);

        var layout = new TableLayoutPanel {
            Dock = DockStyle.Fill, Padding = new Padding(22, 16, 22, 16), ColumnCount = 1, RowCount = 7
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        foreach (int height in new[] { 34, 43, 23, 39, 23, 35 })
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Controls.Add(layout);
        layout.Controls.Add(new Label {
            Text = "Компонент температурного листа", Font = new Font(Font.FontFamily, 15F, FontStyle.Bold),
            AutoSize = true
        });
        layout.Controls.Add(new Label {
            Text = "Установите под той же учётной записью Windows, в которой работает БАРСук.",
            Dock = DockStyle.Fill
        });
        layout.Controls.Add(new Label { Text = "Браузер", AutoSize = true });
        browser.DropDownStyle = ComboBoxStyle.DropDownList;
        browser.Dock = DockStyle.Top;
        browser.Items.AddRange(Setup.Browsers);
        layout.Controls.Add(browser);
        layout.Controls.Add(new Label { Text = "ID расширения БАРСук", AutoSize = true });
        id.Dock = DockStyle.Top;
        id.MaxLength = 32;
        layout.Controls.Add(id);

        var footer = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
        footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 138));
        hint.Dock = DockStyle.Fill;
        hint.ForeColor = Color.FromArgb(59, 78, 91);
        footer.Controls.Add(hint);
        install.Text = "Установить";
        install.Dock = DockStyle.Top;
        install.Height = 34;
        install.Enabled = false;
        footer.Controls.Add(install);
        layout.Controls.Add(footer);
        AcceptButton = install;
        browser.SelectedIndexChanged += delegate { FindExtension(); };
        id.TextChanged += delegate { install.Enabled = Setup.ExtensionId.IsMatch(id.Text.Trim()); };
        install.Click += delegate { Install(); };
        browser.SelectedIndex = 0;
    }

    private void FindExtension()
    {
        id.Items.Clear();
        id.Text = "";
        string[] matches;
        try { matches = Setup.Detect((Setup.Browser)browser.SelectedItem); }
        catch (IOException) { matches = new string[0]; }
        catch (UnauthorizedAccessException) { matches = new string[0]; }
        id.Items.AddRange(matches);
        if (matches.Length == 1)
        {
            id.SelectedIndex = 0;
            hint.Text = "БАРСук найден в профиле браузера.";
        }
        else
        {
            hint.Text = matches.Length == 0
                ? "Скопируйте ID из сведений о расширении в браузере."
                : "Найдено несколько копий. Выберите ID рабочей.";
        }
        install.Enabled = Setup.ExtensionId.IsMatch(id.Text.Trim());
    }

    private void Install()
    {
        try
        {
            Setup.Install((Setup.Browser)browser.SelectedItem, id.Text.Trim());
            Installed = true;
            MessageBox.Show(this,
                "Компонент установлен. В БАРСуке откройте «Температурный лист» → «Настройки обмена» и нажмите «Проверить доступ».",
                Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
            Close();
        }
        catch (Exception error)
        {
            MessageBox.Show(this, "Установка не завершена. " + error.Message, Text,
                MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
