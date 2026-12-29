# office/shared/verify_docx.py — 共享转换 DOCX 独立复核（bundled python-docx + lxml）。
# 用法：python verify_docx.py <manifest.json>
# manifest: [{file, title?, paragraphs_include?, tables?, math_min?, omath_tags?,
#             forbid?, headings_include?, cells_include?}]
# 校验：ZIP/OOXML 可解析、python-docx 可重开、正文/标题/表格/原生 OMath 结构、禁词。
# 输出 JSON 到 stdout：{ok, results:[{file, ok, paragraphs, tables, omaths, errors}]}
import json
import sys
import zipfile

from docx import Document
from lxml import etree

M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


def check(item):
    errors = []
    path = item['file']
    stats = {'file': path, 'ok': False, 'paragraphs': 0, 'tables': 0, 'omaths': 0}
    try:
        with zipfile.ZipFile(path) as z:
            bad = z.testzip()
            if bad:
                errors.append('zip 损坏: ' + bad)
            xml = z.read('word/document.xml')
        root = etree.fromstring(xml)  # lxml 严格解析
        doc = Document(path)  # python-docx 重开
        stats['paragraphs'] = len(doc.paragraphs)
        stats['tables'] = len(doc.tables)
        text = '\n'.join(p.text for p in doc.paragraphs)
        for t in doc.tables:
            for row in t.rows:
                for c in row.cells:
                    text += '\n' + c.text
        omaths = root.findall('.//{%s}oMath' % M)
        stats['omaths'] = len(omaths)
        for s in item.get('paragraphs_include', []):
            if s not in text:
                errors.append('正文缺少: ' + s)
        for s in item.get('headings_include', []):
            if not any(s in p.text for p in doc.paragraphs):
                errors.append('标题缺少: ' + s)
        if 'tables' in item and len(doc.tables) != item['tables']:
            errors.append('表格数 %d != 期望 %d' % (len(doc.tables), item['tables']))
        if 'math_min' in item and len(omaths) < item['math_min']:
            errors.append('OMath 数 %d < 期望 %d' % (len(omaths), item['math_min']))
        for tag in item.get('omath_tags', []):
            if not root.findall('.//{%s}%s' % (M, tag)):
                errors.append('OMath 缺少结构 m:' + tag)
        for s in item.get('forbid', []):
            if s in text or s.encode() in xml:
                errors.append('出现禁词: ' + s)
        for s in item.get('cells_include', []):
            found = any(s in c.text for t in doc.tables for row in t.rows for c in row.cells)
            if not found:
                errors.append('单元格缺少: ' + s)
        for row_spec in item.get('table_rows', []):
            # table_rows: [{table:0, row:0, cells:["甲","乙","丙"]}]
            # publish.ts 每个单元格追加一个空段落（Word 表格惯例），比较时逐段 strip 并去尾部空段。
            t = doc.tables[row_spec['table']]
            cells = []
            for c in t.rows[row_spec['row']].cells:
                parts = [p.text for p in c.paragraphs]
                while parts and not parts[-1].strip():
                    parts.pop()
                cells.append('\n'.join(parts))
            if cells != row_spec['cells']:
                errors.append('表 %d 行 %d 单元格 %r != %r' % (row_spec['table'], row_spec['row'], cells, row_spec['cells']))
    except Exception as e:
        errors.append('无法重开/解析: %r' % e)
    stats['errors'] = errors
    stats['ok'] = not errors
    return stats


def main():
    manifest = json.load(open(sys.argv[1], encoding='utf-8'))
    results = [check(i) for i in manifest]
    print(json.dumps({'ok': all(r['ok'] for r in results), 'results': results}, ensure_ascii=False))


if __name__ == '__main__':
    main()