import { getApp, getApps, initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
}

export const isFirebaseConfigured = Boolean(
  config.apiKey && config.authDomain && config.projectId && config.appId && config.messagingSenderId,
)

const app = isFirebaseConfigured
  ? getApps().length > 0 ? getApp() : initializeApp(config)
  : null

export const auth = app ? getAuth(app) : null
export const db = app ? getFirestore(app) : null
const useEmulators = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'

if (useEmulators && auth && db) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}

export const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '') || ''

export function requireFirebase() {
  if (!auth || !db) {
    throw new Error('Firebase is not configured. Copy .env.example to .env.local and add your Firebase web app settings.')
  }
  return { auth, db }
}
