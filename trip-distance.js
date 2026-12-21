(() => {
  const geocoder = 'https://nominatim.openstreetmap.org/search'
  const router = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'
  const cacheKey = 'trip-address-coordinates-v2'
  const pinKey = 'trip-address-pins-v1'
  const cacheLifetime = 7 * 24 * 60 * 60 * 1000
  const requestInterval = 1100
  const numberFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 })
  const streetType = /^(?:вулиця|проспект|провулок|бульвар|площа|набережна)\s/iu
  const houseNumber = /(?:^|\s)(\d{1,4}[\p{L}]?(?:[/-]\d+[\p{L}]?)?)$/u
  const addressCache = new Map()
  let pins = new Map()
  let nextSearch = 0
  let nextRoute = 0

  try {
    const stored = JSON.parse(localStorage.getItem(cacheKey) || '[]')
    for (const [query, result] of stored) {
      if (result.expires > Date.now()) addressCache.set(query, result)
    }
  } catch {}
  try {
    pins = new Map(JSON.parse(localStorage.getItem(pinKey) || '[]'))
  } catch {}

  function normalizeAddress(value) {
    return value.normalize('NFKC')
      .replace(/[’ʼ`]/g, "'")
      .replace(/^[\s:,]+/, '')
      .replace(/(^|[\s,])вул\s*\.\s*(?=просп\s*\.)/giu, '$1')
      .replace(/(^|[\s,])просп\s*\.\s*/giu, '$1проспект ')
      .replace(/(^|[\s,])вул\s*\.\s*/giu, '$1вулиця ')
      .replace(/(^|[\s,])пров\s*\.\s*/giu, '$1провулок ')
      .replace(/(^|[\s,])(?:м|с|смт|сел|буд)\s*\.\s*/giu, '$1')
      .replace(/\s+обл\s*\./giu, ' область')
      .split(',')
      .map(part => part.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .map(part => part.replace(/^(?:р\s*[-–]\s*н|район)[.\s]+(.+)$/iu, '$1 район')
        .replace(/\s+О?ТГ\.?$/iu, ' громада'))
      .join(', ')
  }

  function getAddress(input) {
    const query = normalizeAddress(input)
    const parts = query.split(', ')
    const street = parts.find(part => streetType.test(part))
    const inlineHouse = street?.match(houseNumber)?.[1]
    const house = parts.find(part => part.match(houseNumber)?.[1] === part) || inlineHouse
    const isScope = part => /\s(?:район|громада)$/iu.test(part)
    return {
      query, house, street: inlineHouse ? street.replace(houseNumber, '') : street,
      scopes: parts.filter(isScope).map(scopeName),
      shorter: parts.filter(part => !isScope(part)).join(', '),
    }
  }

  function scopeName(value) {
    return value.toLocaleLowerCase('uk-UA').replace(/[’ʼ`]/g, "'")
      .replace(/\s+(?:територіальна|сільська|селищна|міська|об'єднана)(?=\s)/gu, '')
  }

  async function getJson(url, signal, service) {
    const time = Math.max(Date.now(), service === 'address' ? nextSearch : nextRoute)
    if (service === 'address') nextSearch = time + requestInterval
    else nextRoute = time + requestInterval
    if (time > Date.now()) await new Promise(resolve => setTimeout(resolve, time - Date.now()))
    signal.throwIfAborted()
    const timeout = new AbortController()
    const stop = () => timeout.abort(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(() => timeout.abort(), 12000)
    try {
      const response = await fetch(url, {
        signal: timeout.signal,
        referrerPolicy: 'strict-origin-when-cross-origin',
      })
      if (service === 'route' && response.status === 400) {
        const result = await response.json()
        if (['NoRoute', 'NoSegment'].includes(result.code)) return result
      }
      if (!response.ok) throw new Error('Route service unavailable')
      return await response.json()
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
  }

  function streetName(value) {
    return value?.toLocaleLowerCase('uk-UA').replace(/(?:^|\s)(вулиця|проспект|провулок|бульвар|площа|набережна)(?=$|\s)/gu, ' ').trim()
  }

  async function search(query, signal) {
    const url = new URL(geocoder)
    url.search = new URLSearchParams({
      q: query,
      limit: '5',
      format: 'jsonv2',
      addressdetails: '1',
      countrycodes: 'ua',
      'accept-language': 'uk',
    })
    return getJson(url, signal, 'address')
  }

  function addressMatch(matches, { house, street, scopes }) {
    const candidates = matches.filter(match => {
      const parts = (match.display_name || '').split(',').map(part => scopeName(part.trim()))
      for (const part of Object.values(match.address || {})) {
        if (typeof part === 'string') parts.push(scopeName(part))
      }
      return (!street || streetName(match.address?.road) === streetName(street)) &&
        scopes.every(scope => parts.includes(scope))
    })
    const exact = house
      ? candidates.find(match => match.address?.house_number?.toLowerCase() === house.toLowerCase())
      : candidates[0]
    return { match: exact || (house && street && candidates.find(match => match.category === 'highway')), approximate: !exact }
  }

  function coordinates(place) {
    const lon = Number(place?.lon)
    const lat = Number(place?.lat)
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null
  }

  function addressKey(input) {
    return normalizeAddress(input).toLocaleLowerCase('uk-UA')
  }

  async function locate(input, signal) {
    const address = getAddress(input)
    const key = addressKey(input)
    const pin = pins.get(key)
    if (pin) return { coordinate: pin, approximate: false }
    const cached = addressCache.get(key)
    if (cached?.expires > Date.now()) return cached
    if (!address.query) return { coordinate: null }

    let matches = await search(address.query, signal)
    let best = addressMatch(matches, address)
    if (!best.match && address.shorter && address.shorter !== address.query) {
      matches = [...matches, ...await search(address.shorter, signal)]
      best = addressMatch(matches, address)
    }
    const coordinate = coordinates(best.match)
    const result = {
      coordinate,
      approximate: best.approximate,
      choices: matches.filter(match => match.display_name && coordinates(match)).map(match => ({
        label: match.display_name, coordinate: coordinates(match),
      })),
      expires: Date.now() + (coordinate ? cacheLifetime : 60 * 60 * 1000),
    }
    addressCache.delete(key)
    addressCache.set(key, result)
    if (addressCache.size > 150) addressCache.delete(addressCache.keys().next().value)
    try {
      localStorage.setItem(cacheKey, JSON.stringify([...addressCache]))
    } catch {}
    return result
  }

  async function estimate(points, signal) {
    const stops = []
    for (const point of points) {
      const location = await locate(point.value, signal)
      if (!location.coordinate) return { missing: point.number }
      stops.push({ ...point, coordinate: location.coordinate, approximate: location.approximate })
    }
    return routeBetween(stops, signal)
  }

  async function routeBetween(stops, signal) {
    const coordinates = stops.map(stop => stop.coordinate.join(',')).join(';')
    const options = new URLSearchParams({ overview: 'false', steps: 'true', geometries: 'geojson', alternatives: 'false' })
    if (stops.some(stop => stop.number === undefined)) {
      options.set('radiuses', stops.map(stop => stop.number === undefined ? '2000' : 'unlimited').join(';'))
    }
    const result = await getJson(router + coordinates + '?' + options, signal, 'route')
    const meters = result.routes?.[0]?.distance
    if (result.code !== 'Ok' || !Number.isFinite(meters) || meters < 0) return {}
    return {
      km: Math.round(meters / 100) / 10,
      approximate: stops.filter(stop => stop.approximate).map(stop => stop.number),
      stops,
      legs: (result.routes[0].legs || []).map(leg => (leg.steps || []).flatMap(step => step.geometry?.coordinates || [])),
      snapped: (result.waypoints || []).map(waypoint => waypoint.location),
    }
  }

  window.installTripDistance = ({ route, inputSelector, status, button, kmField, upliftButton, mapSection }) => {
    let key
    let current
    let baseRoute
    let visibleRoute
    let missingPoint
    let withUplift = false
    const history = []
    let waitingForEdit = false

    const routeMap = window.createTripMap?.(mapSection, {
      edit: changeRoute, remove: removeDetour, undo: undoRoute, reset: resetRoute,
    })
    const pinPicker = window.createTripPinPicker?.(mapSection, {
      lookup: async (input, signal) => {
        const result = await locate(input, signal)
        const { query, house } = getAddress(input)
        if (result.coordinate || !house) return result
        const nearby = query.replace(new RegExp(`(?:, | )${house}(?=,|$)`, 'iu'), '')
        if (nearby === query) return result
        const area = await locate(nearby, signal)
        return { ...result, choices: area.choices || result.choices, center: area.coordinate }
      },
      hasPin: point => pins.has(addressKey(point.value)),
      save: (point, coordinate) => {
        const key = addressKey(point.value)
        if (coordinate) pins.set(key, coordinate)
        else pins.delete(key)
        try {
          localStorage.setItem(pinKey, JSON.stringify([...pins]))
        } catch {}
        refresh({ retry: true })
      },
    })
    const pinButton = document.createElement('button')
    pinButton.type = 'button'
    pinButton.className = 'trip-button trip-button-outline'
    pinButton.textContent = 'Уточнити на мапі'
    pinButton.hidden = true
    button.after(pinButton)
    pinButton.addEventListener('click', () => pinPicker?.open(readPoints(), missingPoint))

    function readPoints() {
      return [...route.querySelectorAll(inputSelector)]
        .map((input, index) => ({ value: input.value.trim(), number: index + 1 }))
        .filter(point => point.value)
    }

    function show(message, action = '') {
      status.textContent = message
      button.hidden = !action
      button.disabled = !action
      button.textContent = action
      upliftButton.hidden = !visibleRoute
      upliftButton.disabled = !visibleRoute
      upliftButton.setAttribute('aria-pressed', String(withUplift))
    }

    function mileage() {
      const { km } = visibleRoute
      return withUplift ? Math.round(km * 10) * 11 / 100 : km
    }

    function showMileage() {
      const { approximate } = visibleRoute
      const detail = approximate.length
        ? ` Для ${approximate.length === 1 ? 'точки' : 'точок'} № ${approximate.join(', ')} використано розташування вулиці.`
        : ''
      const displayMileage = numberFormat.format(mileage())
      routeMap?.setMileage(`${displayMileage} км${withUplift ? ' (+10%)' : ''}`)
      show(`Орієнтовний кілометраж · ${displayMileage} км.${detail}`, 'Підставити в кілометраж')
    }

    function showRoute(result, fit = false) {
      visibleRoute = result
      showMileage()
      routeMap?.render(result, { fit, canUndo: history.length > 0 })
      routeMap?.setBusy(false)
    }

    function resetRoute() {
      if (current || !baseRoute || visibleRoute === baseRoute) return
      history.push(visibleRoute)
      showRoute(baseRoute, true)
    }

    function undoRoute() {
      if (!current && history.length) showRoute(history.pop())
    }

    function changeRoute(index, coordinate, replace = false) {
      if (current || !visibleRoute) return
      const stops = [...visibleRoute.stops]
      stops.splice(index, replace ? 1 : 0, { coordinate })
      rebuildRoute(stops, 'Не вдалося прокласти об’їзд через цю точку. Оберіть місце ближче до дороги.')
    }

    function removeDetour(index) {
      const stop = visibleRoute?.stops[index]
      if (current || !stop || stop.number !== undefined) return
      const stops = visibleRoute.stops.filter((_, position) => position !== index)
      rebuildRoute(stops, 'Не вдалося перебудувати маршрут після видалення точки. Спробуйте ще раз.')
    }

    async function rebuildRoute(stops, noRouteMessage) {
      const controller = new AbortController()
      current = controller
      button.disabled = true
      upliftButton.disabled = true
      routeMap.setBusy(true, 'Перебудовуємо маршрут…')
      try {
        const result = await routeBetween(stops, controller.signal)
        if (controller.signal.aborted) return
        if (result.km !== undefined && result.legs.some(leg => leg.length > 1)) {
          history.push(visibleRoute)
          showRoute(result)
          return
        }
        showRoute(visibleRoute)
        routeMap.setBusy(false, noRouteMessage)
      } catch {
        if (!controller.signal.aborted) {
          showRoute(visibleRoute)
          routeMap.setBusy(false, 'Не вдалося оновити маршрут. Спробуйте ще раз.')
        }
      } finally {
        if (current === controller) current = undefined
      }
    }

    async function refresh({ editing = false, archived = false, retry = false } = {}) {
      const points = readPoints()
      const nextKey = JSON.stringify(points)
      if (!retry && !archived && key === nextKey && (editing || !waitingForEdit)) return
      key = nextKey
      waitingForEdit = editing || archived
      current?.abort()
      current = undefined
      baseRoute = visibleRoute = undefined
      if (archived || points.length === 0) withUplift = false
      missingPoint = undefined
      pinButton.hidden = !pinPicker || points.length === 0
      history.length = 0
      routeMap?.hide()

      if (points.length < 2) {
        show('Вкажіть щонайменше дві точки маршруту.')
        return
      }
      if (editing) {
        show('Орієнтовний кілометраж з’явиться після завершення введення.')
        return
      }
      if (archived) {
        show('Маршрут із архіву.', 'Розрахувати кілометраж')
        return
      }

      const controller = new AbortController()
      current = controller
      show('Розраховуємо кілометраж дорогами…')
      try {
        const result = await estimate(points, controller.signal)
        if (controller.signal.aborted) return
        if (result.missing) {
          missingPoint = result.missing
          show(`Точку № ${result.missing} не знайдено. Вкажіть її на мапі.`)
          return
        }
        if (result.km === undefined) {
          show('Маршрут дорогами не знайдено. Перевірте точки.')
          return
        }
        baseRoute = result
        showRoute(result, true)
      } catch {
        if (!controller.signal.aborted) show('Сервіс розрахунку тимчасово недоступний.', 'Повторити розрахунок')
      } finally {
        if (current === controller) current = undefined
      }
    }

    route.addEventListener('input', event => {
      if (event.target.matches(inputSelector)) refresh({ editing: event.isTrusted })
    })
    route.addEventListener('change', event => {
      if (event.target.matches(inputSelector)) refresh()
    })
    button.addEventListener('click', () => {
      if (!visibleRoute) {
        refresh({ retry: true })
        return
      }
      kmField.value = String(mileage())
      kmField.dispatchEvent(new Event('input', { bubbles: true }))
    })
    upliftButton.addEventListener('click', () => {
      if (!visibleRoute || current) return
      withUplift = !withUplift
      showMileage()
    })
    return refresh
  }
})()
