module.exports = async function renderDocument(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const identityKey = process.env.FIREBASE_WEB_API_KEY
  const allowedUsers = (process.env.ERIDON_ALLOWED_UIDS || '').split(',').map(uid => uid.trim()).filter(Boolean)
  const backend = process.env.ERIDON_DOCUMENTS_URL
  const backendToken = process.env.ERIDON_DOCUMENTS_TOKEN

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Підтримується метод POST.' })
  }
  if (!backend || !backendToken || !identityKey || !allowedUsers.length) {
    return res.status(503).json({ error: 'Сервіс документів ще не підключено.' })
  }
  const token = /^Bearer ([\w.-]+)$/.exec(req.headers.authorization || '')?.[1]
  if (!token) return res.status(401).json({ error: 'Увійдіть, щоб сформувати документ.' })
  const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
  if (!body || Buffer.byteLength(body) > 16000) {
    return res.status(413).json({ error: 'Перевірте обсяг даних форми.' })
  }

  try {
    const lookup = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(identityKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
      signal: AbortSignal.timeout(8000),
    })
    if (!lookup.ok) {
      if (lookup.status >= 500 || lookup.status === 429) {
        return res.status(503).json({ error: 'Сервіс входу тимчасово недоступний.' })
      }
      return res.status(401).json({ error: 'Увійдіть повторно, щоб сформувати документ.' })
    }
    const { users } = await lookup.json()
    const user = users?.[0]
    if (!user || user.disabled || !allowedUsers.includes(user.localId)) {
      return res.status(403).json({ error: 'Цей обліковий запис не має доступу до документів.' })
    }

    const upstream = await fetch(new URL('/api/documents', backend), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${backendToken}` },
      body,
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    })
    for (const header of ['content-type', 'content-disposition', 'x-document-pages']) {
      const value = upstream.headers.get(header)
      if (value) res.setHeader(header, value)
    }
    return res.status(upstream.status).send(Buffer.from(await upstream.arrayBuffer()))
  } catch {
    return res.status(502).json({ error: 'Сервіс документів тимчасово недоступний.' })
  }
}
