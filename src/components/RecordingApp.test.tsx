import { render as preactRender } from 'preact'
import { describe, expect, it, vi } from 'vitest'
import { RecordingApp, type RecordingAppActions } from './RecordingApp'
import { state } from '../state'
import { FakeDirectoryHandle } from '../test/testUtils'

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

  it('starts recording from the prepared recording controls', () => {
    const { root, actions } = renderApp()
    state.mode = 'recording'
    preactRender(<RecordingApp actions={actions} />, root)

    root.querySelector<HTMLButtonElement>('.record-toggle')?.click()

    expect(root.textContent).toContain('Ready to record')
    expect(actions.startRecording).toHaveBeenCalledOnce()
  })
})
