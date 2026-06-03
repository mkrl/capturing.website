import type { StorageKind } from './types'

const DIRECTORY_DB_NAME = 'recorder-directory-permissions'
const DIRECTORY_DB_STORE = 'handles'
const LAST_DIRECTORY_KEY = 'last-directory'
const LAST_STORAGE_KIND_KEY = 'recorder-last-storage-kind'

export function getStorageDisplayName(kind: StorageKind, handle: FileSystemDirectoryHandle) {
  return kind === 'opfs' ? 'Browser private storage' : handle.name
}

export function persistStorageKind(kind: StorageKind) {
  localStorage.setItem(LAST_STORAGE_KIND_KEY, kind)
}

export function loadPersistedStorageKind(): StorageKind | undefined {
  const kind = localStorage.getItem(LAST_STORAGE_KIND_KEY)
  return kind === 'local' || kind === 'opfs' ? kind : undefined
}

export async function persistDirectoryHandle(handle: FileSystemDirectoryHandle) {
  const db = await openDirectoryDb()

  try {
    await runObjectStoreRequest(db, 'readwrite', (store) => store.put(handle, LAST_DIRECTORY_KEY))
  } finally {
    db.close()
  }
}

export async function loadPersistedDirectoryHandle() {
  const db = await openDirectoryDb()

  try {
    return await runObjectStoreRequest<FileSystemDirectoryHandle | undefined>(db, 'readonly', (store) =>
      store.get(LAST_DIRECTORY_KEY),
    )
  } finally {
    db.close()
  }
}

function openDirectoryDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DIRECTORY_DB_NAME, 1)

    request.onupgradeneeded = () => {
      request.result.createObjectStore(DIRECTORY_DB_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB.'))
  })
}

function runObjectStoreRequest<Result>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => IDBRequest<Result>,
) {
  return new Promise<Result>((resolve, reject) => {
    const transaction = db.transaction(DIRECTORY_DB_STORE, mode)
    const request = callback(transaction.objectStore(DIRECTORY_DB_STORE))

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'))
  })
}
