import { describe, expect, it, vi } from 'vitest'
import { initializePipWindow, openPipWindow } from './pip'
import { getLiveScreenStream, setLiveCameraStream } from './liveScreenShare'
import { state } from './state'
import { FakeMediaStream, createVideoTrack } from './test/testUtils'

describe('picture-in-picture controls', () => {
  it('opens live PiP controls and requests the screen from inside that window', async () => {
    state.pipWindow = null
    const pipDocument = document.implementation.createHTMLDocument('PiP')
    const pipWindow = {
      document: pipDocument,
      close: vi.fn(),
      onpagehide: null as (() => void) | null,
    }
    const stream = new FakeMediaStream([createVideoTrack({ width: 1920, height: 1080 })]) as unknown as MediaStream
    const cameraStream = new FakeMediaStream([createVideoTrack({ width: 1280, height: 720 })]) as unknown as MediaStream
    const getDisplayMedia = vi.fn(() => Promise.resolve(stream))
    const startRecording = vi.fn(() => Promise.resolve())
    Object.defineProperty(window, 'documentPictureInPicture', {
      configurable: true,
      value: {
        requestWindow: vi.fn(() => Promise.resolve(pipWindow)),
      },
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia },
    })
    const srcObjects = new WeakMap<HTMLMediaElement, MediaStream | null>()
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get() {
        return srcObjects.get(this) ?? null
      },
      set(value: MediaStream | null) {
        srcObjects.set(this, value)
      },
    })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    setLiveCameraStream(cameraStream)

    initializePipWindow({
      startRecording,
      stopRecording: vi.fn(() => Promise.resolve()),
      pauseRecording: vi.fn(),
      resumeRecording: vi.fn(),
    })

    await openPipWindow('live-screen-share')
    await vi.waitFor(() => expect(pipDocument.querySelector('.pip-live-share')).not.toBeNull())
    expect(pipDocument.querySelector('.pip-camera-recorder')).not.toBeNull()
    expect(pipDocument.querySelector('.pip-share-screen')).toBeNull()
    expect(pipDocument.querySelector<HTMLVideoElement>('.pip-camera-recorder video')?.srcObject).toBe(cameraStream)
    pipDocument.querySelector<HTMLButtonElement>('.record-toggle')?.click()

    await vi.waitFor(() => expect(getLiveScreenStream()).toBe(stream))
    expect(startRecording).toHaveBeenCalledOnce()
    expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false })
  })
})
