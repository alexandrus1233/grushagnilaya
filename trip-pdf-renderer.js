import './eridon/vendor/pdf/jspdf.umd.min.js'

const fonts = new Map()

// Use the same font metrics for browser layout and for the embedded PDF text.
async function loadFont(doc, family, bold) {
  const file = 'Liberation' + family + (bold ? '-Bold.ttf' : '-Regular.ttf')
  const response = await fetch(new URL('./eridon/vendor/pdf/' + file, import.meta.url))
  if (!response.ok) throw new Error('Не вдалося завантажити шрифт ' + file)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const face = new doc.defaultView.FontFace('Trip' + family, bytes, { weight: bold ? '700' : '400' })
  doc.fonts.add(await face.load())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return { file, binary, family, style: bold ? 'bold' : 'normal' }
}

async function installFonts(pdf, pages) {
  const doc = pages[0].root.ownerDocument
  const families = new Set(pages.map(page => page.font))
  const pending = []
  for (const family of families) {
    for (const bold of [false, true]) {
      const key = family + bold
      if (!fonts.has(key)) {
        fonts.set(key, loadFont(doc, family, bold).catch(error => {
          fonts.delete(key)
          throw error
        }))
      }
      pending.push(fonts.get(key))
    }
  }
  for (const { file, binary, family, style } of await Promise.all(pending)) {
    pdf.addFileToVFS(file, binary)
    pdf.addFont(file, family, style)
  }
}

// The two print templates use plain text, ruled cells and signature lines.
// Measure on their full-size, offscreen copies, independently of preview zoom.
function drawPage(pdf, { root, font, top, bottom }) {
  const doc = root.ownerDocument
  const styleOf = element => doc.defaultView.getComputedStyle(element)
  const bounds = root.getBoundingClientRect()
  if (!bounds.height || !bounds.width) throw new Error('Порожній макет документа')
  const { pageSize } = pdf.internal
  const width = Math.max(bounds.width, root.scrollWidth)
  const height = Math.max(bounds.height, root.scrollHeight)
  const scale = Math.min(72 / 96, (pageSize.height - top - bottom) / height, (pageSize.width - 56) / width)
  const left = (pageSize.width - width * scale) / 2
  const x = px => left + (px - bounds.left) * scale
  const y = px => top + (px - bounds.top) * scale

  for (const cell of root.querySelectorAll('td, th, hr, .invoice-signature > span')) {
    const style = styleOf(cell)
    const rect = cell.getBoundingClientRect()
    const gray = style.backgroundColor.match(/^rgb\((\d+),/)
    if (gray && Number(gray[1]) < 255) {
      pdf.setFillColor(Number(gray[1])).rect(x(rect.left), y(rect.top), rect.width * scale, rect.height * scale, 'F')
    }
    for (const [edge, x1, y1, x2, y2] of [
      ['Top', rect.left, rect.top, rect.right, rect.top],
      ['Bottom', rect.left, rect.bottom, rect.right, rect.bottom],
      ['Left', rect.left, rect.top, rect.left, rect.bottom],
      ['Right', rect.right, rect.top, rect.right, rect.bottom],
    ]) {
      const thickness = parseFloat(style['border' + edge + 'Width'])
      if (!thickness) continue
      const color = parseInt(style['border' + edge + 'Color'].match(/\d+/)[0], 10)
      pdf.setDrawColor(color).setLineWidth(thickness * scale).line(x(x1), y(y1), x(x2), y(y2))
    }
  }

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = doc.createRange()
  pdf.setDrawColor(0).setTextColor(0)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim()) continue
    const style = styleOf(node.parentElement)
    const size = parseFloat(style.fontSize) * scale
    const bold = Number(style.fontWeight) >= 600
    pdf.setFont(font, bold ? 'bold' : 'normal').setFontSize(size)
    for (const { text, rect } of textRuns(node, range, style)) {
      // jsPDF silently omits missing glyphs. Never download a document with lost data.
      const face = pdf.getFont().metadata
      for (const char of text) {
        if (!face.characterToGlyph(char.codePointAt(0))) {
          throw new DOMException('Шрифт PDF не підтримує символ «' + char + '». Скористайтеся друком.', 'NotSupportedError')
        }
      }
      const baseline = y(rect.top + rect.height / 2) + size * 0.34
      const measured = pdf.getTextWidth(text)
      if (!measured) continue
      pdf.text(text, x(rect.left), baseline, { horizontalScale: rect.width * scale / measured })
      if (style.textDecorationLine.includes('underline')) {
        const line = baseline + size * 0.10
        pdf.setLineWidth(size * (bold ? 0.08 : 0.05)).line(x(rect.left), line, x(rect.right), line)
      }
    }
  }
}

// Preserve the browser's line breaks. Justified text needs an independent
// position for each word, since the browser stretches the spaces.
function* textRuns(node, range, style) {
  const text = node.data
  const justified = style.textAlign === 'justify'
  let start = 0
  while (start < text.length) {
    if (/\s/.test(text[start])) {
      start++
      continue
    }
    range.setStart(node, start)
    let end = text.length
    if (justified) {
      end = start + 1
      while (end < text.length && !/\s/.test(text[end])) end++
    }
    range.setEnd(node, end)
    if (range.getClientRects().length > 1) {
      let low = start + 1, high = end
      while (high - low > 1) {
        const mid = Math.floor((low + high) / 2)
        range.setEnd(node, mid)
        if (range.getClientRects().length > 1) high = mid
        else low = mid
      }
      end = low
    }
    let line = text.slice(start, end).trimEnd()
    range.setEnd(node, start + line.length)
    // A single letter at a wrap can include a hyphen box on the previous line.
    // Never stretch it across the bounding rectangle of both lines.
    const boxes = range.getClientRects()
    const rect = boxes[boxes.length - 1]
    if (style.whiteSpace === 'normal') line = line.replace(/\s+/g, ' ')
    line = line.replace(/[\u2010\u2011]/g, '-').replace(/[\u00ad\u200b\ufeff]/g, '').replace(/\s/g, ' ')
    if (line && rect?.width && rect.height) yield { text: line, rect }
    start = end
  }
}

export async function renderPdf(pages, title) {
  const pdf = new window.jspdf.jsPDF({
    unit: 'pt', format: pages[0].format, compress: true, putOnlyUsedFonts: true, precision: 4,
  })
  pdf.setProperties({ title })
  await installFonts(pdf, pages)
  for (const { root, font } of pages) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      el.style.setProperty('font-family', 'Trip' + font, 'important')
      el.style.setProperty('hyphens', 'none', 'important')
      el.style.setProperty('overflow-wrap', 'anywhere', 'important')
    }
  }
  for (const [index, page] of pages.entries()) {
    if (index) pdf.addPage(page.format)
    drawPage(pdf, page)
  }
  const blob = pdf.output('blob')
  if (!blob?.size) throw new Error('Порожній PDF')
  return blob
}
