// Pure OOXML helper: no DOM/editor imports, safe for Node and host contract tests.
export async function docxBodyOoxml(bytes) {
  const {unzipSync, strFromU8} = await import('fflate')
  const zip = unzipSync(bytes)
  const doc = strFromU8(zip['word/document.xml'])
  const m = /<w:body>([\s\S]*)<\/w:body>/.exec(doc)
  if (!m) throw Error('DOCX 缺少 body')
  return '<w:wordDocument xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">' + m[1] + '</w:wordDocument>'
}
