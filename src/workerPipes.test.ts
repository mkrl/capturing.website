import { describe, expect, it, vi } from 'vitest'
import { createMediaRecorderFileWriter, stopMediaRecorderFileWriter, waitForRecorder, waitForStop } from './workerPipes'
import { FakeMediaRecorder, FakeMediaStream, FakeWritableTarget, installFakeMediaRecorder } from './test/workerTestUtils'

class MessageWorker {
  onmessage: ((event: MessageEvent<{ type: 'ready' | 'stopped' | 'error'; message?: string }>) => void) | null = null
  terminate = vi.fn()

  emit(type: 'ready' | 'stopped') {
    this.onmessage?.({ data: { type } } as MessageEvent<{ type: 'ready' | 'stopped' }>)
  }
}

describe('worker pipe lifecycle helpers', () => {
  it('resolves worker readiness and terminates after stop', async () => {
    const worker = new MessageWorker()
    const ready = waitForRecorder(worker as unknown as Worker)
    worker.emit('ready')
    await expect(ready).resolves.toBeUndefined()

    const stopped = waitForStop(worker as unknown as Worker)
    worker.emit('stopped')
    await expect(stopped).resolves.toBeUndefined()
    expect(worker.terminate).toHaveBeenCalledOnce()
  })

  it('flushes MediaRecorder chunks before closing the file writer', async () => {
    installFakeMediaRecorder()
    const writable = new FakeWritableTarget()
    const writer = createMediaRecorderFileWriter(new FakeMediaStream() as unknown as MediaStream, writable)

    writer.recorder.start()
    await stopMediaRecorderFileWriter(writer)

    expect((writer.recorder as unknown as FakeMediaRecorder).state).toBe('inactive')
    expect(writable.writes).toHaveLength(1)
    expect(writable.closed).toBe(true)
  })
})
