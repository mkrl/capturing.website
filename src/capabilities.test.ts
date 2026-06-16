import { describe, expect, it, vi } from 'vitest'
import {
  detectSupportedFormats,
} from './capabilities'
import { state } from './state'

describe('browser capability detection', () => {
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
