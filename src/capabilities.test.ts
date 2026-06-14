import { describe, expect, it, vi } from 'vitest'
import {
  detectSupportedFormats,
  getMediaRecorderMimeType,
  htmlInCanvasSupported,
  supportsMediaRecorderPipeline,
} from './capabilities'
import { state } from './state'
import { FakeMediaRecorder, installFakeMediaRecorder } from './test/testUtils'

describe('browser capability detection', () => {
  it('detects html-in-canvas support from the canvas 2d prototype', () => {
    const expected =
      typeof CanvasRenderingContext2D !== 'undefined' &&
      ('drawElementImage' in CanvasRenderingContext2D.prototype ||
        'drawElement' in CanvasRenderingContext2D.prototype)

    expect(htmlInCanvasSupported).toBe(expected)
  })

  it('chooses the best supported MediaRecorder MIME type', () => {
    installFakeMediaRecorder()
    FakeMediaRecorder.supportedMimeTypes = new Set(['video/webm;codecs=vp8,opus', 'video/webm'])

    expect(getMediaRecorderMimeType()).toBe('video/webm;codecs=vp8,opus')
    expect(supportsMediaRecorderPipeline()).toBe(true)
  })

  it('populates only formats supported by WebCodecs', async () => {
    vi.stubGlobal('VideoEncoder', {
      isConfigSupported: vi.fn(({ codec }: { codec: string }) => Promise.resolve({ supported: codec === 'avc1.42002a' })),
    })
    vi.stubGlobal('AudioEncoder', {
      isConfigSupported: vi.fn(() => Promise.resolve({ supported: true })),
    })

    await detectSupportedFormats()

    expect(state.supportedFormats.has('mp4-avc')).toBe(true)
    expect(state.supportedFormats.has('webm-vp9')).toBe(false)
    expect(state.selectedFormat).toBe('mp4-avc')
  })
})
