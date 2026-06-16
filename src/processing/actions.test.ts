import { beforeEach, describe, expect, it, vi } from 'vitest'
import { processSelectedRecording, requestPreview } from './actions'
import { state } from '../state'
import { FakeDirectoryHandle } from '../test/testUtils'
import type { ProcessorMessage, RecordingListItem } from '../types'

class ProcessingWorker {
  onmessage: ((event: MessageEvent<ProcessorMessage>) => void) | null = null
  terminate = vi.fn()

  postMessage(message: { type: 'process' }) {
    if (message.type === 'process') {
      this.onmessage?.({ data: { type: 'progress', value: 0.5 } } as MessageEvent<ProcessorMessage>)
      this.onmessage?.({ data: { type: 'processed', fileName: 'final.mp4' } } as MessageEvent<ProcessorMessage>)
    }
  }
}

function arrangeRecording() {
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
  return { directory, recording }
}

describe('processing actions', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:live-preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  it('loads live recording previews directly into a video element', async () => {
    arrangeRecording()
    document.body.innerHTML = '<video id="preview-video"></video>'

    await requestPreview()

    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(document.querySelector<HTMLVideoElement>('#preview-video')?.src).toBe('blob:live-preview')
  })

  it('processes the selected live recording and persists the output manifest', async () => {
    document.body.innerHTML = '<div class="meter"><span></span></div><video id="preview-video"></video>'
    const { directory, recording } = arrangeRecording()
    vi.stubGlobal('Worker', ProcessingWorker)

    await processSelectedRecording()

    expect(recording.status).toBe('processed')
    expect(recording.processedFile).toBe('recording-live.live.mp4')
    expect(await (await directory.getFileHandle('recording-live.recordthing')).text()).toContain('"status": "processed"')
    expect(state.status).toBe('Saved recording-live.live.mp4.')
    expect(state.processingProgress).toBe(0)
  })
})
