interface Window {
  showDirectoryPicker(options?: { mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>
}

declare namespace preact.JSX {
  interface HTMLAttributes<RefType extends EventTarget = EventTarget> {
    layoutsubtree?: boolean | string
  }
}

interface HTMLCanvasElement {
  onpaint: ((this: HTMLCanvasElement, event: Event) => unknown) | null
  requestPaint?(): void
}

interface CanvasRenderingContext2D {
  drawElementImage?(element: Element, x: number, y: number): DOMMatrix
  drawElementImage?(element: Element, x: number, y: number, width: number, height: number): DOMMatrix
  drawElement?(element: Element, x: number, y: number): DOMMatrix
  drawElement?(element: Element, x: number, y: number, width: number, height: number): DOMMatrix
}

interface FileSystemCreateWritableOptions {
  keepExistingData?: boolean
}

interface FileSystemWritableFileStream extends WritableStream {
  seek(position: number): Promise<void>
  write(
    data:
      | BufferSource
      | Blob
      | string
      | { type: 'write'; position?: number; data: BufferSource | Blob | string }
      | { type: 'seek'; position: number }
      | { type: 'truncate'; size: number },
  ): Promise<void>
  close(): Promise<void>
}

interface FileSystemFileHandle {
  readonly kind: 'file'
  readonly name: string
  createWritable(options?: FileSystemCreateWritableOptions): Promise<FileSystemWritableFileStream>
  getFile(): Promise<File>
}

interface FileSystemDirectoryHandle {
  readonly kind: 'directory'
  readonly name: string
  entries(): AsyncIterableIterator<[string, FileSystemFileHandle | FileSystemDirectoryHandle]>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle>
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>
  queryPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
}

interface Window {
  documentPictureInPicture: {
    requestWindow(options?: { width?: number; height?: number; preferInitialWindowPlacement?: boolean }): Promise<Window>
  }
  launchQueue?: LaunchQueue
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void
}

interface LaunchParams {
  readonly files: FileSystemFileHandle[]
}

interface Storage {
  getDirectory(): Promise<FileSystemDirectoryHandle>
}

declare const MediaStreamTrackProcessor: {
  new (init: { track: MediaStreamTrack & { kind: 'audio' } }): {
    readonly readable: ReadableStream<AudioData>
  }
  new (init: { track: MediaStreamTrack }): {
    readonly readable: ReadableStream<VideoFrame>
  }
}
