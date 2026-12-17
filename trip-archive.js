(() => {
  const locality = /(?:^|[\s.])(?:місто|село|селище(?: міського типу)?|смт|с-ще|сел|м|с)(?:\s*\.\s*|\s+)(?=\p{L})/iu
  const street = /(?:^|\s)(?:вул(?:иця)?|пров(?:улок)?|просп(?:ект)?|пр-т|бульвар|б-р|площа|пл|шосе|буд(?:инок)?)(?:\.|\s)/iu
  const area = /(?:^|\s)(?:обл(?:асть)?|р\s*[-–]\s*н|район|громада|о?тг|україна)(?:\.|\s|$)/iu

  function shortPoint(address) {
    const parts = address.replace(/\s+/g, ' ').replace(/^[\s:]+/, '').split(/[,;]/)
      .map(part => part.trim().replace(/^\d{5}\s*/, '').split(street)[0].trim())
      .filter(Boolean)
    for (const part of parts) {
      const marker = part.match(locality)
      if (marker) return part.slice(marker.index + marker[0].length)
    }
    return parts.find(part => !area.test(part) && /\p{L}/u.test(part)) || address
  }

  window.createTripArchiveItem = function ({
    number, tripNum, date, km, total, points, active, onOpen, onDelete, deleteDisabled = false,
  }) {
    const item = document.createElement('li')
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'trip-record-open'
    open.setAttribute('aria-current', String(active))
    open.addEventListener('click', onOpen)

    function line(tag, text, icon) {
      const row = document.createElement(tag)
      if (icon) row.innerHTML = '<span data-icon="' + icon + '" aria-hidden="true">' + window.tripIcon(icon) + '</span>'
      row.append(text)
      open.append(row)
      return row
    }

    line('strong', number ? 'Акт і рахунок № ' + number : 'Акт і рахунок без номера')
    line('span', tripNum ? 'Рейс № ' + tripNum : 'Рейс без номера')
    const day = date ? String(date).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1') : 'Без дати'
    const meta = line('span', day, 'calendar')
    const amount = document.createElement('b')
    amount.textContent = total
    meta.append(amount)
    line('span', km === '' || km == null ? 'Кілометраж не вказано' : String(km).replace('.', ',') + ' км', 'mileage')
    const addresses = points.filter(point => typeof point === 'string' && point.trim())
    const route = line('span', addresses.map(shortPoint).join(' → ') || 'Маршрут не вказано', 'route')
    route.title = addresses.join(' → ')

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'trip-record-delete'
    remove.disabled = deleteDisabled
    remove.setAttribute('aria-label', tripNum ? 'Видалити рейс № ' + tripNum : 'Видалити рейс за актом № ' + number)
    remove.innerHTML = '<span data-icon="x" aria-hidden="true">' + window.tripIcon('x') + '</span>'
    remove.addEventListener('click', onDelete)
    item.append(open, remove)
    return item
  }
})()
