import { wordValues } from './word-values.js'

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const mainPart = 'word/document.xml'
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const token = /\{\{([a-zA-Z-]+)\}\}/g

async function loadTemplate(buffer) {
  const zip = await window.JSZip.loadAsync(buffer)
  const part = zip.file(mainPart)
  if (!part || zip.file('word/vbaProject.bin')) {
    throw new Error('Очікується шаблон Word у форматі DOCX.')
  }
  const xml = new DOMParser().parseFromString(await part.async('text'), 'application/xml')
  if (xml.documentElement.namespaceURI !== namespace || xml.documentElement.localName !== 'document') {
    throw new Error('Не вдалося відкрити шаблон Word.')
  }
  const fields = [...xml.getElementsByTagNameNS(namespace, 't')]
  return { zip, xml, fields }
}

export async function loadWordTemplates() {
  const entries = await Promise.all(['act', 'invoice'].map(async kind => {
    const url = new URL(`./templates/${kind}.docx`, import.meta.url)
    const response = await fetch(url)
    if (!response.ok) throw new Error('Шаблони Word недоступні.')
    const buffer = await response.arrayBuffer()
    await loadTemplate(buffer)
    return [kind, buffer]
  }))
  return Object.fromEntries(entries)
}

export async function buildWord(buffer, data, preview = false) {
  return fillWordTemplate(buffer, wordValues(data, preview))
}

export async function fillWordTemplate(buffer, values) {
  const { zip, xml, fields } = await loadTemplate(buffer)
  for (const field of fields) {
    const text = field.textContent.replace(token, (_match, name) => {
      if (!Object.hasOwn(values, name)) throw new Error(`Невідоме поле в шаблоні Word: ${name}.`)
      return values[name]
    })
    // Keep multiline carrier details in the same Word run with explicit line breaks.
    const [first, ...rest] = text.split(/\r\n?|\n/)
    field.textContent = first
    let last = field
    for (const line of rest) {
      const next = field.cloneNode(false)
      next.textContent = line
      last.after(xml.createElementNS(namespace, 'w:br'), next)
      last = next
    }
  }
  zip.file(mainPart, new XMLSerializer().serializeToString(xml))
  return zip.generateAsync({ type: 'blob', mimeType: mime, compression: 'DEFLATE' })
}
