export { FakeMediaRecorder, FakeMediaStream, installFakeMediaRecorder } from './testUtils'

export class FakeWritableTarget extends WritableStream implements FileSystemWritableFileStream {
  writes: Parameters<FileSystemWritableFileStream['write']>[0][] = []
  closed = false

  async seek() {}

  async write(data: Parameters<FileSystemWritableFileStream['write']>[0]) {
    this.writes.push(data)
  }

  async close() {
    this.closed = true
  }
}
