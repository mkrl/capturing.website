import type { Corner, FinalFormat, FormatDef } from './types'

export const RECORDING_MANIFEST_EXTENSION = '.recordthing'
export const LEGACY_RECORDING_MANIFEST_EXTENSION = '.manifest.json'

export const finalFormats: Record<FinalFormat, FormatDef> = {
  'mp4-hevc': { label: 'MP4 · H.265', extension: 'mp4', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'mp4a.40.2' },
  'mp4-avc': { label: 'MP4 · H.264', extension: 'mp4', videoCodec: 'avc1.42002a', audioCodec: 'mp4a.40.2' },
  'mp4-avc-opus': { label: 'MP4 · H.264 + Opus', extension: 'mp4', videoCodec: 'avc1.42002a', audioCodec: 'opus' },
  'mp4-av1-opus': { label: 'MP4 · AV1 + Opus', extension: 'mp4', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'mp4-hevc-opus': { label: 'MP4 · H.265 + Opus', extension: 'mp4', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'opus' },
  'mp4-av1': { label: 'MP4 · AV1', extension: 'mp4', videoCodec: 'av01.0.08M.08', audioCodec: 'mp4a.40.2' },
  'webm-av1': { label: 'WebM · AV1', extension: 'webm', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'webm-vp9': { label: 'WebM · VP9', extension: 'webm', videoCodec: 'vp09.00.50.08', audioCodec: 'opus' },
  'webm-vp8': { label: 'WebM · VP8', extension: 'webm', videoCodec: 'vp8', audioCodec: 'opus' },
  'mkv-avc': { label: 'MKV · H.264', extension: 'mkv', videoCodec: 'avc1.42002a', audioCodec: 'opus' },
  'mkv-hevc': { label: 'MKV · H.265', extension: 'mkv', videoCodec: 'hev1.1.6.L93.B0', audioCodec: 'opus' },
  'mkv-av1': { label: 'MKV · AV1', extension: 'mkv', videoCodec: 'av01.0.08M.08', audioCodec: 'opus' },
  'ivf-vp8': { label: 'IVF · VP8 (no audio)', extension: 'ivf', videoCodec: 'vp8', audioCodec: null },
}

export const cornerLabels: Record<Corner, string> = {
  'top-left': 'Top left',
  'top-right': 'Top right',
  'bottom-left': 'Bottom left',
  'bottom-right': 'Bottom right',
}
