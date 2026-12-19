import { fillWordTemplate } from './eridon/word-documents.js'

const button = document.getElementById('trip-export-word')
const status = document.getElementById('trip-export-status')
const pdfControls = document.querySelector('.trip-pdf')

// Snapshot the visible document before any downloads or tab changes.
// Template fields match the preview's val-* classes, including saved amounts in words.
function previewValues(root) {
  const values = {}
  for (const field of root.querySelectorAll('[class*="val-"]')) {
    const key = [...field.classList].find(name => name.startsWith('val-'))
    if (key) values[key.slice(4)] = field.innerText.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  }
  return values
}

button.addEventListener('click', async () => {
  const root = document.querySelector('#preview-paper .document:not([hidden])')
  const kind = root.id === 'invoice' ? 'invoice' : 'act'
  const label = kind === 'invoice' ? 'Рахунок' : 'Акт'
  const values = previewValues(root)
  const number = values['doc-num'].trim().replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
  button.disabled = pdfControls.disabled = true
  status.dataset.error = 'false'
  status.textContent = 'Формуємо документ Word…'
  try {
    const [response] = await Promise.all([
      fetch(new URL(`./templates/${kind}.docx`, import.meta.url)),
      import('./eridon/vendor/jszip.min.js'),
    ])
    if (!response.ok) throw new Error('Шаблон Word недоступний.')
    const blob = await fillWordTemplate(await response.arrayBuffer(), values)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = label + (number ? ' № ' + number : '') + '.docx'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    status.textContent = link.download + ' завантажено.'
  } catch (error) {
    console.error('Помилка експорту Word', error)
    status.dataset.error = 'true'
    status.textContent = 'Не вдалося створити документ Word. Спробуйте ще раз.'
  } finally {
    button.disabled = pdfControls.disabled = false
  }
})
