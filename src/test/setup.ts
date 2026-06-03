import { afterEach, beforeEach, vi } from 'vitest'
import { resetAppState } from './testUtils'

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await clearDirectoryDb()
  resetAppState()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetAppState()
})

function clearDirectoryDb() {
  return new Promise<void>((resolve) => {
    const request = indexedDB.open('recorder-directory-permissions', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('handles')
    }
    request.onerror = () => resolve()
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('handles', 'readwrite')
      transaction.objectStore('handles').clear()
      transaction.oncomplete = () => {
        db.close()
        resolve()
      }
      transaction.onerror = () => {
        db.close()
        resolve()
      }
    }
  })
}
