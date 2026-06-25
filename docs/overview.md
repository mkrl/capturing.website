# Architecture & Overview

This document provides a technical overview of how this thing works. This file is mostly for LLMs to reference, but humans are also welcome.

---

## 1. Recording Architecture

The recording pipeline composites live visual feeds in the browser's UI thread and offloads encoding to a background Web Worker to maintain a smooth UI framerate (60fps).

### Core Components
* **LiveRecording.tsx:** Renders the UI and the HTML5 `<video>` preview elements (`#live-recording-preview`, `#live-screen-video`, `#live-camera-video`).
* **lifecycle.ts:** Orchestrates the recording lifecycle. It instantiates the Web Worker (`recordingWorker.ts`) and sets up stream configurations.
* **workerPipes.ts:** Performs the live frame-by-frame compositing and pipes data to the worker.
* **recordingWorker.ts:** Runs in a separate thread. It receives composited frames and audio data and encodes them into a temporary WebM file.

### Step-by-Step Recording Flow
```mermaid
sequenceDiagram
    participant UI as UI Thread (lifecycle.ts / workerPipes.ts)
    participant Canvas as Offscreen Canvas
    participant Worker as recordingWorker.ts (Web Worker)
    participant Disk as Local File System (writable)

    UI->>Worker: postMessage(type: "start", config)
    Worker->>Disk: createWritable() for raw WebM
    Note over UI, Worker: Start rendering loop (window.setInterval)
    loop Every frame tick (1000 / frameRate)
        UI->>Canvas: Draw background (#111111)
        UI->>Canvas: Draw screen video element (full dimensions)
        UI->>Canvas: Draw camera video overlay (styled, clipped with border-radius)
        UI->>Worker: postMessage(type: "frame", VideoFrame) [transferred]
        Worker->>Worker: Encode frame using VP8 WebCodecs
        Worker->>Disk: Write chunk to WebM
    end
```

1. **Compositing on Canvas:** An offscreen `<canvas>` is created at the target resolution. At each frame interval (`1000 / frameRate`), the canvas 2D context draws:
   * A dark background fill.
   * The `#live-screen-video` element (covering the full canvas).
   * The `#live-camera-video` overlay. It reads CSS properties (`border-radius`, `border-width`, `border-color`, `box-shadow`) via `getComputedStyle(...)`, shapes a clip path, and renders the camera video using `object-fit: cover` logic.
2. **Zero-Copy Frame Transfer:** A `VideoFrame` wrapper is constructed directly from the offscreen canvas. It is transferred to the worker using the postMessage transfer list (`[frame]`), which allows instant, zero-copy pointer transfers to the Web Worker.
3. **Worker Encoding:** The worker encodes the frames to VP8 and audio samples to Opus using WebCodecs (via the `mediabunny` library) and writes the output directly to disk.

---

## 2. Storage Architecture

The app is **100% client-side** and stores all recordings locally. It supports two different client-side storage mechanisms depending on user preference and browser support:

### Storage Types
1. **Local Folder (`local`):**
   * Uses the **File System Access API** (`window.showDirectoryPicker()`).
   * Gives the app read/write access to a folder on the user's hard drive.
   * Directory handles are persisted using IndexedDB via the `storagePersistence.ts` module, allowing the browser to request permission to reconnect to the last used folder upon page reload.
2. **Browser Private Storage (`opfs`):**
   * Uses the sandboxed **Origin Private File System (OPFS)** via `navigator.storage.getDirectory()`.
   * Ideal for browsers that do not support directory pickers, or for private, sandboxed recording sessions.

### File Naming and Structure
Inside the storage folder, every recording session has its files grouped by a unique recording ID (e.g. `rec_1719318721200`):
* **Metadata Manifest (`[id].capws`):** A JSON file storing metadata such as creation date, status (`recording` or `processed`), recording configurations, and names of associated files. (Legacy manifests are named `[id].manifest.json`).
* **Raw Recording (`[id].screen.webm`):** The initial video captured during the recording session containing VP8 video and Opus audio (if a mic is enabled).
* **Final Processed Video (`[id].live.[ext]`):** The output file created after processing/transcoding.

---

## 3. Processing & Transcoding Architecture

Once a recording is complete, the user can transcode and export the raw VP8 WebM capture into other final containers and codecs.

### Processing Pipeline
1. **Worker Offloading:** When the user triggers processing, a dedicated worker (`processingWorker.ts`) is spawned.
2. **Input Demuxing:** The worker uses the `mediabunny` library to read the raw `[id].screen.webm` file.
   * `loadVideo(...)` uses `VideoSampleSink` to extract and decode the video track back into sequential `VideoFrame`s.
   * `loadAudio(...)` uses `AudioSampleSink` to decode the audio track into sequential `AudioSample`s.
3. **Output Encoding & Muxing:** The worker opens a write stream to the target file. It checks browser support for the chosen codecs and configures the output muxer.
   * Decoded frames and audio samples are fed sequentially into WebCodecs encoders (`VideoEncoder`/`AudioEncoder`) and written to the output file.
   * Progress updates are sent back to the main UI thread via `postMessage({ type: 'progress', value })`.
4. **Final Export:**
   * **Local Storage:** The final file is written directly into the selected folder.
   * **OPFS Storage:** Since OPFS is sandboxed, the file is written to a temporary OPFS file, read into memory as a Blob, downloaded to the user's Downloads folder via the browser's download manager, and the temp file is cleaned up.
