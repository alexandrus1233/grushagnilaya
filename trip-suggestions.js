(() => {
  let nextListId = 0

  function normalizeTripAddress(value) {
    const words = value.normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/['’ʼ`]/g, '')
    return words.match(/[\p{L}\p{M}]+|\p{N}+/gu)?.join(' ') ?? ''
  }

  function createHiddenTripSuggestions(storageKey, normalize) {
    const hidden = new Set()
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
      if (Array.isArray(saved)) saved.forEach(key => hidden.add(key))
    } catch {}

    function save() {
      try {
        localStorage.setItem(storageKey, JSON.stringify([...hidden]))
      } catch {}
    }

    return {
      isVisible: value => !hidden.size || !hidden.has(normalize(value)),
      hide(value) {
        hidden.add(normalize(value))
        save()
      },
      restore(values) {
        const previousSize = hidden.size
        for (const value of values) hidden.delete(normalize(value))
        if (hidden.size !== previousSize) save()
      },
    }
  }

  function installTripSuggestions(input, {
    label, getValues, onChoose, onRemove,
    normalize = value => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('uk-UA'),
  }) {
    const control = input.parentElement
    const toggle = document.createElement('button')
    const menu = document.createElement('div')
    const list = document.createElement('ul')
    const empty = document.createElement('p')
    let options = []
    let activeIndex = -1
    let currentQuery = ''

    list.id = `trip-suggestions-${++nextListId}`
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', label)
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-autocomplete', 'list')
    input.setAttribute('aria-controls', list.id)
    input.setAttribute('autocomplete', 'off')
    toggle.className = 'trip-suggest-toggle'
    toggle.type = 'button'
    toggle.tabIndex = -1
    toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'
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
      onChoose?.(input)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      setExpanded(false)
    }

    function show(query, showEmpty = false) {
      currentQuery = query
      const search = normalize(query)
      const seen = new Set()
      options = getValues().filter(value => {
        const key = normalize(value)
        if (!key || seen.has(key) || !key.includes(search)) return false
        seen.add(key)
        return true
      })
      list.replaceChildren()
      options.forEach((value, index) => {
        const option = document.createElement('li')
        option.id = `${list.id}-${index}`
        option.setAttribute('role', 'option')
        option.setAttribute('aria-selected', 'false')
        option.setAttribute('aria-label', value)
        const text = document.createElement('span')
        text.textContent = value
        option.append(text)
        if (onRemove) {
          const remove = document.createElement('button')
          remove.type = 'button'
          remove.tabIndex = -1
          remove.className = 'trip-suggest-remove'
          remove.title = 'Видалити зі списку'
          remove.setAttribute('aria-label', `Видалити підказку «${value}»`)
          remove.textContent = '×'
          remove.addEventListener('click', event => {
            event.stopPropagation()
            removeOption(index)
          })
          option.append(remove)
        }
        option.addEventListener('click', () => choose(index))
        list.append(option)
      })
      list.hidden = !options.length
      empty.hidden = Boolean(options.length)
      menu.scrollTop = 0
      setExpanded(Boolean(options.length) || showEmpty)
    }

    function removeOption(index) {
      const query = currentQuery
      onRemove(options[index])
      show(query, true)
      if (options.length) highlight(Math.min(index, options.length - 1))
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
    if (onRemove) input.setAttribute('aria-description', 'Натисніть Delete, щоб видалити вибрану підказку.')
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
      } else if (!menu.hidden && event.key === 'Delete' && activeIndex !== -1 && onRemove) {
        removeOption(activeIndex)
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

  window.installTripSuggestions = installTripSuggestions
  window.createHiddenTripSuggestions = createHiddenTripSuggestions
  window.normalizeTripAddress = normalizeTripAddress
})()
