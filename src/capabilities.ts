import { finalFormats } from './constants'
import { commit, state } from './state'
import type { FinalFormat, FormatDef } from './types'

export const htmlInCanvasSupported =
  typeof CanvasRenderingContext2D !== 'undefined' &&
  ('drawElementImage' in CanvasRenderingContext2D.prototype ||
    'drawElement' in CanvasRenderingContext2D.prototype)

export function getMediaRecorderMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]

  return candidates.find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) ?? ''
}

export function supportsRecordingPipeline() {
  return (
    'mediaDevices' in navigator &&
    'getDisplayMedia' in navigator.mediaDevices &&
    (supportsWebCodecsPipeline() || supportsMediaRecorderPipeline())
  )
}

export function supportsTrackProcessorPipeline() {
  return 'MediaStreamTrackProcessor' in window && supportsWebCodecsPipeline()
}

export function supportsWebCodecsPipeline() {
  return (
    'VideoEncoder' in window &&
    'VideoFrame' in window &&
    'AudioData' in window
  )
}

export function supportsMediaRecorderPipeline() {
  return 'MediaRecorder' in window && getMediaRecorderMimeType() !== ''
}

export function supportsLocalFileSystem() {
  return 'showDirectoryPicker' in window
}

export function supportsOPFS() {
  return 'storage' in navigator && 'getDirectory' in navigator.storage
}

export function supportsDocumentPictureInPicture() {
  return 'documentPictureInPicture' in window
}

export async function primeCameraAndMicrophonePermissions() {
  if (!('mediaDevices' in navigator) || !('getUserMedia' in navigator.mediaDevices)) {
    return
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    stream.getTracks().forEach((track) => track.stop())
    return
  } catch {
    // If one device type is unavailable or denied, still try to prime the other permission below.
  }

  await Promise.allSettled([
    navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: false,
    }).then((stream) => stream.getTracks().forEach((track) => track.stop())),
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    }).then((stream) => stream.getTracks().forEach((track) => track.stop())),
  ])
}

export async function detectSupportedFormats() {
  if (!('VideoEncoder' in window) || !('AudioEncoder' in window)) {
    // No WebCodecs at all — show everything and let processing surface the real error
    for (const key of Object.keys(finalFormats) as FinalFormat[]) {
      state.supportedFormats.add(key)
    }
    return
  }

  const checks = Object.entries(finalFormats) as [FinalFormat, FormatDef][]
  await Promise.all(
    checks.map(async ([key, def]) => {
      try {
        const videoResult = await VideoEncoder.isConfigSupported({
          codec: def.videoCodec,
          width: 1280,
          height: 720,
        })
        if (!videoResult.supported) return

        if (def.audioCodec) {
          const audioResult = await AudioEncoder.isConfigSupported({
            codec: def.audioCodec,
            sampleRate: 48000,
            numberOfChannels: 2,
          })
          if (!audioResult.supported) return
        }

        state.supportedFormats.add(key)
      } catch {
        // unsupported — skip
      }
    }),
  )

  // Ensure the default selected format is one we actually support
  if (!state.supportedFormats.has(state.selectedFormat)) {
    const fallback = (Object.keys(finalFormats) as FinalFormat[]).find((k) => state.supportedFormats.has(k))
    if (fallback) {
      state.selectedFormat = fallback
    }
  }

  commit()
}
