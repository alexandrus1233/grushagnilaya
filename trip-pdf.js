(() => {
  const labels = { act: 'Акт', invoice: 'Рахунок', set: 'Комплект' }

  // The main button follows the open tab. The menu also exports the complete print set.
  window.installTripPdf = function ({ current, number, prepare, validate, setBusy }) {
    const controls = document.createElement('fieldset')
    controls.className = 'trip-pdf'
    controls.setAttribute('aria-label', 'Завантаження PDF')
    controls.innerHTML = `
      <button type="button" id="trip-export-pdf" class="trip-button" aria-label="Завантажити відкритий документ у PDF" title="Завантажити відкритий документ у PDF">
        <span data-icon="download" aria-hidden="true">${window.tripIcon('download')}</span> PDF
      </button>
      <button type="button" id="trip-pdf-toggle" class="trip-button" aria-label="Вибрати документи для PDF" title="Вибрати документи для PDF" aria-expanded="false" aria-controls="trip-pdf-options">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>
      </button>
      <div id="trip-pdf-options" hidden>
        <button type="button" data-pdf="act">Акт</button>
        <button type="button" data-pdf="invoice">Рахунок</button>
        <button type="button" data-pdf="set">Комплект · 2 акти й рахунок</button>
      </div>`
    document.querySelector('.trip-exports').append(controls)
    const status = document.getElementById('trip-export-status')
    const toggle = controls.querySelector('#trip-pdf-toggle')
    const menu = controls.querySelector('#trip-pdf-options')

    function showMenu(open) {
      menu.hidden = !open
      toggle.setAttribute('aria-expanded', String(open))
    }

    toggle.addEventListener('click', () => showMenu(menu.hidden))
    document.addEventListener('click', event => {
      if (!controls.contains(event.target)) showMenu(false)
    })
    controls.addEventListener('focusout', event => {
      if (event.relatedTarget && !controls.contains(event.relatedTarget)) showMenu(false)
    })
    controls.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        showMenu(false)
        toggle.focus()
      }
    })
    controls.querySelector('#trip-export-pdf').addEventListener('click', () => download(current()))
    menu.addEventListener('click', event => {
      if (event.target.dataset.pdf) download(event.target.dataset.pdf)
    })

    async function download(kind) {
      showMenu(false)
      if (controls.disabled || (validate && !validate())) return
      const id = number().trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
      const title = labels[kind] + (id ? ' № ' + id : '')
      controls.disabled = true
      setBusy?.(true)
      status.dataset.error = 'false'
      status.textContent = 'Формуємо PDF…'
      let source
      try {
        // Capture form values before loading the library, even if the user changes tabs.
        source = await prepare(kind)
        const { renderPdf } = await import('./trip-pdf-renderer.js')
        const pdf = await renderPdf(source.pages, title)
        const link = document.createElement('a')
        const url = URL.createObjectURL(pdf)
        link.href = url
        link.download = title + '.pdf'
        document.body.append(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
        status.textContent = title + '.pdf завантажено.'
      } catch (error) {
        console.error('Помилка експорту PDF', error)
        status.dataset.error = 'true'
        status.textContent = error.name === 'NotSupportedError'
          ? error.message
          : 'Не вдалося створити PDF. Спробуйте ще раз або скористайтеся друком.'
      } finally {
        source?.dispose?.()
        controls.disabled = false
        setBusy?.(false)
      }
    }

    return controls
  }
})()
