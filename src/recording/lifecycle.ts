import {
  supportsRecordingPipeline,
  supportsTrackProcessorPipeline,
  supportsWebCodecsPipeline,
} from '../capabilities'
import { closePipWindow } from '../pip'
import { requestPreview } from '../processing/actions'
import { refreshRecordings, writeManifest } from '../recordings'
import { clearMessages, commit, setError, setMode, setStatus, state } from '../state'
import { createRecordingId, normalizeFrameRate } from '../util'
import {
  createMediaRecorderFileWriter,
  pipeAudioContextToWorker,
  pipeAudioTrackToWorker,
  pipeTrackToWorker,
  pipeVideoElementToWorker,
  stopMediaRecorderFileWriter,
  waitForRecorder,
  waitForStop,
} from '../workerPipes'
import type { ActiveRecording, PreparedCapture, RecordingManifest } from '../types'

export async function prepareRecording() {
  clearMessages()

  if (!state.directory) {
    setError('Choose a writable folder before recording.')
    return
  }

  if (!supportsRecordingPipeline()) {
    setError('This browser needs Screen Capture plus either MediaStreamTrackProcessor/WebCodecs or MediaRecorder support.')
    return
  }

  let screenStream: MediaStream | undefined
  let cameraStream: MediaStream | undefined
  let microphoneStream: MediaStream | undefined

  try {
    cleanupPreparedCapture()

    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    })
    const screenTrack = screenStream.getVideoTracks()[0]
    const screenSettings = screenTrack.getSettings()

    let cameraTrack: MediaStreamTrack | undefined
    let cameraSettings: MediaTrackSettings | undefined
    let microphoneTrack: MediaStreamTrack | undefined

    if (state.cameraEnabled) {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
        audio: false,
      })
      cameraTrack = cameraStream.getVideoTracks()[0]
      cameraSettings = cameraTrack.getSettings()
    }

    if (state.microphoneEnabled) {
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })
      microphoneTrack = microphoneStream.getAudioTracks()[0]
    }

    state.preparedCapture = {
      screenStream,
      cameraStream,
      microphoneStream,
      screenTrack,
      cameraTrack,
      microphoneTrack,
      screenSettings,
      cameraSettings,
    }

    screenTrack.addEventListener(
      'ended',
      () => {
        if (!state.recording) {
          cleanupPreparedCapture()
          setStatus('Screen sharing ended before recording started.')
        }
      },
      { once: true },
    )

    setMode('recording')
    setStatus('Screen shared. Use the record button to start recording.')
  } catch (error) {
    screenStream?.getTracks().forEach((track) => track.stop())
    cameraStream?.getTracks().forEach((track) => track.stop())
    microphoneStream?.getTracks().forEach((track) => track.stop())
    closePipWindow()
    setError(error instanceof Error ? error.message : 'Unable to prepare recording.')
  }
}

export async function startRecording() {
  clearMessages()

  if (!state.directory) {
    setError('Choose a writable folder before recording.')
    return
  }

  const capture = state.preparedCapture
  if (!capture) {
    setError('Share your screen before starting the recording.')
    return
  }

  try {
    const {
      screenStream,
      cameraStream,
      microphoneStream,
      screenTrack,
      cameraTrack,
      microphoneTrack,
      screenSettings,
      cameraSettings,
    } = capture
    const id = createRecordingId()
    const manifest: RecordingManifest = {
      id,
      createdAt: new Date().toISOString(),
      status: 'recording',
      screenFile: `${id}.screen.webm`,
      cameraFile: cameraTrack ? `${id}.camera.webm` : undefined,
      microphone: Boolean(microphoneTrack),
      screen: {
        width: screenSettings.width || 1920,
        height: screenSettings.height || 1080,
        frameRate: normalizeFrameRate(screenSettings.frameRate),
      },
      camera: cameraTrack
        ? {
            width: cameraSettings?.width || 1280,
            height: cameraSettings?.height || 720,
            frameRate: normalizeFrameRate(cameraSettings?.frameRate),
          }
        : undefined,
    }

    await writeManifest(manifest)

    if (!supportsTrackProcessorPipeline() && supportsWebCodecsPipeline()) {
      await startElementWebCodecsRecording(manifest, capture)
      return
    }

    if (!supportsTrackProcessorPipeline()) {
      await startMediaRecorderRecording(manifest, capture)
      return
    }

    const worker = new Worker(new URL('../recordingWorker.ts', import.meta.url), { type: 'module' })
    const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
    const cameraFile = manifest.cameraFile ? await state.directory.getFileHandle(manifest.cameraFile, { create: true }) : undefined
    const ready = waitForRecorder(worker)
    worker.postMessage({
      type: 'start',
      streams: [
        {
          id: 'screen',
          fileHandle: screenFile,
          width: manifest.screen.width,
          height: manifest.screen.height,
          frameRate: manifest.screen.frameRate,
          audio: microphoneTrack
            ? {
                sampleRate: microphoneTrack.getSettings().sampleRate || 48000,
                numberOfChannels: microphoneTrack.getSettings().channelCount || 1,
              }
            : undefined,
        },
        ...(cameraFile && manifest.camera
          ? [
              {
                id: 'camera',
                fileHandle: cameraFile,
                width: manifest.camera.width,
                height: manifest.camera.height,
                frameRate: manifest.camera.frameRate,
              },
            ]
          : []),
      ],
    })

    await ready

    const readers = [
      pipeTrackToWorker(screenTrack, worker, 'screen'),
      ...(cameraTrack ? [pipeTrackToWorker(cameraTrack, worker, 'camera')] : []),
      ...(microphoneTrack ? [pipeAudioTrackToWorker(microphoneTrack, worker, 'screen')] : []),
    ]

    state.recording = {
      id,
      manifest,
      pipeline: 'webcodecs',
      worker,
      screenStream,
      cameraStream,
      microphoneStream,
      readers,
      startedAt: performance.now(),
      isPaused: false,
      pausedDuration: 0,
    }
    state.preparedCapture = undefined
    screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
    setMode('recording')
    setStatus(`Recording ${id}. Keep this tab open for the most complete final header.`)
  } catch (error) {
    stopTracks()
    cleanupPreparedCapture()
    setError(error instanceof Error ? error.message : 'Unable to start recording.')
  }
}

export async function stopRecording() {
  const recording = state.recording

  if (!recording) {
    return
  }

  state.status = 'Stopping encoders and finalizing files...'
  commit()

  if (recording.pipeline === 'mediarecorder') {
    await stopMediaRecorderRecording(recording)
    return
  }

  recording.fallbackPumps?.forEach((pump) => pump.stop())
  recording.readers.forEach((reader) => void reader.cancel())
  stopTracks()

  try {
    if (!recording.worker) {
      throw new Error('Recording worker is not available.')
    }
    const stopped = waitForStop(recording.worker)
    recording.worker.postMessage({ type: 'stop' })
    await stopped

    recording.manifest.status = 'finished'
    await writeManifest(recording.manifest)
    await refreshRecordings()
    state.selectedRecordingId = recording.id
    state.includeCamera = Boolean(recording.manifest.cameraFile)
    state.recording = undefined
    closePipWindow()
    setMode('processing')
    setStatus('Recording finalized. Choose the camera placement and render the final composition.')
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to finalize recording.')
  }
}

export function pauseRecording() {
  const recording = state.recording
  if (!recording || recording.isPaused) return

  recording.isPaused = true
  recording.pausedAt = performance.now()

  if (recording.pipeline === 'mediarecorder') {
    recording.mediaRecorders?.forEach(({ recorder }) => {
      if (recorder.state === 'recording') recorder.pause()
    })
  }

  commit()
}

export function resumeRecording() {
  const recording = state.recording
  if (!recording || !recording.isPaused) return

  if (recording.pausedAt !== undefined) {
    recording.pausedDuration += performance.now() - recording.pausedAt
    recording.pausedAt = undefined
  }
  recording.isPaused = false

  if (recording.pipeline === 'mediarecorder') {
    recording.mediaRecorders?.forEach(({ recorder }) => {
      if (recorder.state === 'paused') recorder.resume()
    })
  }

  commit()
}

async function startElementWebCodecsRecording(manifest: RecordingManifest, capture: PreparedCapture) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const {
    screenStream,
    cameraStream,
    microphoneStream,
    screenTrack,
    cameraTrack,
    microphoneTrack,
  } = capture
  const worker = new Worker(new URL('../recordingWorker.ts', import.meta.url), { type: 'module' })
  const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
  const cameraFile = manifest.cameraFile ? await state.directory.getFileHandle(manifest.cameraFile, { create: true }) : undefined
  const ready = waitForRecorder(worker)

  worker.postMessage({
    type: 'start',
    streams: [
      {
        id: 'screen',
        fileHandle: screenFile,
        width: manifest.screen.width,
        height: manifest.screen.height,
        frameRate: manifest.screen.frameRate,
        audio: microphoneTrack
          ? {
              sampleRate: microphoneTrack.getSettings().sampleRate || 48000,
              numberOfChannels: microphoneTrack.getSettings().channelCount || 1,
            }
          : undefined,
      },
      ...(cameraFile && manifest.camera
        ? [
            {
              id: 'camera',
              fileHandle: cameraFile,
              width: manifest.camera.width,
              height: manifest.camera.height,
              frameRate: manifest.camera.frameRate,
            },
          ]
        : []),
    ],
  })

  await ready

  const fallbackPumps = [
    await pipeVideoElementToWorker(screenTrack, worker, 'screen', manifest.screen.frameRate),
    ...(cameraTrack && manifest.camera
      ? [await pipeVideoElementToWorker(cameraTrack, worker, 'camera', manifest.camera.frameRate)]
      : []),
    ...(microphoneTrack ? [pipeAudioContextToWorker(microphoneTrack, worker, 'screen')] : []),
  ]

  state.recording = {
    id: manifest.id,
    manifest,
    pipeline: 'webcodecs',
    worker,
    screenStream,
    cameraStream,
    microphoneStream,
    readers: [],
    fallbackPumps,
    startedAt: performance.now(),
    isPaused: false,
    pausedDuration: 0,
  }
  state.preparedCapture = undefined
  screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
  setMode('recording')
  setStatus(`Recording ${manifest.id} with WebCodecs fallback.`)
}

async function startMediaRecorderRecording(manifest: RecordingManifest, capture: PreparedCapture) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const { screenStream, cameraStream, microphoneStream, screenTrack } = capture
  const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
  const screenWritable = await screenFile.createWritable({ keepExistingData: false })
  const screenTracks = [
    ...screenStream.getVideoTracks(),
    ...(microphoneStream?.getAudioTracks() ?? []),
  ]
  const mediaRecorders = [
    createMediaRecorderFileWriter(new MediaStream(screenTracks), screenWritable),
  ]

  if (cameraStream && manifest.cameraFile) {
    const cameraFile = await state.directory.getFileHandle(manifest.cameraFile, { create: true })
    const cameraWritable = await cameraFile.createWritable({ keepExistingData: false })
    mediaRecorders.push(createMediaRecorderFileWriter(cameraStream, cameraWritable))
  }

  mediaRecorders.forEach((writer) => writer.recorder.start(1000))

  state.recording = {
    id: manifest.id,
    manifest,
    pipeline: 'mediarecorder',
    screenStream,
    cameraStream,
    microphoneStream,
    readers: [],
    mediaRecorders,
    startedAt: performance.now(),
    isPaused: false,
    pausedDuration: 0,
  }
  state.preparedCapture = undefined
  screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
  setMode('recording')
  setStatus(`Recording ${manifest.id} with MediaRecorder fallback.`)
}

async function stopMediaRecorderRecording(recording: ActiveRecording) {
  const mediaRecorders = recording.mediaRecorders ?? []

  try {
    await Promise.all(mediaRecorders.map(stopMediaRecorderFileWriter))
    stopTracks()

    recording.manifest.status = 'finished'
    await writeManifest(recording.manifest)
    await refreshRecordings()
    state.selectedRecordingId = recording.id
    state.includeCamera = Boolean(recording.manifest.cameraFile)
    state.recording = undefined
    closePipWindow()
    setMode('processing')
    setStatus('Recording finalized with MediaRecorder fallback. Choose the camera placement and render the final composition.')
    await requestPreview()
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to finalize MediaRecorder recording.')
  }
}

function stopTracks() {
  state.recording?.screenStream.getTracks().forEach((track) => track.stop())
  state.recording?.cameraStream?.getTracks().forEach((track) => track.stop())
  state.recording?.microphoneStream?.getTracks().forEach((track) => track.stop())
}

function cleanupPreparedCapture() {
  state.preparedCapture?.screenStream.getTracks().forEach((track) => track.stop())
  state.preparedCapture?.cameraStream?.getTracks().forEach((track) => track.stop())
  state.preparedCapture?.microphoneStream?.getTracks().forEach((track) => track.stop())
  state.preparedCapture = undefined
  closePipWindow()
  commit()
}
