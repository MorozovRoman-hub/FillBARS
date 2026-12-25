"""Build a Chrome Web Store or full departmental ZIP and verify its assets."""
import argparse
import hashlib
import json
import re
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_FILES = '''manifest.json popup-diagnostics.js document-transfer.js background.js browser-compat.js badger.png bars-adapter.js
blood-request.css blood-request.html blood-request.js diaries.css diaries.html diaries.js
diary-background.js diary-bars-adapter.js diary-core.js diary-icons.svg diary-launch.js diary-window.js
drug-catalog-zhvnlp-2025.json fill-runner.js fillbars-config.json office-export.js office-templates.js
popup.html popup.js print.css print.html print.js transfusion.css transfusion.html transfusion.js
medical-forms.html medical-forms.css medical-forms.js medical-templates.js oncology-templates.js oncology-print-layouts.js histology-template.js histology-print-layout.js commission-templates.js commission-print-layouts.js skt-template.js consent-templates.js extra-templates.js followup-templates.js medical-print-layouts.js operation-catalog.js patient-details-adapter.js LICENSE'''.split()
RUNTIME_FILES += ['label-ocr.js', 'label-review.js']
RUNTIME_FILES += ['transfusion-register.js', 'transfusion-register.css']
RUNTIME_FILES += ['kidney-function.js', 'kidney-bars-adapter.js', 'lab-markers.js', 'lab-trends.js', 'lab-trends.css']
RUNTIME_FILES += ['clinical-tools.html', 'clinical-tools.css', 'clinical-tools.js', 'clinical-popup.js', 'clinical-tab.js']
RUNTIME_FILES += ['clinical-respiratory.js', 'clinical-surgery.js', 'clinical-medicine.js']
RUNTIME_FILES += ['clinical-diseases.js', 'clinical-glossary.js', 'clinical-history.js']
RUNTIME_FILES += ['cec-reminders.js', 'cec-reminders.css']
RUNTIME_FILES += ['discharge.js', 'discharge-popup.js']
RUNTIME_FILES += ['patient-metrics.js', 'patient-metrics-bridge.js', 'semd-diary.js']
DEPARTMENT_FILES = (
    'transfusion-journal.js',
    'temperature.html', 'temperature.css', 'temperature.js', 'temperature-core.js',
    'temperature-background.js', 'temperature-bars.js', 'temperature-bridge.js',
    'patient-movement.html', 'patient-movement.css', 'patient-movement.js',
    'patient-movement-core.js', 'patient-movement-form.js',
)
DEPARTMENT_IMPORT = b"importScripts('temperature-core.js', 'patient-movement-core.js', 'temperature-background.js');"


class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = []

    def handle_starttag(self, tag, attrs):
        self.values.extend(value for key, value in attrs if key in ('src', 'href') and value)


def validate(files, full):
    manifest = json.loads(files['manifest.json'])
    assert ('nativeMessaging' in manifest['permissions']) == full
    assert (b'transfusion-journal.js' in files['transfusion.html']) == full
    assert (b'department-journal:start' in files['popup.js']) == full
    assert (('Отделение' if full else 'Магазин') + '</small>') in files['popup.html'].decode('utf-8')
    if not full:
        for data in files.values():
            assert not any(token in data for token in (b'transfusion-add', b'transfusion-list', b'initTransfusionJournal', b'transfusion-pending:'))
    assert set(files).intersection(DEPARTMENT_FILES) == (set(DEPARTMENT_FILES) if full else set())
    assert (DEPARTMENT_IMPORT in files['background.js']) == full
    for element_id in (b'openTemperature', b'temperatureOverlayEnabled', b'temperatureOverlayStatus'):
        assert (b'id="' + element_id + b'"' in files['popup.html']) == full
    for name in ('popup.js', 'bars-adapter.js', 'fill-runner.js', 'patient-details-adapter.js'):
        match = re.search(r"const\s+(?:EXTENSION_VERSION|VERSION)\s*=\s*['\"]([^'\"]+)['\"]", files[name].decode('utf-8'))
        assert match and match[1] == manifest['version'], f'{name}: runtime version differs from manifest'
    for name, data in files.items():
        if name.endswith('.html'):
            for version in re.findall(r'\?v=([0-9.]+)', data.decode('utf-8')):
                assert version == manifest['version'], f'{name}: stale asset version {version}'
    refs = set(manifest.get('icons', {}).values())
    refs.update(manifest['action']['default_icon'].values())
    refs.update((manifest['background']['service_worker'], manifest['action']['default_popup']))
    for ref in refs:
        assert ref in files, f'Missing exact manifest asset: {ref}'
    for name, data in files.items():
        if not name.endswith(('.html', '.css')):
            continue
        text = data.decode('utf-8')
        values = []
        if name.endswith('.html'):
            parser = References()
            parser.feed(text)
            values.extend(parser.values)
        values.extend(value.strip().strip('\"\'') for value in re.findall(r'url\(\s*([^)]*?)\s*\)', text))
        for value in values:
            ref = urlsplit(value)
            if ref.scheme or ref.netloc or not ref.path:
                continue
            asset = (Path(name).parent / unquote(ref.path)).as_posix().removeprefix('./')
            assert asset in files, f'{name}: missing local asset {asset}'
    assert 'card-preview-host.js' not in files['diaries.js'].decode('utf-8')


def build(destination, *, full=False):
    runtime = [*RUNTIME_FILES, *DEPARTMENT_FILES] if full else RUNTIME_FILES
    files = {name: (ROOT / name).read_bytes() for name in runtime}
    for directory in ('images', 'icons', 'vendor/label'):
        for p in (ROOT / directory).rglob('*'):
            if p.is_file():
                files[p.relative_to(ROOT).as_posix()] = p.read_bytes()
    # The preview host is test-only.
    script = files['diaries.js'].decode('utf-8')
    preview = "    if (params.has('preview') && ['127.0.0.1', 'localhost'].includes(location.hostname)) await import('./tests/card-preview-host.js');"
    assert script.count(preview) == 1, 'Preview bootstrap changed; review packaging'
    files['diaries.js'] = script.replace(preview, '').encode('utf-8')
    manifest = json.loads(files['manifest.json'])
    if not full:
        manifest['permissions'].remove('nativeMessaging')
        for name in ('popup.js', 'transfusion.html', 'label-review.js'):
            files[name], count = re.subn(
                rb'(?m)^[ \t]*(?://|<!--) department-journal:start.*?department-journal:end(?: -->)?\r?\n',
                b'', files[name], flags=re.DOTALL)
            assert count == (2 if name == 'popup.js' else 1)
        files['transfusion.js'] = files['transfusion.js'].replace(b'globalScope.initTransfusionJournal?.(payload);', b'')
        popup, blocks = re.subn(
            rb'[ \t]*<!-- native-temperature:start -->.*?<!-- native-temperature:end -->\r?\n',
            b'', files['popup.html'], flags=re.DOTALL,
        )
        assert blocks == 2, 'Temperature UI markers changed; review packaging'
        files['popup.html'] = popup.replace('id="edition">Отделение'.encode(), 'id="edition">Магазин'.encode())
        assert files['background.js'].count(DEPARTMENT_IMPORT) == 1, 'Temperature import changed; review packaging'
        files['background.js'] = files['background.js'].replace(DEPARTMENT_IMPORT, b'')
    # Match the icon already used by the extension action if no standalone icon is configured.
    if not full or not manifest.get('icons'):
        if not manifest.get('icons'):
            manifest['icons'] = {'128': manifest['action']['default_icon']['128']}
        files['manifest.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    validate(files, full)
    destination = Path(destination).resolve()
    with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(files.items()):
            archive.writestr(name, data)
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None
        unpacked = {name: archive.read(name) for name in archive.namelist()}
        assert unpacked == files
        validate(unpacked, full)
    print(json.dumps({'archive': str(destination), 'version': manifest['version'], 'files': len(files),
                      'bytes': destination.stat().st_size, 'sha256': hashlib.sha256(destination.read_bytes()).hexdigest()}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path, help='New ZIP path (existing files are not overwritten)')
    parser.add_argument('--full', action='store_true', help='Include native messaging and departmental tools')
    options = parser.parse_args()
    build(options.destination, full=options.full)
