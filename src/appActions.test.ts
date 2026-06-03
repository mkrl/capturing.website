import { describe, expect, it } from 'vitest'
import { detectSupportedFormats, primeCameraAndMicrophonePermissions } from './capabilities'
import { appActions } from './appActions'
import { registerFileLaunchConsumer, registerServiceWorker } from './browser/integrations'
import { openPipWindow } from './pip'
import { processSelectedRecording, requestPreview } from './processing/actions'
import { deleteRecording, refreshRecordings } from './recordings'
import { pauseRecording, prepareRecording, resumeRecording, startRecording, stopRecording } from './recording/lifecycle'
import { chooseFolder, chooseOPFSStorage, restoreSavedDirectory, restoreSavedDirectoryOnLoad } from './storage/actions'

describe('app action wiring', () => {
  it('exposes the focused module actions used by the UI shell', () => {
    expect(appActions).toMatchObject({
      chooseFolder,
      chooseOPFSStorage,
      restoreSavedDirectory,
      prepareRecording,
      startRecording,
      stopRecording,
      pauseRecording,
      resumeRecording,
      openPipWindow,
      refreshRecordings,
      deleteRecording,
      requestPreview,
      processSelectedRecording,
      registerFileLaunchConsumer,
      registerServiceWorker,
      restoreSavedDirectoryOnLoad,
      detectSupportedFormats,
      primeCameraAndMicrophonePermissions,
    })
  })
})
