import { LEGACY_RECORDING_MANIFEST_EXTENSION, RECORDING_MANIFEST_EXTENSION } from './constants'
import type { RecordingManifest } from './types'

// ─── Recording IDs & filenames ────────────────────────────────────────────────

export function createRecordingId() {
  const date = new Date()
  const stamp = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return `recording-${stamp}`
}

export function getRecordingManifestFileName(id: string) {
  return `${id}${RECORDING_MANIFEST_EXTENSION}`
}

export function isRecordingManifestFileName(name: string) {
  return name.endsWith(RECORDING_MANIFEST_EXTENSION) || name.endsWith(LEGACY_RECORDING_MANIFEST_EXTENSION)
}

export function normalizeFrameRate(frameRate?: number) {
  return Math.max(1, Math.round(frameRate || 30))
}

export function getRecordingTotalSize(manifest: RecordingManifest, fileSizes: Map<string, number>, manifestFileName: string) {
  const fileNames = new Set([
    manifestFileName,
    manifest.screenFile,
    manifest.cameraFile,
    manifest.processedFile,
  ].filter(Boolean) as string[])

  let totalSize = 0
  for (const name of fileNames) {
    totalSize += fileSizes.get(name) ?? 0
  }

  return totalSize
}

// ─── File size formatting ─────────────────────────────────────────────────────

export function formatFileSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`
  }

  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIndex]}`
}

// ─── Blob download ────────────────────────────────────────────────────────────

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
