import { describe, expect, it, vi } from 'vitest'
import {
  getActiveRecordingElapsedTimestamp,
  getActiveRecordingTimestamp,
  waitForRecorder,
  waitForStop,
} from './workerPipes'
import { state } from './state'
import { FakeMediaStream } from './test/workerTestUtils'
import type { ActiveRecording } from './types'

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

  it('subtracts completed and active pauses from recording timestamps', () => {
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
      startedAt: 1000,
      isPaused: true,
      pausedAt: 7000,
      pausedDuration: 1500,
    } satisfies ActiveRecording

    expect(getActiveRecordingTimestamp(10_000_000, 9000)).toBe(6_500_000)
    expect(getActiveRecordingElapsedTimestamp(1000, 9000)).toBe(4_500_000)
  })
})
