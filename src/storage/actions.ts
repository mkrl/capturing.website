import { supportsLocalFileSystem, supportsOPFS } from '../capabilities'
import { refreshRecordings } from '../recordings'
import { clearMessages, setError, setMode, setStatus, state } from '../state'
import {
  getStorageDisplayName,
  loadPersistedDirectoryHandle,
  loadPersistedStorageKind,
  persistDirectoryHandle,
  persistStorageKind,
} from '../storagePersistence'
import type { StorageKind } from '../types'

export async function chooseFolder() {
  clearMessages()

  if (!supportsLocalFileSystem()) {
    setError('This browser does not support local folder access. Use browser private storage instead.')
    return
  }

  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
    let status = 'Folder permission granted. Ready to record or process existing captures.'

    try {
      await persistDirectoryHandle(handle)
    } catch (error) {
      status = 'Folder permission granted, but this browser could not remember it for next time.'
      console.warn(error)
    }

    await applyDirectoryHandle(handle, 'local', status)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Folder access was not granted.')
  }
}

export async function chooseOPFSStorage() {
  clearMessages()
  await applyOPFSStorage('Using browser private storage. Recordings are stored privately for this site.')
}

export async function restoreSavedDirectoryOnLoad() {
  try {
    const lastStorageKind = loadPersistedStorageKind()
    const handle = supportsLocalFileSystem() ? await loadPersistedDirectoryHandle() : undefined
    state.savedDirectory = handle

    if (!supportsLocalFileSystem() && lastStorageKind === 'opfs') {
      await applyOPFSStorage('Restored browser private storage. Ready to record or process existing captures.')
      return
    }

    if (!handle) {
      setStatus('Choose local folder access or browser private storage to begin.')
      return
    }

    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission === 'granted') {
      await applyDirectoryHandle(handle, 'local', 'Restored saved folder permission. Ready to record or process existing captures.')
      return
    }

    setStatus('Use the last folder to continue, choose a new local folder, or use browser private storage.')
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not check saved folder permission.')
  }
}

export async function restoreSavedDirectory() {
  clearMessages()

  if (!state.savedDirectory) {
    setError('No saved folder permission was found.')
    return
  }

  try {
    const permission = await state.savedDirectory.requestPermission({ mode: 'readwrite' })
    if (permission !== 'granted') {
      setError('Permission was not granted for the saved folder.')
      return
    }

    await applyDirectoryHandle(state.savedDirectory, 'local', 'Restored saved folder permission. Ready to record or process existing captures.')
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not restore saved folder permission.')
  }
}

async function applyOPFSStorage(status: string) {
  if (!supportsOPFS()) {
    setError('This browser does not support Origin Private File System storage.')
    return
  }

  try {
    const handle = await navigator.storage.getDirectory()
    await applyDirectoryHandle(handle, 'opfs', status)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Could not open browser private storage.')
  }
}

async function applyDirectoryHandle(handle: FileSystemDirectoryHandle, kind: StorageKind, status: string) {
  state.directory = handle
  state.directoryName = getStorageDisplayName(kind, handle)
  state.storageKind = kind
  persistStorageKind(kind)
  if (kind === 'local') {
    state.savedDirectory = handle
  }
  await refreshRecordings()
  setMode('ready')
  setStatus(status)
}
