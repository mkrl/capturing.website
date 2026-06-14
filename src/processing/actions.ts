import { finalFormats } from '../constants'
import { getSelectedRecording, isLiveRecording, refreshRecordings, writeManifest } from '../recordings'
import { clearMessages, commit, setError, setStatus, state } from '../state'
import { downloadBlob } from '../util'
import type { ProcessorMessage, RecordingManifest } from '../types'

let livePreviewUrl = ''

export async function requestPreview() {
  const recording = getSelectedRecording()

  if (!recording || !state.directory) {
    return
  }

  if (isLiveRecording(recording)) {
    await requestLivePreview(recording)
    return
  }

  clearLivePreview()

  const canvas = document.querySelector<HTMLCanvasElement>('#preview-canvas')
  if (!canvas) return

  try {
    const screenHandle = await state.directory.getFileHandle(recording.screenFile)
    const cameraHandle = recording.cameraFile ? await state.directory.getFileHandle(recording.cameraFile) : undefined
    const worker = new Worker(new URL('../processingWorker.ts', import.meta.url), { type: 'module' })
    const bitmap = await new Promise<ImageBitmap>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ProcessorMessage>) => {
        if (event.data.type === 'preview') {
          resolve(event.data.bitmap)
          worker.terminate()
        }
        if (event.data.type === 'error') {
          reject(new Error(event.data.message))
          worker.terminate()
        }
      }
      worker.postMessage({
        type: 'preview',
        screenFile: screenHandle,
        cameraFile: cameraHandle,
        includeCamera: state.includeCamera,
        corner: state.selectedCorner,
      })
    })
    drawPreviewBitmap(bitmap)
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to render preview.')
  }
}

export async function processSelectedRecording() {
  const recording = getSelectedRecording()

  if (!recording || !state.directory) {
    setError('Select a recording first.')
    return
  }

  clearMessages()
  state.processingProgress = 0
  setStatus('Rendering the final composition with WebCodecs...')

  const format = finalFormats[state.selectedFormat]
  const includeCamera = !isLiveRecording(recording) && state.includeCamera
  const outputNameSegment = isLiveRecording(recording)
    ? 'live'
    : `composited.${includeCamera ? state.selectedCorner : 'screen-only'}`
  const outputFileName = `${recording.id}.${outputNameSegment}.${format.extension}`
  const worker = new Worker(new URL('../processingWorker.ts', import.meta.url), { type: 'module' })
  const isOPFS = state.storageKind === 'opfs'

  // In OPFS mode write to a temp file; we'll read it back and download when done.
  const outputHandle = await state.directory.getFileHandle(
    isOPFS ? `${outputFileName}.tmp` : outputFileName,
    { create: true },
  )

  try {
    const screenHandle = await state.directory.getFileHandle(recording.screenFile)
    const cameraHandle = recording.cameraFile ? await state.directory.getFileHandle(recording.cameraFile) : undefined

    await new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ProcessorMessage>) => {
        if (event.data.type === 'progress') {
          setProcessingProgress(event.data.value)
        }
        if (event.data.type === 'preview') {
          drawPreviewBitmap(event.data.bitmap)
        }
        if (event.data.type === 'processed') {
          resolve()
          worker.terminate()
        }
        if (event.data.type === 'error') {
          reject(new Error(event.data.message))
          worker.terminate()
        }
      }
      worker.postMessage({
        type: 'process',
        screenFile: screenHandle,
        cameraFile: cameraHandle,
        outputFile: outputHandle,
        outputFormat: state.selectedFormat,
        includeCamera,
        corner: state.selectedCorner,
      })
    })

    if (isOPFS) {
      // Download the rendered file and remove the temp entry from OPFS.
      setStatus('Downloading rendered file…')
      const file = await outputHandle.getFile()
      const mimeType = format.extension === 'mp4' ? 'video/mp4'
        : format.extension === 'mkv' ? 'video/x-matroska'
        : 'video/webm'
      downloadBlob(new Blob([await file.arrayBuffer()], { type: mimeType }), outputFileName)
      try {
        await state.directory.removeEntry(`${outputFileName}.tmp`)
      } catch {
        // Best-effort cleanup
      }
      setStatus(`Downloaded ${outputFileName}.`)
    } else {
      recording.status = 'processed'
      recording.processedFile = outputFileName
      await writeManifest(recording)
      await refreshRecordings()
      setStatus(`Saved ${outputFileName}.`)
    }
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to process recording.')
  } finally {
    setProcessingProgress(0)
  }
}

async function requestLivePreview(recording: RecordingManifest) {
  const video = document.querySelector<HTMLVideoElement>('#preview-video')
  if (!video || !state.directory) return

  try {
    const file = await (await state.directory.getFileHandle(recording.screenFile)).getFile()
    clearLivePreview()
    livePreviewUrl = URL.createObjectURL(file)
    video.src = livePreviewUrl
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Unable to load live recording preview.')
  }
}

function clearLivePreview() {
  if (!livePreviewUrl) return

  URL.revokeObjectURL(livePreviewUrl)
  livePreviewUrl = ''
}

function drawPreviewBitmap(bitmap: ImageBitmap) {
  const canvas = document.querySelector<HTMLCanvasElement>('#preview-canvas')
  if (!canvas) {
    bitmap.close()
    return
  }

  const bitmapContext = canvas.getContext('bitmaprenderer')
  if (bitmapContext) {
    bitmapContext.transferFromImageBitmap(bitmap)
    return
  }

  const twoD = canvas.getContext('2d')
  twoD?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
}

function setProcessingProgress(value: number) {
  state.processingProgress = value
  const meter = document.querySelector<HTMLDivElement>('.meter')
  const meterValue = meter?.querySelector<HTMLSpanElement>('span')

  if (!meter || !meterValue) {
    commit()
    return
  }

  meter.classList.toggle('is-active', value > 0)
  meterValue.style.width = `${Math.round(value * 100)}%`
}
