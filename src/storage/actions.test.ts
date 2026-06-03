import { describe, expect, it, vi } from 'vitest'
import { chooseFolder, chooseOPFSStorage, restoreSavedDirectory, restoreSavedDirectoryOnLoad } from './actions'
import { state } from '../state'
import { persistStorageKind } from '../storagePersistence'
import { FakeDirectoryHandle } from '../test/testUtils'

describe.sequential('storage actions', () => {
  it('selects a local folder and moves the app to ready mode', async () => {
    const directory = new FakeDirectoryHandle('Local captures')
    vi.stubGlobal('showDirectoryPicker', vi.fn(() => Promise.resolve(directory)))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const openIndexedDb = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('IndexedDB unavailable')
    })

    await chooseFolder()
    openIndexedDb.mockRestore()

    expect(state.directory).toBe(directory)
    expect(state.directoryName).toBe('Local captures')
    expect(state.storageKind).toBe('local')
    expect(state.mode).toBe('ready')
    expect(state.status).toContain('Folder permission granted')
  })

  it('uses OPFS when local folder access is unavailable or not desired', async () => {
    const directory = new FakeDirectoryHandle('opfs-root')
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { getDirectory: vi.fn(() => Promise.resolve(directory)) },
    })

    await chooseOPFSStorage()

    expect(state.directory).toBe(directory)
    expect(state.directoryName).toBe('Browser private storage')
    expect(state.storageKind).toBe('opfs')
  })

  it('restores a saved local directory after permission is granted', async () => {
    const directory = new FakeDirectoryHandle('Saved captures')
    state.savedDirectory = directory

    await restoreSavedDirectory()

    expect(state.directory).toBe(directory)
    expect(state.mode).toBe('ready')
    expect(state.status).toContain('Restored saved folder permission')
  })

  it('restores OPFS storage on load when that was the last selected storage kind', async () => {
    const directory = new FakeDirectoryHandle('opfs-root')
    persistStorageKind('opfs')
    Reflect.deleteProperty(window, 'showDirectoryPicker')
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { getDirectory: vi.fn(() => Promise.resolve(directory)) },
    })

    await restoreSavedDirectoryOnLoad()

    expect(state.directory).toBe(directory)
    expect(state.directoryName).toBe('Browser private storage')
    expect(state.status).toBe('Restored browser private storage. Ready to record or process existing captures.')
  })
})
