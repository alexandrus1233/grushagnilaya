function failure(message) {
  return new Error(message)
}

async function recordId(number) {
  const normalized = number.trim().toLocaleLowerCase('uk-UA')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function connectCloudArchive(config, onUser, onArchive) {
  const firebaseVersion = 'https://www.gstatic.com/firebasejs/10.8.1/'
  const [appModule, authModule, store] = await Promise.all([
    import(firebaseVersion + 'firebase-app.js'),
    import(firebaseVersion + 'firebase-auth.js'),
    import(firebaseVersion + 'firebase-firestore.js'),
  ])
  const app = appModule.initializeApp(config)
  const auth = authModule.getAuth(app)
  const db = store.getFirestore(app)
  let unsubscribe

  function records(uid) {
    return store.collection(db, 'eridonTrips', uid, 'records')
  }

  authModule.onAuthStateChanged(auth, user => {
    unsubscribe?.()
    onUser(user)
    if (!user) return

    unsubscribe = store.onSnapshot(
      store.query(records(user.uid), store.orderBy('updatedAt', 'desc')),
      { includeMetadataChanges: true },
      snapshot => {
        if (auth.currentUser?.uid !== user.uid) return
        const trips = snapshot.docs.map(entry => ({
          id: entry.id,
          data: entry.data().trip,
          revision: entry.data().revision,
        })).filter(entry => entry.data?.number && Array.isArray(entry.data.points))
        onArchive(trips, !snapshot.metadata.fromCache)
      },
      () => {
        if (auth.currentUser?.uid === user.uid) {
          onArchive([], false, 'Немає доступу до хмарного архіву. Перевірте обліковий запис і правила Firestore.')
        }
      },
    )
  })

  return {
    signIn(email, password) {
      return authModule.signInWithEmailAndPassword(auth, email, password)
    },
    signOut() {
      return authModule.signOut(auth)
    },
    async save(uid, id, revision, trip) {
      const nextId = await recordId(trip.number)
      const collection = records(uid)
      const target = store.doc(collection, nextId)
      const previous = id && store.doc(collection, id)
      return store.runTransaction(db, async transaction => {
        const targetSnapshot = await transaction.get(target)
        const previousSnapshot = id === nextId ? targetSnapshot : previous && await transaction.get(previous)
        if (targetSnapshot.exists() && id !== nextId) {
          throw new Error('Рейс із цим номером уже є у хмарному архіві.', { cause: 'duplicate-trip' })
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
    async remove(uid, id, revision) {
      const target = store.doc(records(uid), id)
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
