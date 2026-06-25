import { render as preactRender } from 'preact'
import { describe, expect, it, vi } from 'vitest'
import { RecordingApp, type RecordingAppActions } from './RecordingApp'
import { setLiveScreenStream } from '../liveScreenShare'
import { state } from '../state'
import { FakeDirectoryHandle, FakeMediaStream, createVideoTrack } from '../test/testUtils'

function createActions(): RecordingAppActions {
  return {
    chooseFolder: vi.fn(() => Promise.resolve()),
    chooseOPFSStorage: vi.fn(() => Promise.resolve()),
    restoreSavedDirectory: vi.fn(() => Promise.resolve()),
    startRecording: vi.fn(() => Promise.resolve()),
    stopRecording: vi.fn(() => Promise.resolve()),
    pauseRecording: vi.fn(),
    resumeRecording: vi.fn(),
    openPipWindow: vi.fn(() => Promise.resolve()),
    refreshRecordings: vi.fn(() => Promise.resolve()),
    deleteRecording: vi.fn(() => Promise.resolve()),
    requestPreview: vi.fn(() => Promise.resolve()),
    processSelectedRecording: vi.fn(() => Promise.resolve()),
    registerFileLaunchConsumer: vi.fn(),
    registerServiceWorker: vi.fn(),
    restoreSavedDirectoryOnLoad: vi.fn(() => Promise.resolve()),
    detectSupportedFormats: vi.fn(() => Promise.resolve()),
    primeCameraAndMicrophonePermissions: vi.fn(() => Promise.resolve()),
  }
}

function renderApp(actions = createActions()) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  preactRender(<RecordingApp actions={actions} />, root)
  return { root, actions }
}

describe('RecordingApp UI scenarios', () => {
  it('runs startup integrations and lets the user choose OPFS from setup mode', async () => {
    const { root, actions } = renderApp()

    await vi.waitFor(() => expect(actions.registerServiceWorker).toHaveBeenCalledOnce())
    root.querySelector<HTMLButtonElement>('#choose-opfs')?.click()

    expect(root.textContent).toContain('Start with storage permission')
    expect(actions.registerFileLaunchConsumer).toHaveBeenCalledOnce()
    expect(actions.restoreSavedDirectoryOnLoad).toHaveBeenCalledOnce()
    expect(actions.chooseOPFSStorage).toHaveBeenCalledOnce()
  })

  it('selects an existing recording for processing from ready mode', () => {
    const { root, actions } = renderApp()
    state.mode = 'ready'
    state.directory = new FakeDirectoryHandle()
    state.recordings = [{
      id: 'recording-ui',
      createdAt: '2026-06-03T12:00:00.000Z',
      status: 'finished',
      recordingMode: 'live',
      screenFile: 'screen.webm',
      microphone: true,
      screen: { width: 1280, height: 720, frameRate: 30 },
      totalSize: 2048,
    }]
    state.selectedRecordingId = ''
    preactRender(<RecordingApp actions={actions} />, root)

    root.querySelector<HTMLButtonElement>('.select-recording')?.click()

    expect(state.mode).toBe('processing')
    expect(state.selectedRecordingId).toBe('recording-ui')
    expect(actions.requestPreview).toHaveBeenCalledOnce()
  })

  it('uses Start as the live recording entry', () => {
    const originalStartViewTransition = (document as Document & { startViewTransition?: unknown }).startViewTransition
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: undefined,
    })

    try {
      const { root } = renderApp()
      state.mode = 'ready'
      preactRender(<RecordingApp actions={createActions()} />, root)

      const startButton = root.querySelector<HTMLButtonElement>('#start-recording')
      expect(startButton).toBeInstanceOf(HTMLButtonElement)
      expect(root.querySelector('#start-live-recording')).toBeNull()
      startButton?.click()
      expect(state.mode).toBe('live-recording')
    } finally {
      if (originalStartViewTransition === undefined) {
        delete (document as Document & { startViewTransition?: unknown }).startViewTransition
      } else {
        Object.defineProperty(document, 'startViewTransition', {
          configurable: true,
          value: originalStartViewTransition,
        })
      }
    }
  })

  it('uses the view transition API when available for the live recording entry', () => {
    const originalStartViewTransition = (document as Document & { startViewTransition?: unknown }).startViewTransition
    const startViewTransition = vi.fn((update: () => void) => update())

    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: startViewTransition,
    })

    try {
      const { root } = renderApp()
      state.mode = 'ready'
      preactRender(<RecordingApp actions={createActions()} />, root)

      root.querySelector<HTMLButtonElement>('#start-recording')?.click()

      expect(startViewTransition).toHaveBeenCalledOnce()
      expect(state.mode).toBe('live-recording')
    } finally {
      if (originalStartViewTransition === undefined) {
        delete (document as Document & { startViewTransition?: unknown }).startViewTransition
      } else {
        Object.defineProperty(document, 'startViewTransition', {
          configurable: true,
          value: originalStartViewTransition,
        })
      }
    }
  })

  it('renders the live recording screen with preview videos, centered share button, and settings', () => {
    const { root } = renderApp()
    state.mode = 'live-recording'
    preactRender(<RecordingApp actions={createActions()} />, root)

    expect(root.querySelector('.sidebar')).toBeNull()
    expect(root.querySelector('.live-recording-screen')).toBeInstanceOf(HTMLElement)
    expect(root.querySelector('#live-recording-preview')).toBeInstanceOf(HTMLElement)
    expect(root.querySelector('#live-screen-video')).toBeInstanceOf(HTMLVideoElement)
    expect(root.querySelector('#live-preview-mode-camera-and-screen')).toBeInstanceOf(HTMLButtonElement)
    expect(root.querySelector('#live-preview-mode-screen-only')).toBeInstanceOf(HTMLButtonElement)
    expect(root.querySelector('#live-preview-mode-camera-only')).toBeInstanceOf(HTMLButtonElement)
    expect(root.querySelector('#live-camera-video')?.classList.contains('invisible')).toBe(true)
    expect(root.querySelector('#share-live-screen')?.textContent).toBe('Share screen')
    expect(root.querySelector('#live-settings-button')?.textContent).toBe('Settings')
    expect(root.querySelector('.live-settings')?.parentElement).toBe(root)
    expect(root.textContent).toContain('Show camera')
    expect(root.textContent).toContain('Record microphone')
    expect(root.textContent).toContain('Camera position')
  })

  it('hides camera mode and position controls when camera is disabled in live mode', () => {
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = false
    state.previewMode = 'camera-and-screen'
    preactRender(<RecordingApp actions={createActions()} />, root)

    expect(state.previewMode).toBe('screen-only')
    expect(root.querySelector('#live-preview-mode-camera-and-screen')).toBeNull()
    expect(root.querySelector('#live-preview-mode-camera-only')).toBeNull()
    expect(root.querySelector('#live-preview-mode-screen-only')).toBeNull()
    expect(root.querySelector('.live-corner-grid')).toBeNull()
    expect(root.textContent).not.toContain('Camera position')
  })

  it('switches live preview modes between camera and screen layouts', async () => {
    const track = createVideoTrack()
    const stream = new FakeMediaStream([track]) as unknown as MediaStream
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => Promise.resolve(stream)) },
    })
    const srcObjects = new WeakMap<HTMLMediaElement, MediaStream | null>()
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get() {
        return srcObjects.get(this) ?? null
      },
      set(value: MediaStream | null) {
        srcObjects.set(this, value)
      },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    state.selectedCorner = 'bottom-right'
    preactRender(<RecordingApp actions={createActions()} />, root)

    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    expect(root.querySelector('#live-screen-video')?.classList.contains('invisible')).toBe(false)
    expect(root.querySelector('#live-camera-video')?.classList.contains('live-camera-bottom-right')).toBe(true)

    root.querySelector<HTMLButtonElement>('#live-preview-mode-screen-only')?.click()
    await vi.waitFor(() => expect(root.querySelector('#live-camera-video')?.classList.contains('invisible')).toBe(true))
    expect(root.querySelector('#live-screen-video')?.classList.contains('invisible')).toBe(false)

    root.querySelector<HTMLButtonElement>('#live-preview-mode-camera-only')?.click()
    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    expect(root.querySelector('#live-camera-video')?.classList.contains('live-camera-fullscreen')).toBe(true)
    expect(root.querySelector('#live-screen-video')?.classList.contains('invisible')).toBe(true)

    root.querySelector<HTMLButtonElement>('#live-preview-mode-camera-and-screen')?.click()
    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    expect(root.querySelector('#live-camera-video')?.classList.contains('live-camera-bottom-right')).toBe(true)
    expect(root.querySelector('#live-screen-video')?.classList.contains('invisible')).toBe(false)
  })

  it('starts and stops the live camera preview from the camera toggle', async () => {
    const track = createVideoTrack()
    const stream = new FakeMediaStream([track]) as unknown as MediaStream
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => Promise.resolve(stream)) },
    })
    const srcObjects = new WeakMap<HTMLMediaElement, MediaStream | null>()
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get() {
        return srcObjects.get(this) ?? null
      },
      set(value: MediaStream | null) {
        srcObjects.set(this, value)
      },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    preactRender(<RecordingApp actions={createActions()} />, root)

    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    const video = root.querySelector<HTMLVideoElement>('#live-camera-video')
    await vi.waitFor(() => expect(video?.srcObject).toBe(stream))

    root.querySelector<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')?.click()

    await vi.waitFor(() => expect(track.stopped).toBe(true))
    expect(root.querySelector('#live-camera-video')?.classList.contains('invisible')).toBe(true)
  })

  it('opens PiP for live screen sharing and displays the selected stream', async () => {
    const firstTrack = createVideoTrack({ width: 1920, height: 1080 })
    const firstStream = new FakeMediaStream([firstTrack]) as unknown as MediaStream
    const srcObjects = new WeakMap<HTMLMediaElement, MediaStream | null>()
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get() {
        return srcObjects.get(this) ?? null
      },
      set(value: MediaStream | null) {
        srcObjects.set(this, value)
      },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const actions = createActions()
    const { root } = renderApp(actions)
    state.mode = 'live-recording'
    state.cameraEnabled = false
    preactRender(<RecordingApp actions={actions} />, root)

    const preview = root.querySelector<HTMLDivElement>('#live-recording-preview')
    const liveScreen = root.querySelector<HTMLElement>('.live-recording-screen')
    const screenVideo = root.querySelector<HTMLVideoElement>('#live-screen-video')
    if (!preview || !liveScreen || !screenVideo) throw new Error('Expected live screen preview and video.')
    Object.defineProperty(liveScreen, 'clientWidth', { configurable: true, value: 1280 })
    Object.defineProperty(liveScreen, 'clientHeight', { configurable: true, value: 720 })
    root.querySelector<HTMLButtonElement>('#share-live-screen')?.click()

    expect(actions.openPipWindow).toHaveBeenCalledWith('live-screen-share')
    setLiveScreenStream(firstStream)
    await vi.waitFor(() => expect(screenVideo?.srcObject).toBe(firstStream))
    Object.defineProperty(screenVideo, 'videoWidth', { configurable: true, value: 1920 })
    Object.defineProperty(screenVideo, 'videoHeight', { configurable: true, value: 1080 })
    screenVideo?.dispatchEvent(new Event('loadedmetadata'))
    expect(preview?.style.width).toBe('1280px')
    expect(preview?.style.height).toBe('720px')
    expect(root.querySelector('#share-live-screen')).toBeNull()
    const reshareButton = root.querySelector<HTMLButtonElement>('#reshare-live-screen')
    expect(reshareButton).toBeInstanceOf(HTMLButtonElement)

    reshareButton?.click()

    expect(actions.openPipWindow).toHaveBeenCalledTimes(2)
    expect(actions.openPipWindow).toHaveBeenLastCalledWith('live-screen-share')
  })

  it('updates live recording camera settings', async () => {
    const track = createVideoTrack()
    const stream = new FakeMediaStream([track]) as unknown as MediaStream
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => Promise.resolve(stream)) },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    state.selectedCorner = 'bottom-right'
    state.previewMode = 'camera-and-screen'
    preactRender(<RecordingApp actions={createActions()} />, root)

    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    expect(root.querySelector('#live-camera-video')?.classList.contains('live-camera-bottom-right')).toBe(true)
    root.querySelectorAll<HTMLButtonElement>('.live-corner-grid .corner')[0]?.click()
    root.querySelector<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')?.click()

    expect(state.cameraEnabled).toBe(false)
    expect(state.selectedCorner).toBe('top-left')
    expect(state.previewMode).toBe('screen-only')
    await vi.waitFor(() => expect(root.querySelector('#live-preview-mode-camera-and-screen')).toBeNull())
    await vi.waitFor(() => expect(root.querySelector('.live-corner-grid')).toBeNull())
    await vi.waitFor(() => expect(root.querySelector('#live-camera-video')?.classList.contains('invisible')).toBe(true))

    root.querySelector<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')?.click()

    expect(state.cameraEnabled).toBe(true)
    expect(state.previewMode).toBe('camera-and-screen')
    await vi.waitFor(() => expect(root.querySelector('#live-preview-mode-camera-and-screen')).toBeInstanceOf(HTMLButtonElement))
  })

  it('updates microphone capture from live recording settings', () => {
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    state.microphoneEnabled = true
    preactRender(<RecordingApp actions={createActions()} />, root)

    const checkboxes = root.querySelectorAll<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')
    checkboxes[1]?.click()

    expect(state.microphoneEnabled).toBe(false)
  })

  it('resizes live camera radius from corners and size from borders', async () => {
    const track = createVideoTrack()
    const stream = new FakeMediaStream([track]) as unknown as MediaStream
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(() => Promise.resolve(stream)) },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    preactRender(<RecordingApp actions={createActions()} />, root)

    await vi.waitFor(() => expect(root.querySelector<HTMLVideoElement>('#live-camera-video')).toBeInstanceOf(HTMLVideoElement))
    const preview = root.querySelector<HTMLDivElement>('#live-recording-preview')
    const camera = root.querySelector<HTMLVideoElement>('#live-camera-video')
    if (!preview || !camera) throw new Error('Expected live camera preview.')
    Object.defineProperty(preview, 'clientWidth', { configurable: true, value: 640 })
    Object.defineProperty(preview, 'clientHeight', { configurable: true, value: 360 })
    Object.defineProperty(camera, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        left: 100,
        top: 50,
        right: 300,
        bottom: 250,
        width: 200,
        height: 200,
        x: 100,
        y: 50,
        toJSON: () => {},
      }),
    })
    camera.setPointerCapture = vi.fn()
    camera.releasePointerCapture = vi.fn()
    camera.hasPointerCapture = vi.fn(() => true)

    camera.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 102, clientY: 52 }))
    expect(camera.classList.contains('live-camera-resize-radius-nwse')).toBe(true)

    camera.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 102, clientY: 52 }))
    camera.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 122, clientY: 52 }))
    expect(camera.style.getPropertyValue('--live-camera-border-radius')).toBe('20px')
    camera.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 122, clientY: 52 }))

    camera.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 299, clientY: 150 }))
    expect(camera.classList.contains('live-camera-resize-size-ew')).toBe(true)

    camera.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, clientX: 299, clientY: 150 }))
    camera.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: 329, clientY: 150 }))
    expect(camera.style.getPropertyValue('--live-camera-size')).toBe('230px')
  })

  it('shows processing without camera positioning controls', () => {
    const { root } = renderApp()
    state.mode = 'processing'
    state.recordings = [{
      id: 'recording-live',
      createdAt: '2026-06-03T12:00:00.000Z',
      status: 'finished',
      recordingMode: 'live',
      screenFile: 'live.webm',
      screen: { width: 1280, height: 720, frameRate: 30 },
      totalSize: 2048,
    }]
    state.selectedRecordingId = 'recording-live'
    preactRender(<RecordingApp actions={createActions()} />, root)

    expect(root.querySelector('#preview-video')).toBeInstanceOf(HTMLVideoElement)
    expect(root.querySelector('.corner-grid')).toBeNull()
    expect(root.textContent).not.toContain('Include camera feed')
    expect(root.textContent).not.toContain('Camera position')
    expect(root.textContent).toContain('Final format')
  })
})
