function failure(message) {
  return new Error(message)
}

async function recordId(number) {
  const normalized = number.trim().toLocaleLowerCase('uk-UA')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function connectCloudArchive(config, onArchive) {
  const firebaseVersion = 'https://www.gstatic.com/firebasejs/10.8.1/'
  const [appModule, store] = await Promise.all([
    import(firebaseVersion + 'firebase-app.js'),
    import(firebaseVersion + 'firebase-firestore.js'),
  ])
  const app = appModule.initializeApp(config)
  const db = store.getFirestore(app)
  const collection = store.collection(db, 'tantsiuraTrips')

  store.onSnapshot(
    store.query(collection, store.orderBy('updatedAt', 'desc')),
    { includeMetadataChanges: true },
    snapshot => {
      const trips = snapshot.docs.map(entry => ({
        id: entry.id,
        data: entry.data().trip,
        revision: entry.data().revision,
      })).filter(entry => entry.data?.number && Array.isArray(entry.data.points))
      onArchive(trips, !snapshot.metadata.fromCache)
    },
    () => onArchive([], false, 'Архів недоступний'),
  )

  return {
    async save(id, revision, trip) {
      const nextId = await recordId(trip.number)
      const target = store.doc(collection, nextId)
      const previous = id && store.doc(collection, id)
      return store.runTransaction(db, async transaction => {
        const targetSnapshot = await transaction.get(target)
        const previousSnapshot = id === nextId ? targetSnapshot : previous && await transaction.get(previous)
        if (targetSnapshot.exists() && id !== nextId) {
          throw failure('Рейс із цим номером уже є у хмарному архіві.')
        }
        if (previous && (!previousSnapshot.exists() || previousSnapshot.data().revision !== revision)) {
          throw failure('Рейс уже змінився. Відкрийте його з архіву й повторіть редагування.')
        }
        const nextRevision = (revision || 0) + 1
        transaction.set(target, { trip, revision: nextRevision, updatedAt: store.serverTimestamp() })
        if (previous && id !== nextId) transaction.delete(previous)
        return { id: nextId, revision: nextRevision }
      })
    },
    async remove(id, revision) {
      const target = store.doc(collection, id)
      await store.runTransaction(db, async transaction => {
        const snapshot = await transaction.get(target)
        if (!snapshot.exists()) return
        if (snapshot.data().revision !== revision) {
          throw failure('Рейс уже змінився. Перевірте його перед видаленням.')
        }
        transaction.delete(target)
      })
    },
  }
}
