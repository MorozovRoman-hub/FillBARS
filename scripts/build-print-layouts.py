"""Package safe, source-derived Word HTML for browser preview and printing.

Input HTML is produced from the *blank* runtime DOCX templates with Word's
Filtered HTML export. It is only a build artifact: runtime does not use Word.
"""
import base64
import json
import mimetypes
import re
from pathlib import Path
from zipfile import ZipFile

from lxml import etree, html as html_parser

ROOT = Path(__file__).resolve().parents[1]
REFS = ROOT / 'tests' / 'artifacts' / 'new-form-refs-518'
NS = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
SOURCE_FILES = {
    'operationConsent': 'consent-templates.js',
    'anesthesiaConsent': 'consent-templates.js',
    'colonoscopyConsent': 'extra-templates.js',
    'bronchoscopyConsent': 'extra-templates.js',
    'gastroscopyConsent': 'extra-templates.js',
    'thrombolysisConsent': 'extra-templates.js',
    'operationProtocol': 'extra-templates.js',
    'workInjury315': 'followup-templates.js',
    'workInjury316': 'followup-templates.js',
    'epidemicInvestigation': 'followup-templates.js',
}
PAGES = {
    'operationConsent': 2, 'anesthesiaConsent': 2,
    'colonoscopyConsent': 1, 'bronchoscopyConsent': 1,
    'gastroscopyConsent': 1, 'thrombolysisConsent': 2,
    'operationProtocol': 2, 'workInjury315': 1,
    'workInjury316': 1, 'epidemicInvestigation': 8,
}


def templates_for(script):
    value = (ROOT / script).read_text(encoding='utf-8')
    return json.loads(value[value.index('{'):value.rindex('}')+1])


def page_margins(template):
    part = next(entry for entry in template['entries'] if entry['name'] == 'word/document.xml')
    root = etree.fromstring(base64.b64decode(part['data']))
    section = root.xpath('//w:sectPr', namespaces=NS)[-1]
    margins = section.find('w:pgMar', NS)
    def mm(name): return round(int(margins.get('{'+NS['w']+'}'+name))*25.4/1440, 2)
    return {name:mm(name) for name in ['top','right','bottom','left']}


def embed_images(html, stem):
    pattern = re.compile(r'\bsrc=(?:"([^"]+)"|\'([^\']+)\')', re.I)
    def replacement(match):
        source = match.group(1) or match.group(2)
        path = (REFS / source.replace('/', '\\')).resolve()
        assert path.is_relative_to(REFS.resolve()) and path.is_file(), source
        mime = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
        assert mime in ('image/png','image/gif','image/jpeg')
        return 'src="data:'+mime+';base64,'+base64.b64encode(path.read_bytes()).decode('ascii')+'"'
    return pattern.sub(replacement, html)


def reflow_operation_consent(html):
    """Reflow the source's typewriter lines into full-width A4 paragraphs."""
    document = html_parser.fromstring(html)
    section = document.xpath('//div[@class="WordSection1"]')[0]
    lines = section.findall('pre')
    assert len(lines) == 131
    assert 'ПРИМЕЧАНИЕ' in lines[88].text_content()
    for child in list(section):
        section.remove(child)

    def paragraph(parent, start, end=None, css=''):
        p = etree.SubElement(parent, 'p', {'class': css})
        for index in range(start, (end if end is not None else start) + 1):
            line = lines[index]
            # Keep all text and editable spans; remove only typewriter layout.
            fragment = html_parser.fromstring(etree.tostring(line, encoding='unicode'))
            for node in fragment.iter():
                if node.text:
                    node.text = re.sub(r'\s+', ' ', node.text.replace('│', ''))
                if node.tail:
                    node.tail = re.sub(r'\s+', ' ', node.tail.replace('│', ''))
            wrapper = etree.SubElement(p, 'span')
            wrapper.text = fragment.text
            for child in list(fragment):
                wrapper.append(child)
            wrapper.tail = ' '
        return p

    def writing_line(parent):
        etree.SubElement(parent, 'p', {'class': 'writing-line'})

    def signatures(start):
        block = etree.SubElement(section, 'div', {'class': 'signatures'})
        paragraph(block, start, start + 1)
        paragraph(block, start + 3)
        paragraph(block, start + 4)
        paragraph(block, start + 5, css='hint')

    paragraph(section, 0, css='center')
    paragraph(section, 1, css='center')
    paragraph(section, 4, 6, 'consent-title')
    paragraph(section, 8)
    paragraph(section, 9, css='hint')
    paragraph(section, 10)
    writing_line(section)
    representative = etree.SubElement(section, 'div', {'class': 'representative'})
    paragraph(representative, 14, 15)
    paragraph(representative, 16)
    paragraph(representative, 17, 19)
    paragraph(representative, 20, 21, 'hint')
    paragraph(section, 24, 25)
    paragraph(section, 26, css='hint')
    writing_line(section)
    paragraph(section, 28)
    paragraph(section, 29)
    writing_line(section)
    writing_line(section)
    paragraph(section, 32, css='hint')
    paragraph(section, 33, 36)
    for start, end in [(37,40),(41,45),(46,49),(50,62),(63,65),(66,69),(70,73),(74,76)]:
        paragraph(section, start, end)
    writing_line(section)
    writing_line(section)
    signatures(81)
    paragraph(section, 88, css='notes-title')
    for start, end in [(89,97),(98,103),(104,110)]:
        paragraph(section, start, end)
    paragraph(section, 112)
    additional = etree.SubElement(section, 'p', {'class': 'additional-information'})
    additional.text = '{{additionalInformation}}'
    for _ in range(2):
        writing_line(section)
    signatures(118)
    paragraph(section, 125)
    for index in range(126,129):
        paragraph(section, index)
    paragraph(section, 130)
    # The source's dashes are an ASCII signature-box decoration, not wording.
    for node in section.iter():
        if node.text:
            node.text = node.text.replace('----', '')
        if node.tail:
            node.tail = node.tail.replace('----', '')
    return etree.tostring(document, encoding='unicode', method='html')


def clean_word_html(kind, template):
    path = REFS / f'blank-{kind}.html'
    html = path.read_bytes().decode('cp1251')
    assert not re.search(r'<script\b|\bon\w+\s*=', html, re.I), kind
    html = embed_images(html, f'blank-{kind}')
    html = re.sub(r'<a\b[^>]*>', '<span>', html, flags=re.I).replace('</a>', '</span>')
    if kind == 'epidemicInvestigation':
        # Word starts section 9 on the eighth page; Chromium otherwise pulls it
        # up behind the preceding table and silently shortens this long form.
        marker = html.find('9.&nbsp;Заключение')
        assert marker > 0
        table = html.rfind('<table', 0, marker)
        assert table > 0
        html = html[:table] + '<div style="break-before:page;page-break-before:always"></div>' + html[table:]
    references = re.findall(r'\b(?:src|href)\s*=\s*[\'\"]([^\'\"]+)[\'\"]', html, re.I)
    assert all(reference.startswith('data:') for reference in references), (kind, references)
    html = re.sub(r'charset=windows-1251', 'charset=utf-8', html, flags=re.I)
    if kind == 'operationConsent':
        html = reflow_operation_consent(html)
    fields = set(template['fields'])
    seen = set(re.findall(r'\{\{(\w+)\}\}', html))
    assert seen == fields, (kind, sorted(seen ^ fields))
    html = re.sub(r'\{\{(\w+)\}\}', r'<span data-fillbars-field="\1">{{\1}}</span>', html)
    margins = page_margins(template)
    browser_margins = dict(margins)
    if kind == 'operationConsent':
        browser_margins = dict.fromkeys(browser_margins, 15)
    if kind == 'operationProtocol':
        # The source is just over one sheet in Chromium. Keep a comfortable
        # outer margin and scale the complete Word table uniformly instead of
        # changing individual cell fonts or letting its final rows orphan.
        browser_margins['top'] = 12
        browser_margins['bottom'] = 10
    if kind == 'anesthesiaConsent':
        # Chromium's row fragmentation pushes the source-page footer into its
        # own sheet at the original 10 mm bottom margin.
        browser_margins['bottom'] = 2
    # Keep the source text width, but center the printable block on A4.
    horizontal = round((browser_margins['left'] + browser_margins['right']) / 2, 2)
    browser_margins['left'] = browser_margins['right'] = horizontal
    padding = ' '.join(f'{browser_margins[name]}mm' for name in ['top','right','bottom','left'])
    extra = (
        '<style id="fillbars-print-style">'
        '@page{size:A4;margin:'+padding+'}'
        'html,body{padding:0;margin:0;background:white}'
        'div.WordSection1{box-sizing:border-box}'
        '@media screen{html{background:#e9eeeb}div.WordSection1{'
        'width:210mm;min-height:297mm;margin:0 auto 12mm;padding:'+padding+';'
        'background:white;box-shadow:0 3px 15px #0002}}'
        '@media print{div.WordSection1{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}'
        'img{-webkit-print-color-adjust:exact;print-color-adjust:exact}}'
        + ('@page WordSection1{size:A4;margin:'+padding+'}'
           'div.WordSection1{font:11pt/1.1 "Times New Roman",serif;overflow-wrap:anywhere}'
           'div.WordSection1 p{margin:0 0 3pt;text-align:justify}'
           'div.WordSection1 .center,div.WordSection1 .hint{text-align:center}'
           'div.WordSection1 .hint{font-size:10pt;margin-bottom:6pt}'
           'div.WordSection1 .consent-title{text-align:center;font-weight:bold;margin:12pt 0}'
           'div.WordSection1 .representative{border:1px solid;padding:6pt;margin:8pt 0}'
           'div.WordSection1 .writing-line{height:12pt;border-bottom:1px solid;margin-bottom:3pt}'
           'div.WordSection1 .signatures{break-inside:avoid;margin:12pt 0}'
           'div.WordSection1 .notes-title{break-after:avoid;font-weight:bold;margin-top:12pt}'
           if kind == 'operationConsent' else '')
        + ('@media print{div.WordSection1{zoom:.95;width:105.263158%;margin-left:4mm}'
           'table.MsoNormalTable{transform:translateX(6mm)}'
           'table.MsoNormalTable:first-of-type{width:624px!important}}' if kind == 'operationProtocol' else '')
        +
        '[data-fillbars-field]{font-weight:700}'
        '[data-fillbars-field="operationDescription"]{font-weight:normal;white-space:pre-wrap}'
        '[data-fillbars-field="additionalInformation"]{font-weight:normal;white-space:pre-wrap}'
        + '</style>'
    )
    html = html.replace('</head>', extra+'</head>', 1)
    assert '<div class=WordSection1>' in html or '<div class="WordSection1">' in html, kind
    return {'html': html, 'pages': PAGES[kind], 'margins': margins}


def main():
    cache = {script: templates_for(script) for script in set(SOURCE_FILES.values())}
    layouts = {kind: clean_word_html(kind, cache[script][kind]) for kind, script in SOURCE_FILES.items()}
    output = ROOT / 'medical-print-layouts.js'
    output.write_text('globalThis.__FillBARSMedicalPrintLayouts__ = '+json.dumps(layouts, ensure_ascii=False)+';\n',encoding='utf-8')
    print(json.dumps({'output':str(output),'forms':list(layouts),'size':output.stat().st_size},ensure_ascii=False))


if __name__ == '__main__': main()
