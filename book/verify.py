# 导出真实性深度检查（bundled Python：python-docx + lxml）+ 第 2 章代码块真实运行。
# 用法：python book/verify.py   （先运行 node book/export.mjs）
import io, json, re, sys, zipfile, contextlib
from pathlib import Path
from lxml import etree

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "book" / "out"
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M = "http://schemas.openxmlformats.org/officeDocument/2006/math"
XHTML = "http://www.w3.org/1999/xhtml"
MATHML = "http://www.w3.org/1998/Math/MathML"
results = {"checks": [], "codeRuns": []}

def check(name, cond, detail=""):
    results["checks"].append({"name": name, "pass": bool(cond), "detail": detail})
    print(("PASS " if cond else "FAIL ") + name + (" | " + detail if detail else ""))

def xml_ok(data):
    try:
        etree.fromstring(data)
        return True
    except etree.XMLSyntaxError:
        return False

KEY_TEXTS = ["np.arange", "np.finfo", "行主序", "HBM", "65504", "bfloat16", "计算图", "算术强度"]

for key in ["aiinfra-dev-sample", "ch02-dev-sample"]:
    # ---------- DOCX ----------
    docx_path = OUT / f"{key}.docx"
    with zipfile.ZipFile(docx_path) as z:
        names = z.namelist()
        bad = [n for n in names if n.endswith(".xml") or n.endswith(".rels")]
        malformed = [n for n in bad if not xml_ok(z.read(n))]
        check(f"{key}.docx 全部 XML 部件良构", not malformed, f"{len(bad)} 个部件" + (f"，坏：{malformed}" if malformed else ""))
        doc = etree.fromstring(z.read("word/document.xml"))
        omml = len(doc.findall(f".//{{{M}}}oMath"))
        tbls = len(doc.findall(f".//{{{W}}}tbl"))
        text = "".join(doc.xpath("//w:t/text() | //m:t/text()", namespaces={"w": W, "m": M}))
        missing = [t for t in KEY_TEXTS if t not in text]
        check(f"{key}.docx 关键文本齐全", not missing, f"OMML {omml}，表格 {tbls}，缺失 {missing}" if missing else f"OMML {omml}，表格 {tbls}")
        check(f"{key}.docx 含公式与代码", omml > 0 and "np.arange" in text and "for i in range" in text)
    try:
        import docx
        d = docx.Document(str(docx_path))
        check(f"{key}.docx python-docx 可打开", True, f"段落 {len(d.paragraphs)}，表格 {len(d.tables)}")
    except Exception as e:
        check(f"{key}.docx python-docx 可打开", False, repr(e))

    # ---------- EPUB ----------
    epub_path = OUT / f"{key}.epub"
    with zipfile.ZipFile(epub_path) as z:
        infos = z.infolist()
        first = infos[0]
        check(f"{key}.epub mimetype 首位且未压缩",
              first.filename == "mimetype" and first.compress_type == zipfile.ZIP_STORED
              and z.read("mimetype") == b"application/epub+zip")
        container = etree.fromstring(z.read("META-INF/container.xml"))
        rootfile = container.find(".//{urn:oasis:names:tc:opendocument:xmlns:container}rootfile")
        check(f"{key}.epub container 指向 OPF", rootfile is not None and rootfile.get("full-path") == "book.opf")
        opf = etree.fromstring(z.read("book.opf"))
        ns = {"opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}
        title = opf.findtext(".//dc:title", namespaces=ns)
        spine = opf.findall(".//opf:spine/opf:itemref", ns)
        nav = opf.xpath('.//opf:item[@properties="nav"]', namespaces=ns)
        check(f"{key}.epub OPF 标题/spine/nav", bool(title) and len(spine) >= 1 and len(nav) == 1, f"title={title}")
        body = etree.fromstring(z.read("body.xhtml"))
        maths = len(body.findall(f".//{{{MATHML}}}math"))
        body_text = "".join(body.itertext())
        fallback = body_text.count("\\(")
        missing = [t for t in KEY_TEXTS if t not in body_text]
        check(f"{key}.epub 正文关键文本", not missing, f"MathML {maths}，LaTeX 回退 {fallback}" + (f"，缺失 {missing}" if missing else ""))
        malformed = [n for n in z.namelist() if (n.endswith(".xml") or n.endswith(".xhtml") or n.endswith(".opf")) and not xml_ok(z.read(n))]
        check(f"{key}.epub 全部 XML 部件良构", not malformed, str(malformed) if malformed else "")

# ---------- 第 2 章代码块真实运行 ----------
md = (ROOT / "book" / "src" / "ch02.md").read_text(encoding="utf-8")
blocks = re.findall(r"```python\n(.*?)```", md, re.S)
check("ch02 代码块数量", len(blocks) == 5, f"{len(blocks)} 个")
for i, code in enumerate(blocks, 1):
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            exec(compile(code, f"ch02-block-{i}", "exec"), {"__name__": "__main__"})
        results["codeRuns"].append({"block": i, "ok": True, "stdout": buf.getvalue()})
        check(f"ch02 代码块 {i} 运行", True, buf.getvalue().strip().replace("\n", " | ")[:160])
    except Exception as e:
        results["codeRuns"].append({"block": i, "ok": False, "error": repr(e), "stdout": buf.getvalue()})
        check(f"ch02 代码块 {i} 运行", False, repr(e))

failed = [c for c in results["checks"] if not c["pass"]]
results["summary"] = {"total": len(results["checks"]), "passed": len(results["checks"]) - len(failed), "failed": len(failed)}
(OUT / "verify-python.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Python 侧检查 {results['summary']['passed']}/{results['summary']['total']} 通过；详见 book/out/verify-python.json")
sys.exit(1 if failed else 0)
