import { LEGACY_RECORDING_MANIFEST_EXTENSION } from './constants'
import { clearMessages, commit, setError, setStatus, state } from './state'
import { getRecordingManifestFileName, getRecordingTotalSize, isRecordingManifestFileName } from './util'
import type { RecordingListItem, RecordingManifest } from './types'

export function getSelectedRecording() {
  return state.recordings.find((recording) => recording.id === state.selectedRecordingId)
}

export function isLiveRecording(recording: RecordingManifest | undefined) {
  return recording?.recordingMode === 'live'
}

export function upsertRecordingManifest(manifest: RecordingManifest) {
  const existingIndex = state.recordings.findIndex((recording) => recording.id === manifest.id)
  const item: RecordingListItem = {
    ...manifest,
    totalSize: existingIndex >= 0 ? state.recordings[existingIndex].totalSize : 0,
  }

  if (existingIndex >= 0) {
    state.recordings[existingIndex] = item
    return
  }

  state.recordings = [item, ...state.recordings].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function writeManifest(manifest: RecordingManifest) {
  if (!state.directory) {
    throw new Error('No recording folder selected.')
  }

  const handle = await state.directory.getFileHandle(getRecordingManifestFileName(manifest.id), { create: true })
  const writable = await handle.createWritable()
  await writable.write(JSON.stringify(manifest, null, 2))
  await writable.close()
}

export async function refreshRecordings() {
  if (!state.directory) return

  const manifestFiles: Array<{ fileName: string; manifest: RecordingManifest }> = []
  const fileSizes = new Map<string, number>()

  for await (const [name, handle] of state.directory.entries()) {
    if (handle.kind === 'file') {
      try {
        const file = await handle.getFile()
        fileSizes.set(name, file.size)

        if (isRecordingManifestFileName(name)) {
          const manifest = JSON.parse(await file.text()) as RecordingManifest
          manifestFiles.push({ fileName: name, manifest })
        }
      } catch {
        setError(`Could not read ${handle.name}.`)
      }
    }
  }

  const manifests = manifestFiles.map(({ fileName, manifest }) => ({
    ...manifest,
    totalSize: getRecordingTotalSize(manifest, fileSizes, fileName),
  }))

  state.recordings = manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (!state.selectedRecordingId && state.recordings[0]) {
    state.selectedRecordingId = state.recordings[0].id
  }
  commit()
}

export async function deleteRecording(id: string) {
  clearMessages()
  const deletedCount = await deleteRecordingFiles(id)
  await refreshRecordings()
  setStatus(`Deleted ${deletedCount} file${deletedCount !== 1 ? 's' : ''} for recording ${id}.`)
}

async function deleteRecordingFiles(id: string): Promise<number> {
  if (!state.directory || !id) return 0

  const recording = state.recordings.find((r) => r.id === id)
  if (!recording) return 0

  const filesToDelete = [
    getRecordingManifestFileName(id),
    `${id}${LEGACY_RECORDING_MANIFEST_EXTENSION}`,
    recording.screenFile,
    recording.cameraFile,
    recording.processedFile,
  ].filter(Boolean) as string[]

  let deletedCount = 0

  for (const name of filesToDelete) {
    try {
      await state.directory.removeEntry(name)
      deletedCount++
    } catch {
      // File may not exist (e.g. aborted recording with no camera) — skip silently
    }
  }

  if (state.selectedRecordingId === id) {
    state.selectedRecordingId = ''
  }

  return deletedCount
}
