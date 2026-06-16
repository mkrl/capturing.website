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

export function pipeLivePreviewToWorker(
  preview: HTMLElement,
  screenVideo: HTMLVideoElement,
  cameraVideo: HTMLVideoElement | undefined,
  worker: Worker,
  streamId: string,
  width: number,
  height: number,
  frameRate: number,
): RecordingPump {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) {
    throw new Error('Unable to create a live recording capture surface.')
  }

  const startedAt = performance.now()
  const interval = window.setInterval(() => {
    if (state.recording?.isPaused) return

    try {
      drawLivePreviewFrame(context, preview, screenVideo, cameraVideo, canvas.width, canvas.height)
      const timestamp = getActiveRecordingElapsedTimestamp(startedAt)
      const frame = new VideoFrame(canvas, { timestamp })
      worker.postMessage({ type: 'frame', streamId, frame, timestamp }, [frame])
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not capture the live preview.')
    }
  }, 1000 / frameRate)

  return {
    stop() {
      window.clearInterval(interval)
    },
  }
}

function drawLivePreviewFrame(
  context: CanvasRenderingContext2D,
  preview: HTMLElement,
  screenVideo: HTMLVideoElement,
  cameraVideo: HTMLVideoElement | undefined,
  width: number,
  height: number,
) {
  context.save()
  context.fillStyle = '#111111'
  context.fillRect(0, 0, width, height)

  if (screenVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    context.drawImage(screenVideo, 0, 0, width, height)
  }

  drawCameraOverlay(context, preview, cameraVideo, width, height)
  context.restore()
}

function drawCameraOverlay(
  context: CanvasRenderingContext2D,
  preview: HTMLElement,
  cameraVideo: HTMLVideoElement | undefined,
  width: number,
  height: number,
) {
  if (!cameraVideo || cameraVideo.classList.contains('hidden')) return
  if (!cameraVideo.srcObject || cameraVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return

  const previewRect = preview.getBoundingClientRect()
  const cameraRect = cameraVideo.getBoundingClientRect()
  if (!previewRect.width || !previewRect.height || !cameraRect.width || !cameraRect.height) return

  const scaleX = width / previewRect.width
  const scaleY = height / previewRect.height
  const x = (cameraRect.left - previewRect.left) * scaleX
  const y = (cameraRect.top - previewRect.top) * scaleY
  const drawWidth = cameraRect.width * scaleX
  const drawHeight = cameraRect.height * scaleY
  const style = getComputedStyle(cameraVideo)
  const radius = parseCssLength(style.getPropertyValue('--live-camera-border-radius') || style.borderTopLeftRadius) * Math.min(scaleX, scaleY)
  const borderWidth = parseCssLength(style.getPropertyValue('--live-camera-border-width') || style.borderTopWidth) * Math.min(scaleX, scaleY)

  context.save()
  context.shadowColor = style.getPropertyValue('--live-camera-shadow-color').trim() || 'rgba(0, 0, 0, 0.42)'
  context.shadowBlur = parseCssLength(style.getPropertyValue('--live-camera-shadow-blur')) * Math.min(scaleX, scaleY)
  context.shadowOffsetX = parseCssLength(style.getPropertyValue('--live-camera-shadow-offset-x')) * scaleX
  context.shadowOffsetY = parseCssLength(style.getPropertyValue('--live-camera-shadow-offset-y')) * scaleY
  context.fillStyle = 'rgba(0, 0, 0, 0.01)'
  traceRoundedRect(context, x, y, drawWidth, drawHeight, radius)
  context.fill()
  context.restore()

  context.save()
  traceRoundedRect(context, x, y, drawWidth, drawHeight, radius)
  context.clip()
  drawObjectFitCoverVideo(context, cameraVideo, x, y, drawWidth, drawHeight)
  context.restore()

  if (borderWidth > 0) {
    context.save()
    context.lineWidth = borderWidth
    context.strokeStyle = style.getPropertyValue('--live-camera-border-color').trim() || style.borderTopColor
    traceRoundedRect(
      context,
      x + borderWidth / 2,
      y + borderWidth / 2,
      drawWidth - borderWidth,
      drawHeight - borderWidth,
      Math.max(0, radius - borderWidth / 2),
    )
    context.stroke()
    context.restore()
  }
}

function drawObjectFitCoverVideo(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  if (!sourceWidth || !sourceHeight) return

  const sourceAspect = sourceWidth / sourceHeight
  const targetAspect = width / height
  let sx = 0
  let sy = 0
  let sw = sourceWidth
  let sh = sourceHeight

  if (sourceAspect > targetAspect) {
    sw = sourceHeight * targetAspect
    sx = (sourceWidth - sw) / 2
  } else {
    sh = sourceWidth / targetAspect
    sy = (sourceHeight - sh) / 2
  }

  context.drawImage(video, sx, sy, sw, sh, x, y, width, height)
}

function traceRoundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const safeRadius = Math.max(0, Math.min(radius, width / 2, height / 2))
  context.beginPath()
  context.moveTo(x + safeRadius, y)
  context.lineTo(x + width - safeRadius, y)
  context.quadraticCurveTo(x + width, y, x + width, y + safeRadius)
  context.lineTo(x + width, y + height - safeRadius)
  context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height)
  context.lineTo(x + safeRadius, y + height)
  context.quadraticCurveTo(x, y + height, x, y + height - safeRadius)
  context.lineTo(x, y + safeRadius)
  context.quadraticCurveTo(x, y, x + safeRadius, y)
  context.closePath()
}

function parseCssLength(value: string) {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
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
