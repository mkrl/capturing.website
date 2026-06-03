import { describe, expect, it, vi } from 'vitest'
import { pauseRecording, prepareRecording, resumeRecording, startRecording } from './lifecycle'
import { state } from '../state'
import {
  FakeDirectoryHandle,
  FakeMediaRecorder,
  FakeMediaStream,
  createAudioTrack,
  createVideoTrack,
  installFakeMediaRecorder,
  installFakeMediaStream,
} from '../test/testUtils'
import type { ActiveRecording, PreparedCapture } from '../types'

function installMediaDevices(capture: PreparedCapture) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getDisplayMedia: vi.fn(() => Promise.resolve(capture.screenStream)),
      getUserMedia: vi.fn((constraints: MediaStreamConstraints) => {
        if (constraints.video) return Promise.resolve(capture.cameraStream)
        return Promise.resolve(capture.microphoneStream)
      }),
    },
  })
}

function createCapture(): PreparedCapture {
  const screenTrack = createVideoTrack({ width: 1920, height: 1080, frameRate: 30 })
  const cameraTrack = createVideoTrack({ width: 1280, height: 720, frameRate: 30 })
  const microphoneTrack = createAudioTrack({ sampleRate: 48000, channelCount: 1 })
  const screenStream = new FakeMediaStream([screenTrack])
  const cameraStream = new FakeMediaStream([cameraTrack])
  const microphoneStream = new FakeMediaStream([microphoneTrack])

  return {
    screenStream: screenStream as unknown as MediaStream,
    cameraStream: cameraStream as unknown as MediaStream,
    microphoneStream: microphoneStream as unknown as MediaStream,
    screenTrack: screenTrack as unknown as MediaStreamTrack,
    cameraTrack: cameraTrack as unknown as MediaStreamTrack,
    microphoneTrack: microphoneTrack as unknown as MediaStreamTrack,
    screenSettings: screenTrack.getSettings(),
    cameraSettings: cameraTrack.getSettings(),
  }
}

describe('recording lifecycle', () => {
  it('prepares screen, camera, and microphone streams for a user recording', async () => {
    installFakeMediaStream()
    installFakeMediaRecorder()
    const capture = createCapture()
    installMediaDevices(capture)
    state.directory = new FakeDirectoryHandle()

    await prepareRecording()

    expect(state.mode).toBe('recording')
    expect(state.preparedCapture?.screenSettings.width).toBe(1920)
    expect(state.preparedCapture?.cameraTrack).toBe(capture.cameraTrack)
    expect(state.preparedCapture?.microphoneTrack).toBe(capture.microphoneTrack)
    expect(state.status).toBe('Screen shared. Use the record button to start recording.')
  })

  it('starts a MediaRecorder fallback recording and writes its manifest', async () => {
    installFakeMediaStream()
    installFakeMediaRecorder()
    Reflect.deleteProperty(window, 'MediaStreamTrackProcessor')
    Reflect.deleteProperty(window, 'VideoEncoder')
    Reflect.deleteProperty(window, 'VideoFrame')
    Reflect.deleteProperty(window, 'AudioData')
    const directory = new FakeDirectoryHandle()
    state.directory = directory
    state.preparedCapture = createCapture()

    await startRecording()

    expect(state.recording?.pipeline).toBe('mediarecorder')
    expect(state.recording?.mediaRecorders).toHaveLength(2)
    expect(await (await directory.getFileHandle(`${state.recording?.id}.recordthing`)).text()).toContain('"status": "recording"')
  })

  it('pauses and resumes active media recorders', () => {
    const recorder = new FakeMediaRecorder()
    recorder.start()
    state.recording = {
      id: 'recording-pause',
      manifest: {
        id: 'recording-pause',
        createdAt: '2026-06-03T12:00:00.000Z',
        status: 'recording',
        screenFile: 'screen.webm',
        screen: { width: 1280, height: 720, frameRate: 30 },
      },
      pipeline: 'mediarecorder',
      screenStream: new FakeMediaStream() as unknown as MediaStream,
      readers: [],
      mediaRecorders: [{ recorder: recorder as unknown as MediaRecorder, writable: {} as FileSystemWritableFileStream, pending: Promise.resolve() }],
      startedAt: performance.now(),
      isPaused: false,
      pausedDuration: 0,
    } satisfies ActiveRecording

    pauseRecording()
    expect(state.recording.isPaused).toBe(true)
    expect(recorder.state).toBe('paused')

    resumeRecording()
    expect(state.recording.isPaused).toBe(false)
    expect(recorder.state).toBe('recording')
  })
})
