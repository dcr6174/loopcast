# Loopcast

Loopcast records your screen in a desktop browser. Add your voice and a camera bubble, trim a clip, and export the video or captions. Recordings are saved in the browser profile where you make them.

[Open the recording studio](https://dcr6174.github.io/loopcast/)

![Loopcast’s recording studio with the New recording button and local recording library](docs/screenshot-desktop.png)

## Make your first recording

1. Open Loopcast in desktop Chrome or Edge. Select **New recording** or press **R**.
2. Switch on the microphone or camera if you want them. Each starts off for every recording. Choose a device, check the microphone level, or drag the camera bubble into position.
3. Select **Choose screen**, pick a tab, window or screen, and confirm in the browser. To capture tab or system sound, enable **Computer sound** in setup and share audio in the browser picker when offered.
4. After the optional countdown, press **P** to pause or resume. Select **Stop** or press **S** to save and open the clip. Ending sharing from the browser also saves an active recording.
5. Edit the title in the player. Open **Trim** to save a shorter copy, or **Download** to export the original. Finished clips appear in the recording library.

## Capture and export

| Feature | Options |
| --- | --- |
| Capture quality | Smooth up to 720p, Sharp up to 1080p, or Source size. Optional 60 fps. |
| Camera | Drag the bubble, select a corner, adjust its size or shape, and mirror the image. The bubble becomes part of the video. |
| Playback and trimming | Change playback speed, set the start and end, and save a separate clip. Conversion and trimming can take about as long as the selected footage. |
| Video and audio | Download the original MP4 or WebM. Other video and audio encodings depend on the browser. Clips with sound can also export a WAV. |
| English transcripts | Choose **Transcribe** to download a speech model from Hugging Face. Recognition runs on-device using WebGPU or WebAssembly. Search the transcript, click a line to seek, display captions, or export SRT, VTT or TXT. |

## Storage and permissions

Video, audio, thumbnails and transcripts stay on your device. IndexedDB holds the recording chunks as they arrive. If a tab closes mid-recording, reopen the same site in the same browser profile and select **Recover** to assemble the available chunks. Download important clips before clearing site data or changing browser profiles.

Screen recording requires HTTPS or localhost and a browser with screen capture and MediaRecorder support. Available audio sources depend on the browser, operating system and sharing choice. If you cancel screen sharing, you can retry from setup. If a microphone or camera is blocked, adjust that site's browser permissions or switch the device off and continue. On browsers without screen capture, the library can still open clips already stored in that browser.

## Run locally

Use Node.js 22 and npm.

```sh
git clone https://github.com/dcr6174/loopcast.git
cd loopcast
npm ci
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm test` | Run the Vitest suite. |
| `npm run build` | Type-check and create the production site in `dist/`. |
| `npm run preview` | Serve the production build on port 4821. |
| `npm run check` | Run the build and tests. |

The app uses Vite and TypeScript. The capture and storage implementations live in `src/capture.ts` and `src/db.ts`. The views are in `src/views/`, with on-device recognition in `src/worker.ts`.

## Deploy

Select **Settings → Pages → Build and deployment → GitHub Actions**. Pull requests run the tests and production build. Pushes to `main` also publish the built site using the [Pages workflow](.github/workflows/pages.yml).

[MIT License](LICENSE)
