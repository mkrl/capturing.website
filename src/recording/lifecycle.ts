import {
  supportsTrackProcessorPipeline,
  supportsWebCodecsPipeline,
} from '../capabilities'
import { closePipWindow } from '../pip'
import { requestPreview } from '../processing/actions'
import { refreshRecordings, writeManifest } from '../recordings'
import { getLiveCameraStream, getLiveScreenStream, stopLiveCameraStream, stopLiveScreenStream } from '../liveScreenShare'
import { clearMessages, commit, setError, setMode, setStatus, state } from '../state'
import { createRecordingId, normalizeFrameRate } from '../util'
import {
  pipeAudioContextToWorker,
  pipeAudioTrackToWorker,
  pipeLivePreviewToWorker,
  waitForRecorder,
  waitForStop,
} from '../workerPipes'
import type { ActiveRecording, RecordingManifest } from '../types'

export async function startRecording() {
  clearMessages()

  if (!state.directory) {
    setError('Choose a writable folder before recording.')
    return
  }

  if (!supportsWebCodecsPipeline()) {
    setError('Live recording needs WebCodecs support so the preview can be encoded in a worker.')
    return
  }

  const preview = document.querySelector<HTMLElement>('#live-recording-preview')
  const screenVideo = document.querySelector<HTMLVideoElement>('#live-screen-video')
  const cameraVideo = document.querySelector<HTMLVideoElement>('#live-camera-video')
  const screenStream = getLiveScreenStream()
  const screenTrack = screenStream?.getVideoTracks()[0]
  if (!preview || !screenVideo || !screenStream || !screenTrack) {
    setError('Share your screen before starting the recording.')
    return
  }

  let microphoneStream: MediaStream | undefined
  let microphoneTrack: MediaStreamTrack | undefined
  let worker: Worker | undefined

  try {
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

    const screenSettings = screenTrack.getSettings()
    const width = screenVideo.videoWidth || screenSettings.width || preview.clientWidth || 1920
    const height = screenVideo.videoHeight || screenSettings.height || preview.clientHeight || 1080
    const frameRate = normalizeFrameRate(screenSettings.frameRate)
    const id = createRecordingId()
    const manifest: RecordingManifest = {
      id,
      createdAt: new Date().toISOString(),
      status: 'recording',
      recordingMode: 'live',
      screenFile: `${id}.screen.webm`,
      microphone: Boolean(microphoneTrack),
      screen: {
        width,
        height,
        frameRate,
      },
    }

    await writeManifest(manifest)

    worker = new Worker(new URL('../recordingWorker.ts', import.meta.url), { type: 'module' })
    const screenFile = await state.directory.getFileHandle(manifest.screenFile, { create: true })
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
      ],
    })

    await ready

    const readers = microphoneTrack && supportsTrackProcessorPipeline()
      ? [pipeAudioTrackToWorker(microphoneTrack, worker, 'screen')]
      : []
    const fallbackPumps = [
      pipeLivePreviewToWorker(preview, screenVideo, cameraVideo ?? undefined, worker, 'screen', width, height, frameRate),
      ...(microphoneTrack && !supportsTrackProcessorPipeline()
        ? [pipeAudioContextToWorker(microphoneTrack, worker, 'screen')]
        : []),
    ]

    state.recording = {
      id,
      manifest,
      worker,
      screenStream,
      cameraStream: getLiveCameraStream(),
      microphoneStream,
      readers,
      fallbackPumps,
      startedAt: performance.now(),
      isPaused: false,
      pausedDuration: 0,
    }
    screenTrack.addEventListener('ended', () => void stopRecording(), { once: true })
    setStatus(`Recording live preview ${id}.`)
  } catch (error) {
    microphoneStream?.getTracks().forEach((track) => track.stop())
    worker?.terminate()
    setError(error instanceof Error ? error.message : 'Unable to start live recording.')
  }
}

export async function stopRecording() {
  const recording = state.recording

  if (!recording) {
    return
  }

  state.status = 'Stopping encoders and finalizing files...'
  commit()

  recording.fallbackPumps?.forEach((pump) => pump.stop())
  recording.readers.forEach((reader) => void reader.cancel())
  stopTracks(recording)

  try {
    const stopped = waitForStop(recording.worker)
    recording.worker.postMessage({ type: 'stop' })
    await stopped

    recording.manifest.status = 'finished'
    await writeManifest(recording.manifest)
    await refreshRecordings()
    state.selectedRecordingId = recording.id
    state.recording = undefined
    closePipWindow()
    setMode('processing')
    setStatus('Live recording finalized. Choose the final format and render it.')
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

  commit()
}

function stopTracks(recording: ActiveRecording) {
  stopLiveScreenStream(recording.screenStream)
  stopLiveCameraStream(recording.cameraStream)
  recording.screenStream.getTracks().forEach((track) => track.stop())
  recording.cameraStream?.getTracks().forEach((track) => track.stop())
  recording.microphoneStream?.getTracks().forEach((track) => track.stop())
}
