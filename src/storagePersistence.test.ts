import { describe, expect, it } from 'vitest'
import { getStorageDisplayName, loadPersistedStorageKind, persistStorageKind } from './storagePersistence'
import { FakeDirectoryHandle } from './test/testUtils'

describe('storage persistence helpers', () => {
  it('persists only valid storage kinds in localStorage', () => {
    persistStorageKind('opfs')
    expect(loadPersistedStorageKind()).toBe('opfs')

    localStorage.setItem('recorder-last-storage-kind', 'invalid')
    expect(loadPersistedStorageKind()).toBeUndefined()
  })

  it('uses user-facing storage names for local folders and OPFS', () => {
    const directory = new FakeDirectoryHandle('Captures')

    expect(getStorageDisplayName('local', directory)).toBe('Captures')
    expect(getStorageDisplayName('opfs', directory)).toBe('Browser private storage')
  })
})
