import { getMediaRecorderMimeType } from './capabilities'
import { setError, state } from './state'
import type { MediaRecorderFileWriter, RecorderMessage, RecordingPump } from './types'

// ─── Track processor pipeline (MediaStreamTrackProcessor / WebCodecs) ─────────

export function pipeTrackToWorker(track: MediaStreamTrack, worker: Worker, streamId: string) {
  const processor = new MediaStreamTrackProcessor({ track })
  const reader = processor.readable.getReader()

  const pump = async () => {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      if (state.recording?.isPaused) {
        result.value.close()
        continue
      }
      worker.postMessage(
        { type: 'frame', streamId, frame: result.value, timestamp: getActiveRecordingTimestamp(result.value.timestamp) },
        [result.value],
      )
    }
  }

  void pump().catch((error: unknown) => {
    if (error instanceof Error && error.name !== 'AbortError') {
      setError(error.message)
    }
  })

  return reader
}

export function pipeAudioTrackToWorker(track: MediaStreamTrack, worker: Worker, streamId: string) {
  const processor = new MediaStreamTrackProcessor({ track: track as MediaStreamTrack & { kind: 'audio' } })
  const reader = processor.readable.getReader()

  const pump = async () => {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      if (state.recording?.isPaused) {
        result.value.close()
        continue
      }
      worker.postMessage(
        { type: 'audio', streamId, audioData: result.value, timestamp: getActiveRecordingTimestamp(result.value.timestamp) },
        [result.value],
      )
    }
  }

  void pump().catch((error: unknown) => {
    if (error instanceof Error && error.name !== 'AbortError') {
      setError(error.message)
    }
  })

  return reader
}

// ─── Element-based WebCodecs fallback pipeline ────────────────────────────────

export async function pipeVideoElementToWorker(
  track: MediaStreamTrack,
  worker: Worker,
  streamId: string,
  frameRate: number,
): Promise<RecordingPump> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = new MediaStream([track])
  await video.play()

  const startedAt = performance.now()
  const interval = window.setInterval(() => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    if (state.recording?.isPaused) return

    try {
      const timestamp = getActiveRecordingElapsedTimestamp(startedAt)
      const frame = new VideoFrame(video, {
        timestamp,
      })
      worker.postMessage({ type: 'frame', streamId, frame, timestamp }, [frame])
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not capture a video frame.')
    }
  }, 1000 / frameRate)

  return {
    stop() {
      window.clearInterval(interval)
      video.pause()
      video.srcObject = null
    },
  }
}

export function pipeAudioContextToWorker(track: MediaStreamTrack, worker: Worker, streamId: string): RecordingPump {
  const settings = track.getSettings()
  const audioContext = new AudioContext({ sampleRate: settings.sampleRate || 48000 })
  const channels = settings.channelCount || 1
  const source = audioContext.createMediaStreamSource(new MediaStream([track]))
  const processor = audioContext.createScriptProcessor(4096, channels, channels)
  const mutedOutput = audioContext.createGain()
  const startedAt = performance.now()

  mutedOutput.gain.value = 0
  source.connect(processor)
  processor.connect(mutedOutput)
  mutedOutput.connect(audioContext.destination)

  processor.onaudioprocess = (event) => {
    if (state.recording?.isPaused) return

    const input = event.inputBuffer
    const frames = input.length
    const data = new Float32Array(frames * channels)

    for (let channel = 0; channel < channels; channel += 1) {
      data.set(input.getChannelData(channel), channel * frames)
    }

    const timestamp = getActiveRecordingElapsedTimestamp(startedAt)
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: input.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: channels,
      timestamp,
      data,
    })

    worker.postMessage({ type: 'audio', streamId, audioData, timestamp }, [audioData])
  }

  return {
    stop() {
      processor.disconnect()
      source.disconnect()
      mutedOutput.disconnect()
      void audioContext.close()
    },
  }
}

export function getActiveRecordingTimestamp(timestamp: number, now = performance.now()) {
  return Math.max(0, Math.round(timestamp - getPausedRecordingDuration(now) * 1000))
}

export function getActiveRecordingElapsedTimestamp(startedAt: number, now = performance.now()) {
  return Math.max(0, Math.round((now - startedAt - getPausedRecordingDuration(now)) * 1000))
}

function getPausedRecordingDuration(now: number) {
  const recording = state.recording
  if (!recording) return 0

  const activePauseDuration = recording.isPaused && recording.pausedAt !== undefined ? now - recording.pausedAt : 0
  return recording.pausedDuration + activePauseDuration
}

// ─── Worker lifecycle helpers ─────────────────────────────────────────────────

export function waitForRecorder(worker: Worker) {
  return new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<RecorderMessage>) => {
      if (event.data.type === 'ready') resolve()
      if (event.data.type === 'error') reject(new Error(event.data.message))
    }
  })
}

export function waitForStop(worker: Worker) {
  return new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<RecorderMessage>) => {
      if (event.data.type === 'stopped') {
        resolve()
        worker.terminate()
      }
      if (event.data.type === 'error') reject(new Error(event.data.message))
    }
  })
}

// ─── MediaRecorder fallback pipeline ─────────────────────────────────────────

export function createMediaRecorderFileWriter(stream: MediaStream, writable: FileSystemWritableFileStream): MediaRecorderFileWriter {
  const mimeType = getMediaRecorderMimeType()
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const writer: MediaRecorderFileWriter = {
    recorder,
    writable,
    pending: Promise.resolve(),
  }

  recorder.addEventListener('dataavailable', (event) => {
    if (!event.data.size) return

    writer.pending = writer.pending.then(() => writable.write(event.data)).catch((error: unknown) => {
      setError(error instanceof Error ? error.message : 'Could not write MediaRecorder chunk.')
    })
  })

  return writer
}

export async function stopMediaRecorderFileWriter(writer: MediaRecorderFileWriter) {
  await new Promise<void>((resolve, reject) => {
    writer.recorder.addEventListener('stop', () => resolve(), { once: true })
    writer.recorder.addEventListener(
      'error',
      (event) => reject(event instanceof ErrorEvent ? event.error : new Error('MediaRecorder failed.')),
      { once: true },
    )

    if (writer.recorder.state === 'inactive') {
      resolve()
      return
    }

    writer.recorder.requestData()
    writer.recorder.stop()
  })

  await writer.pending
  await writer.writable.close()
}
