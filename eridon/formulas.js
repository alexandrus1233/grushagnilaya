const numberFormat = new Intl.NumberFormat('uk-UA')

export function decimalParts(value, precision) {
  const match = value.trim().match(new RegExp(`^([0-9]{1,7})(?:[,.]([0-9]{1,${precision}}))?$`))
  if (!match) return null
  const fraction = match[2] || ''
  const scale = 10n ** BigInt(fraction.length)
  const units = BigInt(match[1] + fraction)
  return units <= 1_000_000n * scale ? { units, scale } : null
}

export function amounts(distance, rate) {
  const km = decimalParts(distance, 4)
  const price = decimalParts(rate, 2)
  if (!km || !price) return [0n, 0n, 0n]
  const scale = km.scale * price.scale
  const net = (km.units * price.units * 100n + scale / 2n) / scale
  const vat = (net + 2n) / 5n
  return [net, vat, net + vat]
}

export function currency(cents) {
  const whole = numberFormat.format(cents / 100n)
  return `${whole},${String(cents % 100n).padStart(2, '0')} грн`
}
