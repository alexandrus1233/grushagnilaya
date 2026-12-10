import { amounts, currency, decimalParts } from './formulas.js'
import { cloudEnabled, firebaseConfig } from './firebase-config.js'
import { connectCloudArchive } from './archive-cloud.js'
import { buildWord, importWordTemplates, loadSavedTemplates, saveTemplates } from './word-documents.js'

const icons = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9m-9 4h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  folder: '<path d="M3 19V6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11z"/>',
  storage: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8m-8 4h8m-8 6h3"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m6 0v6H5V7h6"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="#eef2ff"/><path d="M9 11h6m-6 4h6"/>',
  route: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M8 5h7a3.5 3.5 0 0 1 0 7h-6a3.5 3.5 0 0 0 0 7h7"/>',
  calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M9 11h.01M15 11h.01M9 15h.01M15 15h.01M9 18h.01M15 18h.01"/>',
  save: '<path d="M4 4h13l3 3v13H4zM8 4v5h7V4m-7 16v-7h8v7"/>',
  file: '<path d="M6 3h8l4 4v14H6zm8 0v5h4M9 12h6m-6 4h6"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
}

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
}

const root = document.querySelector('[data-trip-workspace]')
const get = id => root.querySelector(`#trip-${id}`)
const form = get('form')
const route = get('route-points')
const archive = get('archive')
const tabs = [...root.querySelectorAll('[data-document]')]
const exportButton = get('export-word')
const previewFrame = get('preview-frame')
const previewStatus = get('preview-loading')
const templatePicker = get('templates-input')
const recordKey = 'trip-documents-eridon-v1'
const suggestionKey = 'trip-documents-eridon-suggestions-v1'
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
let suggestionListId = 0
const sessionSuggestions = {}
let cloud
let cloudUser = null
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
  if (group !== 'price') return value
  const price = decimalParts(value, 2)
  if (!price) return ''
  const cents = price.units * 100n / price.scale
  return `${cents / 100n},${String(cents % 100n).padStart(2, '0')}`
}

function uniqueSuggestions(group, values) {
  const seen = new Set()
  return values.map(value => suggestionValue(group, value)).filter(value => {
    const key = value.toLocaleLowerCase('uk-UA')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function readSuggestionHistory() {
  try {
    return JSON.parse(localStorage.getItem(suggestionsStorageKey()) || '{}') || {}
  } catch {
    return {}
  }
}

function suggestionsStorageKey() {
  return cloudUser ? `${suggestionKey}:${cloudUser.uid}` : suggestionKey
}

function storedSuggestions(history, group) {
  return Array.isArray(history[group]) ? history[group] : []
}

function rememberSuggestion(group, input) {
  const value = suggestionValue(group, input.value)
  if (!value) return
  const history = readSuggestionHistory()
  const values = uniqueSuggestions(group, [value, ...storedSuggestions(sessionSuggestions, group), ...storedSuggestions(history, group)])
  try {
    localStorage.setItem(suggestionsStorageKey(), JSON.stringify({ ...history, [group]: values }))
    delete sessionSuggestions[group]
  } catch {
    sessionSuggestions[group] = values
  }
}

function installSuggestions(input, group) {
  const control = input.parentElement
  const label = suggestionLabels[group]
  const toggle = document.createElement('button')
  const menu = document.createElement('div')
  const list = document.createElement('ul')
  const empty = document.createElement('p')
  let options = []
  let activeIndex = -1

  list.id = `trip-suggestions-${++suggestionListId}`
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', label)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', list.id)
  input.setAttribute('autocomplete', 'off')
  toggle.className = 'trip-suggest-toggle'
  toggle.type = 'button'
  toggle.tabIndex = -1
  toggle.innerHTML = icon('chevron')
  toggle.setAttribute('aria-label', label)
  toggle.setAttribute('aria-controls', list.id)
  menu.className = 'trip-suggest-menu'
  empty.className = 'trip-suggest-empty'
  empty.textContent = 'Попередніх значень поки немає'
  empty.setAttribute('role', 'status')
  menu.append(list, empty)
  control.append(toggle, menu)

  function setExpanded(open) {
    menu.hidden = !open
    input.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-expanded', String(open))
    activeIndex = -1
    input.removeAttribute('aria-activedescendant')
  }

  function choose(index) {
    input.value = options[index]
    rememberSuggestion(group, input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    setExpanded(false)
  }

  function show(query, showEmpty = false) {
    const previous = storedSuggestions(readSuggestionHistory(), group)
    const archived = readRecords().flatMap(({ data }) => group === 'point' ? data.points : [data[group]])
    const search = query.trim().toLocaleLowerCase('uk-UA').replace(group === 'price' ? '.' : /\s+/g, group === 'price' ? ',' : ' ')
    const matches = uniqueSuggestions(group, [...storedSuggestions(sessionSuggestions, group), ...previous, ...archived])
    options = matches.filter(value => value.toLocaleLowerCase('uk-UA').includes(search))
    list.replaceChildren()
    options.forEach((value, index) => {
      const option = document.createElement('li')
      option.id = `${list.id}-${index}`
      option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', 'false')
      option.textContent = value
      option.addEventListener('click', () => choose(index))
      list.append(option)
    })
    list.hidden = !options.length
    empty.hidden = Boolean(options.length)
    menu.scrollTop = 0
    setExpanded(Boolean(options.length) || showEmpty)
  }

  function highlight(index) {
    list.children[activeIndex]?.setAttribute('aria-selected', 'false')
    activeIndex = index
    const option = list.children[index]
    option.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', option.id)
    option.scrollIntoView({ block: 'nearest' })
  }

  setExpanded(false)
  input.addEventListener('change', () => rememberSuggestion(group, input))
  input.addEventListener('blur', () => setExpanded(false))
  input.addEventListener('click', () => show(input.value))
  input.addEventListener('input', event => {
    if (event.isTrusted && !event.isComposing) show(input.value)
  })
  input.addEventListener('keydown', event => {
    if (event.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (menu.hidden) show('', true)
      if (options.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        const from = activeIndex === -1 && step === -1 ? 0 : activeIndex
        highlight((from + step + options.length) % options.length)
      }
      event.preventDefault()
    } else if (!menu.hidden && event.key === 'Escape') {
      setExpanded(false)
      event.preventDefault()
    } else if (!menu.hidden && event.key === 'Enter' && activeIndex !== -1) {
      choose(activeIndex)
      event.preventDefault()
    }
  })
  toggle.addEventListener('pointerdown', event => event.preventDefault())
  menu.addEventListener('pointerdown', event => {
    if (event.target.closest('[role="option"]')) event.preventDefault()
  })
  toggle.addEventListener('click', () => {
    const open = menu.hidden
    input.focus()
    if (open) show('', true)
    else setExpanded(false)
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
  const maps = get('maps')
  const hasRoute = data.points.length > 1
  maps.setAttribute('aria-disabled', String(!hasRoute))
  if (hasRoute) {
    maps.href = `https://www.google.com/maps/dir/${data.points.map(encodeURIComponent).join('/')}`
  } else {
    maps.removeAttribute('href')
  }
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
    setStatus(previewStatus, 'Виберіть ZIP із шаблонами акта й рахунку.')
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
  exportButton.disabled = true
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
    exportButton.disabled = false
  }
}

async function chooseTemplates() {
  const file = templatePicker.files?.[0]
  if (!file) return
  const button = get('templates-button')
  button.disabled = true
  try {
    templates = await importWordTemplates(file)
    exportButton.disabled = pendingExport
    previewFrame.hidden = true
    updateForm(0)
    try {
      await saveTemplates(templates)
      setStatus(get('export-status'), 'Шаблони збережено в цьому браузері.')
    } catch {
      setStatus(get('export-status'), 'Шаблони доступні у цій вкладці до її закриття.')
    }
  } catch (error) {
    setStatus(get('export-status'), error.message, true)
  } finally {
    button.disabled = false
    templatePicker.value = ''
  }
}

function readRecords() {
  return cloudUser ? cloudRecords : []
}

function readLegacyTrips() {
  try {
    const records = JSON.parse(localStorage.getItem(recordKey) || '[]')
    if (!Array.isArray(records)) return []
    return records.map(record => record?.data).filter(trip =>
      typeof trip?.number === 'string' && trip.number.trim() &&
      Array.isArray(trip.points) && trip.points.every(point => typeof point === 'string')
    )
  } catch {
    return []
  }
}

function pendingLegacyTrips() {
  const normalize = number => number.trim().toLocaleLowerCase('uk-UA')
  const numbers = new Set(cloudRecords.map(record => normalize(record.data.number)))
  return readLegacyTrips().filter(trip => !numbers.has(normalize(trip.number)))
}

function updateArchiveControls() {
  const ready = Boolean(cloud && cloudUser && cloudReady)
  get('save').disabled = !ready || archiveBusy
  get('new').disabled = archiveBusy
  const transfer = get('transfer-records')
  transfer.hidden = !ready || !pendingLegacyTrips().length
  transfer.disabled = archiveBusy
  document.getElementById('trip-sign-out').disabled = archiveBusy
}

function archiveError() {
  if (!cloudUser) return 'Увійдіть, щоб працювати з хмарним архівом.'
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
  if (!window.confirm(`Видалити рейс № ${record.data.number} з архіву?`)) return
  archiveBusy = true
  updateArchiveControls()
  try {
    await cloud.remove(cloudUser.uid, record.id, record.revision)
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

async function transferLegacyTrips() {
  if (archiveBusy) return
  const unavailable = archiveError()
  if (unavailable) {
    setStatus(get('transfer-status'), unavailable, true)
    return
  }
  const user = cloudUser
  const trips = pendingLegacyTrips()
  let transferred = 0
  let skipped = 0
  let failed = 0
  archiveBusy = true
  updateArchiveControls()
  setStatus(get('transfer-status'), 'Перенесення рейсів у Firebase…')
  try {
    for (const trip of trips) {
      if (cloudUser?.uid !== user.uid) break
      try {
        await cloud.save(user.uid, null, null, trip)
        transferred++
      } catch (error) {
        if (error.cause === 'duplicate-trip') skipped++
        else failed++
      }
    }
    if (cloudUser?.uid === user.uid) {
      let result = `Перенесено рейсів: ${transferred}.`
      if (skipped) result += ` Пропущено наявних: ${skipped}.`
      if (failed) result += ` Не вдалося перенести: ${failed}. Локальні записи збережено.`
      setStatus(get('transfer-status'), result, Boolean(failed))
    }
  } finally {
    archiveBusy = false
    renderRecords()
  }
}

function renderRecords() {
  const records = readRecords()
  const query = get('search').value.trim().toLocaleLowerCase('uk-UA')
  const list = get('records')
  list.replaceChildren()
  get('count').textContent = records.length
  const matches = records.filter(({ data }) => [data.number, data.car, ...data.points].join(' ').toLocaleLowerCase('uk-UA').includes(query))
  get('archive-empty').hidden = matches.length > 0
  const empty = !cloudUser ? 'Увійдіть, щоб відкрити архів'
    : !cloudReady ? 'Очікування доступу до хмарного архіву'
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
    number.textContent = `Рейс № ${record.data.number}`
    description.textContent = record.data.points.join(' – ')
    open.append(number, description)
    open.addEventListener('click', () => loadRecord(record))
    remove.className = 'trip-record-delete'
    remove.setAttribute('aria-label', `Видалити рейс № ${record.data.number}`)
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
  for (const name of ['number', 'date', 'car', 'km', 'price']) form.elements[name].value = data[name] || ''
  route.replaceChildren()
  const points = [...data.points]
  while (points.length < 2) points.push('')
  for (const point of points) addPoint(point)
  get('title').textContent = `Рейс № ${data.number}`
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
  get('title').textContent = 'Новий рейс'
  setStatus(get('save-status'))
  updateForm(0)
  renderRecords()
  if (focus) form.elements.number.focus()
}

form.addEventListener('input', () => {
  setStatus(get('save-status'))
  updateForm()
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
  const user = cloudUser
  const currentId = selectedId
  archiveBusy = true
  updateArchiveControls()
  try {
    const record = await cloud.save(user.uid, currentId, selectedRevision, data)
    if (cloudUser?.uid !== user.uid || selectedId !== currentId) return
    selectedId = record.id
    selectedRevision = record.revision
    get('title').textContent = `Рейс № ${data.number}`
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
get('transfer-records').addEventListener('click', transferLegacyTrips)
window.addEventListener('storage', event => {
  if (event.key === recordKey) updateArchiveControls()
})

function cloudError(error, fallback) {
  return error?.code ? fallback : error?.message || fallback
}

async function setupCloud() {
  const login = get('login')
  const logout = document.getElementById('trip-sign-out')
  const status = get('cloud-status')
  status.hidden = false
  setStatus(status, 'Підключення до Firebase…')
  try {
    cloud = await connectCloudArchive(firebaseConfig, user => {
      const previousUser = cloudUser
      cloudUser = user
      cloudReady = false
      cloudRecords = []
      login.hidden = Boolean(user)
      logout.hidden = !user
      setStatus(status, user ? 'Підключення до хмарного архіву…' : 'Увійдіть, щоб працювати з хмарним архівом.')
      if (previousUser?.uid !== user?.uid) {
        for (const group of Object.keys(sessionSuggestions)) delete sessionSuggestions[group]
        setStatus(get('transfer-status'))
      }
      if (previousUser && previousUser.uid !== user?.uid) {
        previewFrame.hidden = true
        newRecord()
      } else {
        renderRecords()
      }
    }, (records, ready, error) => {
      cloudRecords = records
      cloudReady = ready
      setStatus(status, error || (ready ? 'Хмарний архів підключено' : 'Очікування зв’язку з Firestore…'), Boolean(error))
      renderRecords()
    })
    updateArchiveControls()
  } catch {
    setStatus(status, 'Firebase недоступний. Спробуйте оновити сторінку.', true)
    return
  }
  login.addEventListener('submit', async event => {
    event.preventDefault()
    const button = login.querySelector('button')
    button.disabled = true
    try {
      await cloud.signIn(login.elements.email.value.trim(), login.elements.password.value)
      login.reset()
    } catch {
      setStatus(status, 'Не вдалося увійти. Перевірте пошту та пароль.', true)
    } finally {
      button.disabled = false
    }
  })
  logout.addEventListener('click', () => {
    cloud.signOut().catch(() => setStatus(status, 'Не вдалося вийти. Спробуйте ще раз.', true))
  })
}

exportButton.addEventListener('click', downloadDocument)
get('templates-button').addEventListener('click', () => templatePicker.click())
templatePicker.addEventListener('change', chooseTemplates)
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
loadSavedTemplates().then(saved => {
  if (templates || !saved?.act || !saved?.invoice) return
  templates = saved
  exportButton.disabled = false
  updateForm(0)
}).catch(() => {})
if (cloudEnabled) setupCloud()
else {
  get('cloud-status').hidden = false
  setStatus(get('cloud-status'), 'Хмарний архів доступний у робочій версії сайту.')
}
