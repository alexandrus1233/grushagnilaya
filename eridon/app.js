import { amounts, currency, decimalParts } from './formulas.js'
import { cloudEnabled, firebaseConfig } from './firebase-config.js'
import { connectCloudArchive } from './archive-cloud.js'
import { buildWord, loadWordTemplates } from './word-documents.js'

const icon = window.tripIcon
const root = document.querySelector('[data-trip-workspace]')
const get = id => root.querySelector(`#trip-${id}`)
const form = get('form')
const route = get('route-points')
const hiddenPoints = window.createHiddenTripSuggestions('trip-documents-tantsiura-hidden-points-v1', window.normalizeTripAddress)
const refreshDistance = window.installTripDistance({
  route,
  inputSelector: 'input',
  status: get('distance-status'),
  button: get('distance-action'),
  kmField: form.elements.km,
  upliftButton: get('mileage-uplift'),
  mapSection: get('route-map'),
})
const archive = get('archive')
const tabs = [...root.querySelectorAll('[data-document]')]
const exportButton = get('export-word')
const printButton = get('print')
const printFrame = document.getElementById('trip-print-frame')
const previewFrame = get('preview-frame')
const previewStatus = get('preview-loading')
const suggestionLabels = {
  car: 'Попередні автомобілі',
  price: 'Попередні тарифи',
  point: 'Попередні точки маршруту',
}
const pointLimit = 12
const fileNames = { act: 'Акт', invoice: 'Рахунок' }
const fileAccusatives = { act: 'акт', invoice: 'рахунок' }

let activeDocument = 'act'
let selectedId = null
let selectedRevision = null
let previewTimer
let previewVersion = 0
let pendingExport = false
let templates
let templateLoadFailed = false
let cloud
let cloudRecords = []
let cloudReady = false
let archiveBusy = false

for (const slot of root.querySelectorAll('[data-icon]')) {
  slot.innerHTML = icon(slot.dataset.icon)
}

function setStatus(element, text = '', error = false) {
  element.textContent = text
  element.dataset.error = String(error)
}

function getData() {
  const fields = new FormData(form)
  return {
    number: fields.get('number').trim(),
    date: fields.get('date'),
    car: fields.get('car').trim(),
    points: [...route.querySelectorAll('input')].map(input => input.value.trim()).filter(Boolean),
    km: fields.get('km').trim(),
    price: fields.get('price').trim(),
  }
}

function suggestionValue(group, raw) {
  const value = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
  if (group === 'point') return value.replace(/^:\s*/, '')
  if (group !== 'price') return value
  const price = decimalParts(value, 2)
  if (!price) return ''
  const cents = price.units * 100n / price.scale
  return `${cents / 100n},${String(cents % 100n).padStart(2, '0')}`
}

function installSuggestions(input, group) {
  const normalize = {
    point: window.normalizeTripAddress,
    price: value => value.trim().replace('.', ','),
  }
  window.installTripSuggestions(input, {
    label: suggestionLabels[group],
    getValues() {
      const values = readRecords().flatMap(({ data }) => group === 'point' ? data.points : [data[group]])
        .map(value => suggestionValue(group, value))
      return group === 'point' ? values.filter(hiddenPoints.isVisible) : values
    },
    onRemove: group === 'point' ? hiddenPoints.hide : undefined,
    normalize: normalize[group],
  })
}

function updateRouteLabels() {
  const rows = [...route.children]
  rows.forEach((row, index) => {
    const input = row.querySelector('input')
    const remove = row.querySelector('.trip-remove')
    const label = index === 0 ? 'Пункт відправлення' : index === rows.length - 1 ? 'Пункт призначення' : `Проміжна точка ${index}`
    input.placeholder = label
    input.setAttribute('aria-label', label)
    input.required = index === 0
    remove.setAttribute('aria-label', `Видалити точку ${index + 1}`)
    remove.disabled = rows.length <= 1
  })
  get('add-point').disabled = rows.length >= pointLimit
}

function addPoint(value = '', focus = false) {
  if (route.children.length >= pointLimit) return
  const row = document.createElement('div')
  row.className = 'trip-route-row'
  row.innerHTML = `<span class="trip-route-dot" aria-hidden="true"></span><div class="trip-suggest-control"><input maxlength="200"></div><button type="button" class="trip-remove"><span data-icon="x">${icon('x')}</span></button>`
  const input = row.querySelector('input')
  input.value = value
  installSuggestions(input, 'point')
  row.querySelector('.trip-remove').addEventListener('click', () => {
    const next = row.nextElementSibling || row.previousElementSibling
    row.remove()
    updateRouteLabels()
    next?.querySelector('input').focus()
    refreshDistance()
    updateForm()
  })
  route.append(row)
  updateRouteLabels()
  if (focus) input.focus()
}

function validate(data) {
  const km = form.elements.km
  const price = form.elements.price
  const number = form.elements.number
  const car = form.elements.car
  const firstPoint = route.querySelector('input')
  km.setCustomValidity(data.km && !decimalParts(data.km, 4) ? 'Введіть кілометраж до 1 000 000 км, до 4 знаків після коми.' : '')
  price.setCustomValidity(data.price && !decimalParts(data.price, 2) ? 'Введіть тариф до 1 000 000 грн/км, до 2 знаків після коми.' : '')
  number.setCustomValidity(number.value && !data.number ? 'Введіть номер документа.' : '')
  car.setCustomValidity(car.value && !data.car ? 'Вкажіть автомобіль.' : '')
  firstPoint.setCustomValidity(data.points.join(' - ').length > 700 ? 'Скоротіть опис маршруту до 700 символів.' : firstPoint.value && !firstPoint.value.trim() ? 'Вкажіть пункт відправлення.' : '')
}

function updateForm(delay = 400) {
  const data = getData()
  validate(data)
  const [net, vat, gross] = amounts(data.km, data.price)
  get('net').value = currency(net)
  get('vat').value = currency(vat)
  get('total').value = currency(gross)
  get('file-name').textContent = fileNames[activeDocument] + (data.number ? ` № ${data.number}` : '')
  setStatus(get('export-status'))
  clearTimeout(previewTimer)
  const version = ++previewVersion
  previewTimer = setTimeout(() => refreshPreview(data, version), delay)
}

function fitPreview() {
  if (previewFrame.hidden) return
  const body = previewFrame.contentDocument?.body
  const page = body?.querySelector('section.tantsiura-docx')
  if (!page) return
  body.style.zoom = Math.min(1, previewFrame.clientWidth / page.offsetWidth)
  const height = Math.ceil(body.getBoundingClientRect().height) + 2
  if (previewFrame.style.height !== `${height}px`) previewFrame.style.height = `${height}px`
}

async function refreshPreview(data, version) {
  const kind = activeDocument
  if (!templates) {
    const message = templateLoadFailed
      ? 'Не вдалося завантажити шаблони Word. Оновіть сторінку.'
      : 'Завантажуємо шаблони акта й рахунка…'
    setStatus(previewStatus, message, templateLoadFailed)
    return
  }
  const preview = previewFrame.contentDocument
  if (preview?.URL !== previewFrame.src || !preview.body) return
  if (data.points.join(' - ').length > 700) {
    previewFrame.hidden = true
    previewStatus.hidden = false
    setStatus(previewStatus, 'Скоротіть опис маршруту до 700 символів.', true)
    return
  }
  if (previewFrame.hidden) {
    previewStatus.hidden = false
    setStatus(previewStatus, 'Завантаження передперегляду…')
  }
  try {
    const documentBlob = await buildWord(templates[kind], data, true)
    if (version !== previewVersion) return
    const content = preview.createElement('div')
    const styles = preview.createElement('div')
    await window.docx.renderAsync(documentBlob, content, styles, {
      className: 'tantsiura-docx',
      useBase64URL: true,
      renderAltChunks: false,
      renderComments: false,
    })
    if (version !== previewVersion) return
    if (kind === 'act') content.querySelector('table')?.classList.add('act-approval-preview')
    preview.body.replaceChildren(styles, content)
    previewFrame.title = kind === 'act' ? 'Передперегляд акта' : 'Передперегляд рахунку'
    previewFrame.hidden = false
    previewStatus.hidden = true
    fitPreview()
  } catch (error) {
    if (version !== previewVersion) return
    previewFrame.hidden = true
    previewStatus.hidden = false
    setStatus(previewStatus, error.message || 'Не вдалося відкрити передперегляд.', true)
  }
}

function selectDocument(button) {
  const kind = button.dataset.document
  if (kind === activeDocument) return
  activeDocument = kind
  for (const tab of tabs) {
    const isActive = tab === button
    tab.setAttribute('aria-selected', String(isActive))
    tab.tabIndex = isActive ? 0 : -1
  }
  get('paper').setAttribute('aria-labelledby', button.id)
  get('paper').scrollTop = 0
  get('page-label').textContent = kind === 'act' ? 'A4' : 'Letter'
  previewFrame.hidden = true
  exportButton.setAttribute('aria-label', `Завантажити ${fileAccusatives[kind]} у Word`)
  updateForm(0)
}

async function downloadDocument() {
  if (pendingExport || !templates || !form.reportValidity()) return
  const kind = activeDocument
  const data = getData()
  const label = fileNames[kind]
  pendingExport = true
  setOutputButtons()
  setStatus(get('export-status'), `Формуємо документ «${label}»…`)
  try {
    const doc = await buildWord(templates[kind], data)
    const url = URL.createObjectURL(doc)
    const link = document.createElement('a')
    link.href = url
    const number = data.number.replace(/[<>:"/\\|?*]+/g, '-')
    link.download = `${label} № ${number}.docx`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    setStatus(get('export-status'), `${label} завантажено у форматі Word.`)
  } catch (error) {
    setStatus(get('export-status'), error.message, true)
  } finally {
    pendingExport = false
    setOutputButtons()
  }
}

function setOutputButtons() {
  exportButton.disabled = printButton.disabled = !templates || pendingExport
}

async function printDocuments() {
  if (pendingExport || !templates || !form.reportValidity()) return
  pendingExport = true
  setOutputButtons()
  setStatus(get('export-status'), 'Готуємо два акти й рахунок до друку…')
  try {
    const doc = printFrame.contentDocument
    if (doc?.URL !== printFrame.src || !doc.body) throw new Error('Перегляд для друку ще завантажується.')
    const data = getData()
    const [actBlob, invoiceBlob] = await Promise.all([
      buildWord(templates.act, data),
      buildWord(templates.invoice, data),
    ])
    const styles = doc.createElement('div')
    const act = doc.createElement('div')
    const invoice = doc.createElement('div')
    act.className = 'trip-print-document'
    invoice.className = 'trip-print-document'
    const options = { useBase64URL: true, renderAltChunks: false, renderComments: false }
    const invoiceStyles = doc.createElement('div')
    styles.hidden = invoiceStyles.hidden = true
    await Promise.all([
      window.docx.renderAsync(actBlob, act, styles, { ...options, className: 'trip-print-act' }),
      window.docx.renderAsync(invoiceBlob, invoice, invoiceStyles, { ...options, className: 'trip-print-invoice' }),
    ])
    act.querySelector('table')?.classList.add('act-approval-preview')
    doc.body.className = 'trip-print-mode'
    doc.body.replaceChildren(styles, invoiceStyles, act, act.cloneNode(true), invoice)
    await doc.fonts.ready
    printFrame.contentWindow.focus()
    printFrame.contentWindow.print()
    setStatus(get('export-status'))
  } catch (error) {
    setStatus(get('export-status'), error.message || 'Не вдалося підготувати документи до друку.', true)
  } finally {
    pendingExport = false
    setOutputButtons()
  }
}

function readRecords() {
  return cloudRecords
}

function updateArchiveControls() {
  const ready = Boolean(cloud && cloudReady)
  get('save').disabled = !ready || archiveBusy
  get('new').disabled = archiveBusy
}

function archiveError() {
  if (!cloudReady || !cloud) return 'Хмарний архів недоступний. Спробуйте після підключення.'
  return ''
}

async function deleteRecord(record) {
  if (archiveBusy) return
  const unavailable = archiveError()
  if (unavailable) {
    setStatus(get('save-status'), unavailable, true)
    return
  }
  const { number, tripNum } = record.data
  const label = tripNum ? `рейс № ${tripNum} (документи № ${number})` : `рейс № ${number}`
  if (!window.confirm(`Видалити ${label} з архіву?`)) return
  archiveBusy = true
  updateArchiveControls()
  try {
    await cloud.remove(record.id, record.revision)
    if (selectedId === record.id) {
      selectedId = null
      selectedRevision = null
      get('title').textContent = 'Новий рейс'
    }
    renderRecords()
  } catch (error) {
    setStatus(get('save-status'), cloudError(error, 'Не вдалося видалити рейс.'), true)
  } finally {
    archiveBusy = false
    updateArchiveControls()
  }
}

function renderRecords() {
  const records = readRecords()
  const query = get('search').value.trim().toLocaleLowerCase('uk-UA')
  const list = get('records')
  list.replaceChildren()
  get('count').textContent = records.length
  const matches = records.filter(({ data }) => [data.number, data.tripNum, data.car, ...data.points].join(' ').toLocaleLowerCase('uk-UA').includes(query))
  get('archive-empty').hidden = matches.length > 0
  const empty = !cloudReady ? 'Очікування зв’язку з Firestore'
    : query ? 'Нічого не знайдено' : 'Архів поки порожній'
  get('archive-empty').querySelector('p').textContent = empty
  updateArchiveControls()
  for (const record of matches) {
    const li = document.createElement('li')
    const open = document.createElement('button')
    const remove = document.createElement('button')
    const number = document.createElement('strong')
    const description = document.createElement('span')
    open.type = remove.type = 'button'
    open.className = 'trip-record-open'
    open.setAttribute('aria-current', String(record.id === selectedId))
    number.textContent = `Рейс № ${record.data.tripNum || record.data.number}`
    description.textContent = record.data.points.join(' – ')
    open.append(number)
    if (record.data.tripNum) {
      const documents = document.createElement('span')
      documents.textContent = `Акт і рахунок № ${record.data.number}`
      open.append(documents)
    }
    open.append(description)
    open.addEventListener('click', () => loadRecord(record))
    remove.className = 'trip-record-delete'
    remove.setAttribute('aria-label', `Видалити рейс № ${record.data.tripNum || record.data.number}`)
    remove.innerHTML = `<span data-icon="x">${icon('x')}</span>`
    remove.addEventListener('click', () => deleteRecord(record))
    li.append(open, remove)
    list.append(li)
  }
}

function loadRecord(record) {
  selectedId = record.id
  selectedRevision = record.revision ?? null
  const data = record.data
  for (const name of ['number', 'tripNum', 'date', 'car', 'km', 'price']) form.elements[name].value = data[name] || ''
  route.replaceChildren()
  const points = [...data.points]
  while (points.length < 2) points.push('')
  for (const point of points) addPoint(point)
  refreshDistance({ archived: true })
  get('title').textContent = `Рейс № ${data.tripNum || data.number}`
  setStatus(get('save-status'))
  updateForm(0)
  renderRecords()
  get('title').focus()
}

function newRecord(focus = false) {
  selectedId = null
  selectedRevision = null
  form.reset()
  const now = new Date()
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  form.elements.date.value = today
  route.replaceChildren()
  addPoint()
  addPoint()
  refreshDistance()
  get('title').textContent = 'Новий рейс'
  setStatus(get('save-status'))
  updateForm(0)
  renderRecords()
  if (focus) form.elements.number.focus()
}

form.addEventListener('input', event => {
  setStatus(get('save-status'))
  if (event.target !== form.elements.tripNum) updateForm()
})
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (archiveBusy) return
  const unavailable = archiveError()
  if (unavailable) {
    setStatus(get('save-status'), unavailable, true)
    return
  }
  const data = getData()
  const tripNum = form.elements.tripNum.value.trim()
  if (tripNum) data.tripNum = tripNum
  const currentId = selectedId
  archiveBusy = true
  updateArchiveControls()
  try {
    const record = await cloud.save(currentId, selectedRevision, data)
    if (!currentId) hiddenPoints.restore(data.points)
    if (selectedId !== currentId) return
    selectedId = record.id
    selectedRevision = record.revision
    get('title').textContent = `Рейс № ${tripNum || data.number}`
    setStatus(get('save-status'), 'Рейс збережено у Firebase.')
    renderRecords()
  } catch (error) {
    setStatus(get('save-status'), cloudError(error, 'Не вдалося зберегти рейс у Firebase.'), true)
  } finally {
    archiveBusy = false
    updateArchiveControls()
  }
})
get('add-point').addEventListener('click', () => {
  addPoint('', true)
  updateForm()
})
get('new').addEventListener('click', () => newRecord(true))
get('search').addEventListener('input', renderRecords)

function cloudError(error, fallback) {
  return error?.code ? fallback : error?.message || fallback
}

async function setupCloud() {
  const status = document.getElementById('trip-cloud-status')
  try {
    cloud = await connectCloudArchive(firebaseConfig, (records, ready, error) => {
      cloudRecords = records
      cloudReady = ready
      status.dataset.state = error ? 'error' : ready ? 'ready' : 'loading'
      status.textContent = error || (ready ? 'Firestore підключено' : 'Очікування зв’язку з Firestore')
      renderRecords()
    })
    updateArchiveControls()
  } catch {
    status.dataset.state = 'error'
    status.textContent = 'Firestore недоступний'
    renderRecords()
  }
}

exportButton.addEventListener('click', downloadDocument)
printButton.addEventListener('click', printDocuments)
previewFrame.addEventListener('load', () => updateForm(0))
new ResizeObserver(fitPreview).observe(get('paper'))
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectDocument(tab))
  tab.addEventListener('keydown', event => {
    const destination = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key]
    if (destination === undefined) return
    event.preventDefault()
    tabs[destination].focus()
    selectDocument(tabs[destination])
  })
}
if (matchMedia('(max-width: 880px)').matches) archive.open = false
installSuggestions(form.elements.car, 'car')
installSuggestions(form.elements.price, 'price')
newRecord()
loadWordTemplates().then(defaults => {
  templates = defaults
  setOutputButtons()
  updateForm(0)
}).catch(() => {
  templateLoadFailed = true
  updateForm(0)
})
if (cloudEnabled) setupCloud()
else {
  document.getElementById('trip-cloud-status').textContent = 'Firestore вимкнено для тесту'
}
