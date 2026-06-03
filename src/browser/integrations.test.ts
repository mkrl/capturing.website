import { describe, expect, it, vi } from 'vitest'
import { registerFileLaunchConsumer, registerServiceWorker } from './integrations'
import { state } from '../state'
import { FakeFileHandle } from '../test/testUtils'
import type { RecordingManifest } from '../types'

describe('browser integrations', () => {
  it('opens launched recording manifests and guides the user to pick the media folder', async () => {
    let consumer: ((params: LaunchParams) => void) | undefined
    const manifest: RecordingManifest = {
      id: 'recording-launch',
      createdAt: '2026-06-03T12:00:00.000Z',
      status: 'finished',
      screenFile: 'screen.webm',
      cameraFile: 'camera.webm',
      screen: { width: 1280, height: 720, frameRate: 30 },
    }
    Object.defineProperty(window, 'launchQueue', {
      configurable: true,
      value: { setConsumer: vi.fn((nextConsumer: (params: LaunchParams) => void) => { consumer = nextConsumer }) },
    })

    registerFileLaunchConsumer()
    consumer?.({ files: [new FakeFileHandle('recording-launch.recordthing', JSON.stringify(manifest))] })

    await vi.waitFor(() => expect(state.selectedRecordingId).toBe('recording-launch'))
    expect(state.includeCamera).toBe(true)
    expect(state.mode).toBe('setup')
    expect(state.status).toContain('Select its recording folder')
  })

  it('registers the service worker on window load', () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration))
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register },
    })

    registerServiceWorker()
    window.dispatchEvent(new Event('load'))

    expect(register).toHaveBeenCalledWith('/sw.js')
  })
})
