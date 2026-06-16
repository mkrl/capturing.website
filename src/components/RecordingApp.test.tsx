import { render as preactRender } from 'preact'
import { describe, expect, it, vi } from 'vitest'
import { RecordingApp, type RecordingAppActions } from './RecordingApp'
import { state } from '../state'
import { FakeDirectoryHandle, FakeMediaStream, createVideoTrack } from '../test/testUtils'
import { htmlInCanvasSupported } from '../capabilities'

function createActions(): RecordingAppActions {
  return {
    chooseFolder: vi.fn(() => Promise.resolve()),
    chooseOPFSStorage: vi.fn(() => Promise.resolve()),
    restoreSavedDirectory: vi.fn(() => Promise.resolve()),
    prepareRecording: vi.fn(() => Promise.resolve()),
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
      screenFile: 'screen.webm',
      cameraFile: 'camera.webm',
      microphone: true,
      screen: { width: 1280, height: 720, frameRate: 30 },
      totalSize: 2048,
    }]
    state.selectedRecordingId = ''
    preactRender(<RecordingApp actions={actions} />, root)

    root.querySelector<HTMLButtonElement>('.select-recording')?.click()

    expect(state.mode).toBe('processing')
    expect(state.selectedRecordingId).toBe('recording-ui')
    expect(state.includeCamera).toBe(true)
    expect(actions.requestPreview).toHaveBeenCalledOnce()
  })

  it('shows the live recording entry only when html-in-canvas is supported', () => {
    const { root } = renderApp()
    state.mode = 'ready'
    preactRender(<RecordingApp actions={createActions()} />, root)

    const liveButton = root.querySelector<HTMLButtonElement>('#start-live-recording')
    if (htmlInCanvasSupported) {
      expect(liveButton).toBeInstanceOf(HTMLButtonElement)
      liveButton?.click()
      expect(state.mode).toBe('live-recording')
    } else {
      expect(liveButton).toBeNull()
    }
  })

  it('renders the live recording screen with canvas, centered share button, and settings', () => {
    const { root } = renderApp()
    state.mode = 'live-recording'
    preactRender(<RecordingApp actions={createActions()} />, root)

    expect(root.querySelector('.sidebar')).toBeNull()
    expect(root.querySelector('.live-recording-screen')).toBeInstanceOf(HTMLElement)
    const canvas = root.querySelector('#live-recording-canvas')
    expect(canvas).toBeInstanceOf(HTMLCanvasElement)
    expect(canvas?.hasAttribute('layoutsubtree')).toBe(true)
    expect(root.querySelector('#live-camera-video')).toBeInstanceOf(HTMLVideoElement)
    expect(root.querySelector('#share-live-screen')?.textContent).toBe('Share screen')
    expect(root.querySelector('#live-settings-button')?.textContent).toBe('Settings')
    expect(root.textContent).toContain('Show camera')
    expect(root.textContent).toContain('Camera position')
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

    const video = root.querySelector<HTMLVideoElement>('#live-camera-video')
    await vi.waitFor(() => expect(video?.srcObject).toBe(stream))

    root.querySelector<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')?.click()

    await vi.waitFor(() => expect(track.stopped).toBe(true))
    expect(video?.srcObject).toBeNull()
  })

  it('shares and reshares the screen from live recording controls', async () => {
    const firstTrack = createVideoTrack({ width: 1920, height: 1080 })
    const secondTrack = createVideoTrack({ width: 2560, height: 1440 })
    const firstStream = new FakeMediaStream([firstTrack]) as unknown as MediaStream
    const secondStream = new FakeMediaStream([secondTrack]) as unknown as MediaStream
    const getDisplayMedia = vi.fn()
      .mockResolvedValueOnce(firstStream)
      .mockResolvedValueOnce(secondStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia },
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
    state.cameraEnabled = false
    preactRender(<RecordingApp actions={createActions()} />, root)

    const canvas = root.querySelector<HTMLCanvasElement>('#live-recording-canvas')
    const liveScreen = root.querySelector<HTMLElement>('.live-recording-screen')
    const screenVideo = root.querySelector<HTMLVideoElement>('#live-screen-video')
    if (!canvas || !liveScreen || !screenVideo) throw new Error('Expected live screen canvas and video.')
    Object.defineProperty(liveScreen, 'clientWidth', { configurable: true, value: 1280 })
    Object.defineProperty(liveScreen, 'clientHeight', { configurable: true, value: 720 })
    root.querySelector<HTMLButtonElement>('#share-live-screen')?.click()

    await vi.waitFor(() => expect(screenVideo?.srcObject).toBe(firstStream))
    Object.defineProperty(screenVideo, 'videoWidth', { configurable: true, value: 1920 })
    Object.defineProperty(screenVideo, 'videoHeight', { configurable: true, value: 1080 })
    screenVideo?.dispatchEvent(new Event('loadedmetadata'))
    expect(canvas?.width).toBe(1920)
    expect(canvas?.height).toBe(1080)
    expect(canvas?.style.width).toBe('1280px')
    expect(canvas?.style.height).toBe('720px')
    expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false })
    expect(root.querySelector('#share-live-screen')).toBeNull()
    const reshareButton = root.querySelector<HTMLButtonElement>('#reshare-live-screen')
    expect(reshareButton).toBeInstanceOf(HTMLButtonElement)

    reshareButton?.click()

    await vi.waitFor(() => expect(screenVideo?.srcObject).toBe(secondStream))
    expect(firstTrack.stopped).toBe(true)
    expect(getDisplayMedia).toHaveBeenCalledTimes(2)
  })

  it('updates live recording camera settings', () => {
    const { root } = renderApp()
    state.mode = 'live-recording'
    state.cameraEnabled = true
    state.selectedCorner = 'bottom-right'
    preactRender(<RecordingApp actions={createActions()} />, root)

    expect(root.querySelector('#live-camera-frame')?.classList.contains('live-camera-bottom-right')).toBe(true)
    root.querySelector<HTMLInputElement>('.live-settings-dropdown input[type="checkbox"]')?.click()
    root.querySelectorAll<HTMLButtonElement>('.live-corner-grid .corner')[0]?.click()

    expect(state.cameraEnabled).toBe(false)
    expect(state.selectedCorner).toBe('top-left')
    expect(root.querySelector('#live-camera-frame')?.classList.contains('live-camera-top-left')).toBe(true)
  })

  it('shows live recordings without camera positioning controls', () => {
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
    expect(root.querySelector('#preview-canvas')).toBeNull()
    expect(root.textContent).not.toContain('Include camera feed')
    expect(root.textContent).toContain('Final format')
  })

  it('starts recording from the prepared recording controls', () => {
    const { root, actions } = renderApp()
    state.mode = 'recording'
    preactRender(<RecordingApp actions={actions} />, root)

    root.querySelector<HTMLButtonElement>('.record-toggle')?.click()

    expect(root.textContent).toContain('Ready to record')
    expect(actions.startRecording).toHaveBeenCalledOnce()
  })
})
