import { describe, expect, it } from 'vitest'
import { deleteRecording, getSelectedRecording, refreshRecordings, upsertRecordingManifest, writeManifest } from './recordings'
import { state } from './state'
import { FakeDirectoryHandle } from './test/testUtils'
import type { RecordingManifest } from './types'

const manifest: RecordingManifest = {
  id: 'recording-20260603T120000Z',
  createdAt: '2026-06-03T12:00:00.000Z',
  status: 'finished',
  screenFile: 'screen.webm',
  cameraFile: 'camera.webm',
  screen: { width: 1920, height: 1080, frameRate: 30 },
}

describe('recording manifest and folder actions', () => {
  it('refreshes recordings from manifests and selects the newest recording', async () => {
    const directory = new FakeDirectoryHandle()
    directory.addJson('recording-20260603T120000Z.recordthing', manifest)
    directory.addFile('screen.webm', 'screen-data')
    directory.addFile('camera.webm', 'camera-data')
    state.directory = directory

    await refreshRecordings()

    expect(state.recordings).toHaveLength(1)
    expect(state.recordings[0].totalSize).toBeGreaterThan(0)
    expect(state.selectedRecordingId).toBe(manifest.id)
    expect(getSelectedRecording()?.screenFile).toBe('screen.webm')
  })

  it('writes manifests and deletes every file associated with a recording', async () => {
    const directory = new FakeDirectoryHandle()
    state.directory = directory
    state.recordings = [{ ...manifest, processedFile: 'final.mp4', totalSize: 0 }]
    state.selectedRecordingId = manifest.id

    await writeManifest(manifest)
    expect(await (await directory.getFileHandle('recording-20260603T120000Z.recordthing')).getFile()).toBeInstanceOf(File)

    directory.addFile('screen.webm', 'screen-data')
    directory.addFile('camera.webm', 'camera-data')
    directory.addFile('final.mp4', 'final-data')

    await deleteRecording(manifest.id)

    expect(state.recordings).toEqual([])
    expect(state.selectedRecordingId).toBe('')
    expect(state.status).toBe(`Deleted 4 files for recording ${manifest.id}.`)
  })

  it('upserts launched manifests without losing existing size metadata', () => {
    state.recordings = [{ ...manifest, totalSize: 123 }]

    upsertRecordingManifest({ ...manifest, status: 'processed', processedFile: 'final.mp4' })

    expect(state.recordings).toHaveLength(1)
    expect(state.recordings[0]).toMatchObject({ status: 'processed', processedFile: 'final.mp4', totalSize: 123 })
  })
})
