import { describe, expect, it, vi } from 'vitest'
import {
  createRecordingId,
  formatFileSize,
  getRecordingManifestFileName,
  getRecordingTotalSize,
  isRecordingManifestFileName,
  normalizeFrameRate,
} from './util'
import type { RecordingManifest } from './types'

describe('recording utility functions', () => {
  it('creates stable manifest names and recognizes current and legacy manifests', () => {
    expect(getRecordingManifestFileName('recording-1')).toBe('recording-1.recordthing')
    expect(isRecordingManifestFileName('recording-1.recordthing')).toBe(true)
    expect(isRecordingManifestFileName('recording-1.manifest.json')).toBe(true)
    expect(isRecordingManifestFileName('recording-1.screen.webm')).toBe(false)
  })

  it('calculates total recording size without double-counting repeated files', () => {
    const manifest: RecordingManifest = {
      id: 'recording-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'finished',
      screenFile: 'screen.webm',
      cameraFile: 'camera.webm',
      processedFile: 'screen.webm',
      screen: { width: 1920, height: 1080, frameRate: 30 },
    }

    const sizes = new Map([
      ['recording-1.recordthing', 100],
      ['screen.webm', 2_000],
      ['camera.webm', 500],
    ])

    expect(getRecordingTotalSize(manifest, sizes, 'recording-1.recordthing')).toBe(2_600)
  })

  it('formats file sizes and normalizes frame rates for display and manifests', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1536)).toBe('1.50 KB')
    expect(formatFileSize(12 * 1024 * 1024)).toBe('12.0 MB')
    expect(normalizeFrameRate(29.7)).toBe(30)
    expect(normalizeFrameRate(0)).toBe(30)
  })

  it('uses the timestamp in generated recording IDs', () => {
    vi.setSystemTime(new Date('2026-06-03T12:34:56.789Z'))
    expect(createRecordingId()).toBe('recording-20260603T123456Z')
    vi.useRealTimers()
  })
})
