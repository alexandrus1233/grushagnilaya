(() => {
  const leaflet = window.L
  const toLatLng = ([lon, lat]) => [lat, lon]
  const toCoordinate = ({ lng, lat }) => [lng, lat].map(value => Number(value.toFixed(6)))

  window.createTripMap = (section, { edit, remove, undo, reset }) => {
    if (!leaflet || !section) return null
    section.innerHTML = `
      <label class="trip-map-direction" hidden>
        <span>Редагувати відрізок</span>
        <select></select>
      </label>
      <div class="trip-map-view" aria-label="Мапа маршруту"></div>
      <div class="trip-map-controls">
        <p>Перетягніть синю лінію на потрібну дорогу.</p>
        <div class="trip-map-actions">
          <button class="trip-button trip-button-outline" data-map-action="undo" type="button" hidden>Скасувати останню зміну</button>
          <button class="trip-button trip-button-outline" data-map-action="reset" type="button" hidden>Скинути об’їзди</button>
        </div>
        <p class="trip-map-status" role="status"></p>
      </div>`
    const view = section.querySelector('.trip-map-view')
    const direction = section.querySelector('.trip-map-direction')
    const directionSelect = direction.querySelector('select')
    const undoButton = section.querySelector('[data-map-action="undo"]')
    const resetButton = section.querySelector('[data-map-action="reset"]')
    const status = section.querySelector('.trip-map-status')
    const hitTargets = new WeakMap()
    let map
    let layers
    let drag
    let busy = false
    let viaMarkers = []
    let activeSection = 0
    let sections = []
    let displayedRoute

    function createMap(bounds) {
      map = leaflet.map(view, { scrollWheelZoom: false, zoomControl: false, maxZoom: 19 })
      map.fitBounds(bounds.pad(.08), { maxZoom: 16, animate: false })
      leaflet.control.zoom({ zoomInTitle: 'Збільшити масштаб', zoomOutTitle: 'Зменшити масштаб' }).addTo(map)
      leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
      }).addTo(map)
      layers = leaflet.featureGroup().addTo(map)
      new ResizeObserver(() => {
        if (!section.hidden) map.invalidateSize({ pan: false })
      }).observe(view)
    }

    function finishDrag() {
      if (!drag) return null
      const active = drag
      drag = undefined
      if (view.hasPointerCapture(active.pointer)) view.releasePointerCapture(active.pointer)
      active.guide.remove()
      active.dot.remove()
      map.dragging.enable()
      view.classList.remove('trip-map-dragging')
      return active
    }

    view.addEventListener('pointerdown', event => {
      const index = hitTargets.get(event.target)
      if (index === undefined || busy || drag || event.button !== 0) return
      event.preventDefault()
      view.focus({ preventScroll: true })
      view.setPointerCapture(event.pointerId)
      map.dragging.disable()
      const start = map.mouseEventToLatLng(event)
      const guide = leaflet.polyline([start, start], { color: '#3458d4', weight: 3, dashArray: '5 5', interactive: false }).addTo(map)
      const dot = leaflet.circleMarker(start, { radius: 6, color: 'white', fillColor: '#3458d4', fillOpacity: 1, interactive: false }).addTo(map)
      drag = { index, pointer: event.pointerId, start, guide, dot }
      view.classList.add('trip-map-dragging')
    })
    view.addEventListener('pointermove', event => {
      if (drag?.pointer !== event.pointerId) return
      const position = map.mouseEventToLatLng(event)
      drag.guide.setLatLngs([drag.start, position])
      drag.dot.setLatLng(position)
    })
    view.addEventListener('pointerup', event => {
      if (drag?.pointer !== event.pointerId) return
      const active = finishDrag()
      const dropPoint = map.mouseEventToContainerPoint(event)
      const size = map.getSize()
      if (dropPoint.x < 0 || dropPoint.x > size.x || dropPoint.y < 0 || dropPoint.y > size.y) return
      if (map.latLngToContainerPoint(active.start).distanceTo(dropPoint) < 6) return
      edit(active.index + 1, toCoordinate(map.containerPointToLatLng(dropPoint)))
    })
    view.addEventListener('lostpointercapture', finishDrag)
    view.addEventListener('keydown', event => {
      if (event.key === 'Escape' && drag) finishDrag()
    })
    directionSelect.addEventListener('change', () => {
      activeSection = Number(directionSelect.value)
      status.textContent = ''
      drawRoute()
    })
    undoButton.addEventListener('click', undo)
    resetButton.addEventListener('click', reset)

    function render(result, { fit = false, canUndo = false } = {}) {
      if (!result.legs.some(leg => leg.length > 1)) return hide()
      displayedRoute = result
      const addresses = result.stops.flatMap((stop, index) => stop.number === undefined ? [] : [{ stop, index }])
      sections = addresses.slice(1).map((end, index) => ({ start: addresses[index], end }))
      activeSection = Math.min(activeSection, sections.length - 1)
      const isRoundTrip = addresses.length === 3 &&
        addresses[0].stop.coordinate.every((value, index) => value === addresses[2].stop.coordinate[index])
      directionSelect.replaceChildren(...sections.map(({ start, end }, index) => {
        const prefix = isRoundTrip ? (index === 0 ? 'Туди · ' : 'Назад · ') : ''
        const label = `${prefix}${start.stop.number} → ${end.stop.number} · ${start.stop.value} → ${end.stop.value}`
        return new Option(label, String(index))
      }))
      directionSelect.value = String(activeSection)
      direction.hidden = sections.length < 2
      undoButton.hidden = !canUndo
      resetButton.hidden = !result.stops.some(stop => stop.number === undefined)
      section.hidden = false
      if (!map) createMap(leaflet.latLngBounds(result.legs.flat().map(toLatLng)))
      map.invalidateSize({ pan: false })
      drawRoute()
      if (fit) map.fitBounds(layers.getBounds().pad(.08), { maxZoom: 16, animate: false })
    }

    function drawRoute() {
      finishDrag()
      const result = displayedRoute
      const { start, end } = sections[activeSection]
      layers.clearLayers()
      viaMarkers = []
      function isActiveLeg(index) {
        return index >= start.index && index < end.index
      }
      result.legs.forEach((leg, index) => {
        if (leg.length < 2 || isActiveLeg(index)) return
        leaflet.polyline(leg.map(toLatLng), {
          color: '#788ba8', weight: 4, opacity: .8, dashArray: '6 6', interactive: false,
        }).addTo(layers)
      })
      result.legs.forEach((leg, index) => {
        if (leg.length < 2 || !isActiveLeg(index)) return
        const line = leg.map(toLatLng)
        leaflet.polyline(line, { color: '#3458d4', weight: 5, opacity: .92, interactive: false }).addTo(layers)
        const hit = leaflet.polyline(line, { color: '#3458d4', weight: 22, opacity: 0, className: 'trip-map-hit' }).addTo(layers)
        const target = hit.getElement()
        if (target) hitTargets.set(target, index)
      })
      result.stops.forEach((stop, index) => {
        const isAddress = stop.number !== undefined
        if (!isAddress && !(index > start.index && index < end.index)) return
        const marker = leaflet.marker(toLatLng(result.snapped[index] || stop.coordinate), {
          title: isAddress ? `${stop.number}. ${stop.value}` : 'Точка об’їзду',
          draggable: !isAddress,
          keyboard: !isAddress,
          zIndexOffset: isAddress ? (index === start.index || index === end.index ? 500 : 0) : 1000,
          icon: leaflet.divIcon({
            className: isAddress ? 'trip-map-address' : 'trip-map-via',
            html: isAddress ? String(stop.number) : '',
            iconSize: isAddress ? [22, 22] : [16, 16],
          }),
        }).addTo(layers)
        if (!isAddress) {
          const removeButton = document.createElement('button')
          removeButton.className = 'trip-button trip-button-outline'
          removeButton.type = 'button'
          removeButton.textContent = 'Видалити точку об’їзду'
          removeButton.addEventListener('click', () => remove(index))
          marker.bindPopup(removeButton)
          marker.on('popupopen', () => { removeButton.disabled = busy })
          viaMarkers.push(marker)
          marker.on('dragend', () => edit(index, toCoordinate(marker.getLatLng()), true))
        }
      })
    }

    function setBusy(value, message = '') {
      busy = value
      status.textContent = message
      section.setAttribute('aria-busy', String(value))
      directionSelect.disabled = value
      undoButton.disabled = value
      resetButton.disabled = value
      if (value) map.closePopup()
      viaMarkers.forEach(marker => value ? marker.dragging.disable() : marker.dragging.enable())
    }

    function hide() {
      finishDrag()
      setBusy(false)
      activeSection = 0
      section.hidden = true
    }

    return { render, setBusy, hide }
  }
})()
