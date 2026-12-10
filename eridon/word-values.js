import { amounts, decimalParts } from './formulas.js'

const months = 'січня лютого березня квітня травня червня липня серпня вересня жовтня листопада грудня'.split(' ')
const ones = ['', 'один', 'два', 'три', 'чотири', 'п’ять', 'шість', 'сім', 'вісім', 'дев’ять']
const teens = 'десять одинадцять дванадцять тринадцять чотирнадцять п’ятнадцять шістнадцять сімнадцять вісімнадцять дев’ятнадцять'.split(' ')
const tens = ['', '', 'двадцять', 'тридцять', 'сорок', 'п’ятдесят', 'шістдесят', 'сімдесят', 'вісімдесят', 'дев’яносто']
const hundreds = ['', 'сто', 'двісті', 'триста', 'чотириста', 'п’ятсот', 'шістсот', 'сімсот', 'вісімсот', 'дев’ятсот']
const scales = [
  ['', '', ''],
  ['тисяча', 'тисячі', 'тисяч'],
  ['мільйон', 'мільйони', 'мільйонів'],
  ['мільярд', 'мільярди', 'мільярдів'],
  ['трильйон', 'трильйони', 'трильйонів'],
]

function plural(value, forms) {
  const last = Number(value % 100n)
  if (last >= 11 && last <= 14) return forms[2]
  const digit = last % 10
  return digit === 1 ? forms[0] : digit >= 2 && digit <= 4 ? forms[1] : forms[2]
}

function numberWords(value) {
  const parts = []
  for (const [index, forms] of scales.entries()) {
    const part = value % 1000n
    value /= 1000n
    if (!part) continue
    const number = Number(part)
    const rest = number % 100
    const digit = rest % 10
    let unit = ones[digit]
    if (index < 2 && digit === 1) unit = 'одна'
    if (index < 2 && digit === 2) unit = 'дві'
    const ending = rest >= 10 && rest <= 19 ? [teens[rest - 10]] : [tens[Math.floor(rest / 10)], unit]
    parts.unshift([hundreds[Math.floor(number / 100)], ...ending, plural(part, forms)].filter(Boolean).join(' '))
  }
  const result = parts.join(' ') || 'нуль'
  return result.charAt(0).toLocaleUpperCase('uk-UA') + result.slice(1)
}

function formatDecimal(units, scale, minimum = 0, grouping = false) {
  let whole = String(units / scale)
  if (grouping) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "'")
  const places = String(scale).length - 1
  const remainder = units % scale
  const fraction = (places ? String(remainder).padStart(places, '0').replace(/0+$/, '') : '')
    .padEnd(minimum, '0')
  return fraction ? `${whole},${fraction}` : whole
}

function getDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [, year, month, day] = match
  const parsed = new Date(value + 'T00:00:00Z')
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null
  return { year, month: months[Number(month) - 1], day }
}

function safeText(value) {
  // XML character constraints apply even when form fields came from saved records.
  return Array.from(value).filter(char => {
    const code = char.codePointAt(0)
    return code >= 32 && (code < 0xD800 || code > 0xDFFF) && code !== 0xFFFE && code !== 0xFFFF
  }).join('').trim()
}

export function wordValues(data, preview = false) {
  const km = decimalParts(data.km, 4)
  const price = decimalParts(data.price, 2)
  const date = getDate(data.date)
  const number = safeText(data.number)
  const route = data.points.map(safeText).filter(Boolean).join(' - ')
  const car = safeText(data.car).replace(/^автомобіль\s+/iu, '')
  if (!preview && (!number || !car || !route || !date || !km || !price)) {
    throw new Error('Заповніть номер, дату, маршрут, автомобіль, відстань і тариф.')
  }
  const [net, vat, gross] = amounts(data.km, data.price)
  const hryvnias = gross / 100n
  const coins = gross % 100n
  const words = `${numberWords(hryvnias)} ${plural(hryvnias, ['гривня', 'гривні', 'гривень'])} ${String(coins).padStart(2, '0')} ${plural(coins, ['копійка', 'копійки', 'копійок'])}`
  const values = {
    number: number || '—',
    car: car || '—',
    route: route || '—',
    actDate: date ? `« ${date.day} »  ${date.month}      ${date.year}  року` : '« — »  —      —  року',
    actMileage: km ? formatDecimal(km.units, km.scale) : '—',
    actVatRate: price ? formatDecimal(price.units * 12n, price.scale * 10n, 2) : '—',
    invoiceDate: date ? `${Number(date.day)} ${date.month} ${date.year} р.` : '—',
    km: km ? formatDecimal(km.units, km.scale, 2) : '—',
    price: price ? formatDecimal(price.units, price.scale, 2) : '—',
    grossWords: words,
  }
  for (const [key, cents] of Object.entries({ net, vat, gross })) {
    values[key] = formatDecimal(cents, 100n, 2)
    values[key + 'Invoice'] = formatDecimal(cents, 100n, 2, true)
    values[key + 'Hryvnias'] = numberWords(cents / 100n)
    values[key + 'Coins'] = String(cents % 100n).padStart(2, '0')
  }
  return values
}
