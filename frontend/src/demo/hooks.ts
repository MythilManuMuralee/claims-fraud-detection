import { useSyncExternalStore } from 'react'
import { getDemoBackend, type DemoBackend } from './backend'

export const REPOSITORY_URL = 'https://github.com/MythilManuMuralee/claims-fraud-detection'
export const QUICK_START_URL = `${REPOSITORY_URL}#quick-start`

/** Re-renders when the demo state changes (claims, inbox, reset). */
export function useDemoBackend(backend: DemoBackend = getDemoBackend()) {
  useSyncExternalStore(backend.subscribe, backend.getVersion)
  return backend
}
