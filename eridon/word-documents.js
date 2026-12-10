import { wordValues } from './word-values.js'

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const mainPart = 'word/document.xml'
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const token = /\{\{([a-zA-Z]+)\}\}/g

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

export async function importWordTemplates(file) {
  if (file.size > 12 * 1024 * 1024) throw new Error('Виберіть ZIP із шаблонами до 12 МБ.')
  let archive
  try {
    archive = await window.JSZip.loadAsync(await file.arrayBuffer())
  } catch {
    throw new Error('Виберіть ZIP-архів із шаблонами акта й рахунку.')
  }
  const templates = {}
  for (const [kind, label] of [['act', 'акта'], ['invoice', 'рахунку']]) {
    const entry = archive.file(`${kind}.docx`) || archive.file(new RegExp(`(?:^|/)templates/${kind}\\.docx$`))[0]
    if (!entry) throw new Error(`У ZIP бракує шаблону ${label} (${kind}.docx).`)
    const buffer = await entry.async('arraybuffer')
    const { fields } = await loadTemplate(buffer)
    for (const key of ['number', 'route', 'car']) {
      if (!fields.some(field => field.textContent.includes(`{{${key}}}`))) {
        throw new Error(`Використайте підготовлений ZIP із шаблоном ${label}.`)
      }
    }
    templates[kind] = buffer
  }
  return templates
}

export async function buildWord(buffer, data, preview = false) {
  const values = wordValues(data, preview)
  const { zip, xml, fields } = await loadTemplate(buffer)
  for (const field of fields) {
    field.textContent = field.textContent.replace(token, (_match, name) => {
      if (!Object.hasOwn(values, name)) throw new Error(`Невідоме поле в шаблоні Word: ${name}.`)
      return values[name]
    })
  }
  zip.file(mainPart, new XMLSerializer().serializeToString(xml))
  return zip.generateAsync({ type: 'blob', mimeType: mime, compression: 'DEFLATE' })
}

function openTemplateStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('tantsiura-word-templates-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('templates')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function templateTransaction(mode, action) {
  const db = await openTemplateStore()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('templates', mode)
      const request = action(transaction.objectStore('templates'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export function loadSavedTemplates() {
  return templateTransaction('readonly', store => store.get('documents'))
}

export function saveTemplates(templates) {
  return templateTransaction('readwrite', store => store.put(templates, 'documents'))
}
