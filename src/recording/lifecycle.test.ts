import { describe, expect, it, vi } from 'vitest'
import { pauseRecording, resumeRecording, startRecording } from './lifecycle'
import { state } from '../state'
import { setLiveScreenStream } from '../liveScreenShare'
import {
  FakeDirectoryHandle,
  FakeMediaStream,
  createVideoTrack,
  installFakeMediaStream,
} from '../test/testUtils'
import type { ActiveRecording } from '../types'

class LiveRecordingWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  terminate = vi.fn()
  messages: unknown[] = []

  postMessage(message: unknown) {
    this.messages.push(message)
    if (typeof message === 'object' && message && 'type' in message && message.type === 'start') {
      queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } } as MessageEvent))
    }
  }
}

describe('recording lifecycle', () => {
  it('starts a live recording from the live preview element', async () => {
    installFakeMediaStream()
    vi.stubGlobal('VideoEncoder', class {})
    vi.stubGlobal('VideoFrame', class {})
    vi.stubGlobal('AudioData', class {})
    const workers: LiveRecordingWorker[] = []
    vi.stubGlobal('Worker', class extends LiveRecordingWorker {
      constructor() {
        super()
        workers.push(this)
      }
    })
    const setIntervalSpy = vi.spyOn(window, 'setInterval').mockReturnValue(1)
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval').mockImplementation(() => {})
    const directory = new FakeDirectoryHandle()
    const screenTrack = createVideoTrack({ width: 1920, height: 1080, frameRate: 30 })
    const screenStream = new FakeMediaStream([screenTrack]) as unknown as MediaStream
    state.directory = directory
    state.mode = 'live-recording'
    state.microphoneEnabled = false
    setLiveScreenStream(screenStream)
    document.body.innerHTML = `
      <div id="live-recording-preview" style="width: 960px; height: 540px;">
        <video id="live-screen-video"></video>
        <video id="live-camera-video"></video>
      </div>
    `

    await startRecording()

    expect(state.mode).toBe('live-recording')
    expect(state.recording?.manifest.recordingMode).toBe('live')
    expect(state.recording?.manifest.screen).toEqual({ width: 1920, height: 1080, frameRate: 30 })
    expect(state.recording?.fallbackPumps).toHaveLength(1)
    expect(workers[0].messages[0]).toMatchObject({ type: 'start' })
    expect(await (await directory.getFileHandle(`${state.recording?.id}.recordthing`)).text()).toContain('"recordingMode": "live"')

    setIntervalSpy.mockRestore()
    clearIntervalSpy.mockRestore()
  })

  it('pauses and resumes active live recordings', () => {
    state.recording = {
      id: 'recording-pause',
      manifest: {
        id: 'recording-pause',
        createdAt: '2026-06-03T12:00:00.000Z',
        status: 'recording',
        recordingMode: 'live',
        screenFile: 'screen.webm',
        screen: { width: 1280, height: 720, frameRate: 30 },
      },
      worker: {} as Worker,
      screenStream: new FakeMediaStream() as unknown as MediaStream,
      readers: [],
      startedAt: performance.now(),
      isPaused: false,
      pausedDuration: 0,
    } satisfies ActiveRecording

    pauseRecording()
    expect(state.recording.isPaused).toBe(true)

    resumeRecording()
    expect(state.recording.isPaused).toBe(false)
  })
})
