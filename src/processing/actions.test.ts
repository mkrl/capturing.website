import { beforeEach, describe, expect, it, vi } from 'vitest'
import { processSelectedRecording, requestPreview } from './actions'
import { state } from '../state'
import { FakeDirectoryHandle } from '../test/testUtils'
import type { ProcessorMessage, RecordingListItem } from '../types'

class ProcessingWorker {
  onmessage: ((event: MessageEvent<ProcessorMessage>) => void) | null = null
  terminate = vi.fn()

  postMessage(message: { type: 'preview' | 'process' }) {
    if (message.type === 'preview') {
      this.onmessage?.({ data: { type: 'preview', bitmap: createBitmap() } } as MessageEvent<ProcessorMessage>)
      return
    }
    this.onmessage?.({ data: { type: 'progress', value: 0.5 } } as MessageEvent<ProcessorMessage>)
    this.onmessage?.({ data: { type: 'preview', bitmap: createBitmap() } } as MessageEvent<ProcessorMessage>)
    this.onmessage?.({ data: { type: 'processed', fileName: 'final.mp4' } } as MessageEvent<ProcessorMessage>)
  }
}

function createBitmap() {
  return { close: vi.fn() } as unknown as ImageBitmap
}

function stubCanvasContext() {
  const transferFromImageBitmap = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ transferFromImageBitmap } as unknown as RenderingContext)
  document.body.innerHTML = '<div class="meter"><span></span></div><canvas id="preview-canvas" width="960" height="540"></canvas>'
  return transferFromImageBitmap
}

function arrangeRecording() {
  const directory = new FakeDirectoryHandle()
  directory.addFile('screen.webm', 'screen')
  directory.addFile('camera.webm', 'camera')
  const recording: RecordingListItem = {
    id: 'recording-process',
    createdAt: '2026-06-03T12:00:00.000Z',
    status: 'finished',
    screenFile: 'screen.webm',
    cameraFile: 'camera.webm',
    screen: { width: 1280, height: 720, frameRate: 30 },
    totalSize: 0,
  }
  state.directory = directory
  state.recordings = [recording]
  state.selectedRecordingId = recording.id
  return { directory, recording }
}

describe('processing actions', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live-preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  it('renders a preview frame returned by the processing worker', async () => {
    const transferFromImageBitmap = stubCanvasContext()
    arrangeRecording()
    vi.stubGlobal('Worker', ProcessingWorker)

    await requestPreview()

    expect(transferFromImageBitmap).toHaveBeenCalledOnce()
    expect(state.error).toBe('')
  })

  it('loads live recording previews directly into a video element', async () => {
    const directory = new FakeDirectoryHandle()
    directory.addFile('live.webm', 'live')
    const recording: RecordingListItem = {
      id: 'recording-live',
      createdAt: '2026-06-03T12:00:00.000Z',
      status: 'finished',
      recordingMode: 'live',
      screenFile: 'live.webm',
      screen: { width: 1280, height: 720, frameRate: 30 },
      totalSize: 0,
    }
    document.body.innerHTML = '<video id="preview-video"></video>'
    state.directory = directory
    state.recordings = [recording]
    state.selectedRecordingId = recording.id

    await requestPreview()

    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(document.querySelector<HTMLVideoElement>('#preview-video')?.src).toBe('blob:live-preview')
  })

  it('processes the selected recording and persists the output manifest', async () => {
    const transferFromImageBitmap = stubCanvasContext()
    const { directory, recording } = arrangeRecording()
    vi.stubGlobal('Worker', ProcessingWorker)

    await processSelectedRecording()

    expect(transferFromImageBitmap).toHaveBeenCalled()
    expect(recording.status).toBe('processed')
    expect(recording.processedFile).toBe('recording-process.composited.bottom-right.mp4')
    expect(await (await directory.getFileHandle('recording-process.recordthing')).text()).toContain('"status": "processed"')
    expect(state.status).toBe('Saved recording-process.composited.bottom-right.mp4.')
    expect(state.processingProgress).toBe(0)
  })

  it('processes live recordings without camera compositing options', async () => {
    stubCanvasContext()
    const directory = new FakeDirectoryHandle()
    directory.addFile('live.webm', 'live')
    const recording: RecordingListItem = {
      id: 'recording-live',
      createdAt: '2026-06-03T12:00:00.000Z',
      status: 'finished',
      recordingMode: 'live',
      screenFile: 'live.webm',
      screen: { width: 1280, height: 720, frameRate: 30 },
      totalSize: 0,
    }
    state.directory = directory
    state.recordings = [recording]
    state.selectedRecordingId = recording.id
    vi.stubGlobal('Worker', ProcessingWorker)

    await processSelectedRecording()

    expect(recording.processedFile).toBe('recording-live.live.mp4')
    expect(state.status).toBe('Saved recording-live.live.mp4.')
  })
})
