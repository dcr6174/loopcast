# Loopcast

For a quick check, record a test tab for a few seconds, stop, then play the saved clip from the library. Download the original before clearing site data. If a transcript segment has no usable end time, the subtitle exporter uses half a second, shortened when the next cue starts earlier.

Loopcast records your screen in a desktop browser. Add your voice and a camera bubble, trim a clip, and export the video or captions. Recordings are saved in the browser profile where you make them.

[Open the recording studio](https://dcr6174.github.io/loopcast/)

![Loopcast’s recording studio with the New recording button and local recording library](docs/screenshot-desktop.png)

## Make your first recording

1. Open Loopcast in desktop Chrome or Edge. Select **New recording** or press **R**.
2. Switch on the microphone or camera if you want them. Each starts off for every recording. Choose a device, check the microphone level, or drag the camera bubble into position.
3. Select **Choose screen**, pick a tab, window or screen, and confirm in the browser. To capture tab or system sound, enable **Computer sound** in setup and share audio in the browser picker when offered.
4. After the optional countdown, press **P** to pause or resume. Select **Pen** to write or draw on the live preview in Loopcast. Pick a color and width, undo a stroke, or clear the drawing. Choose **Done drawing** to return to the controls. For a presentation, share the presentation tab or window and draw in the Loopcast tab.
5. Select **Stop** or press **S** to save and open the clip. Ending sharing from the browser also saves an active recording. Edit the title, use **Trim** to save a shorter copy, or open **Download** and choose the version you want.

## Capture and export

| Feature | Options |
| --- | --- |
| Capture quality | Smooth up to 720p, Sharp up to 1080p, or Source size. Optional 60 fps. |
| Camera and pen | Drag the bubble, choose a corner, adjust its size or shape, and mirror it. New camera recordings save two versions. Both include pen marks and any recorded audio. Earlier camera recordings contain only the version with the bubble. |
| Audio and video timing | For a consistent device delay, record a clap and open **More options → Audio and video timing**. Delay audio if you hear the clap first, or delay video if you see it first. Choose an offset up to 500 ms. |
| Playback and trimming | Change playback speed, select a range, and save a separate clip. A trimmed copy retains available camera versions and subtitles at the new timestamps. |
| Pause and resume | When you save a recording with sound, Loopcast uses the encoded audio timestamps to keep it aligned with the picture across pauses. If the browser cannot rebuild the audio, it saves the original capture. To fix an older clip, open it in the player and select **Repair audio sync**. This saves a separate copy, including the camera-free version and any existing subtitles. |
| Downloads | Choose **With camera bubble** or **Without camera bubble**. The file is MP4 or WebM, depending on the recording browser. Clips with sound can also export a WAV. Subtitled exports and trims use the file’s media timestamps on browsers with compatible codecs. |

## Subtitles and transcripts

Enable **Automatic subtitles** in capture setup and select the **Spoken language**. To caption an existing recording, open **Transcript**, select the language and choose **Generate subtitles**. For existing captions, use **Regenerate** to change the model or language. The current transcript stays available until the replacement finishes.

| Spoken language | Recognition |
| --- | --- |
| English, including India, US and UK | These choices share the English Whisper Small model. The selected region is stored on the caption track. **Faster download** selects Whisper Base. |
| Telugu · తెలుగు, Hindi, Kannada and Malayalam | Each language has a dedicated Koyal recognizer that writes timed captions in its own script. The first download is about 201 MB per selected language. |
| Tamil, Marathi, Bengali, Gujarati and Urdu | Multilingual Whisper transcribes in the selected language. |
| Spanish, French, German, Portuguese, Arabic, Chinese, Japanese, Korean and Italian | The same multilingual model is reused across these languages. |

Speech runs on your device. Models download from Hugging Face and are cached when browser storage permits. English and multilingual Whisper use WebGPU or WebAssembly. Koyal uses WebAssembly. Select **Edit captions** to correct names or misheard words while keeping the timestamps. Saved corrections appear during playback and in subsequent downloads.

Loopcast uses Adalat AI’s Koyal speech models and NeMo audio front end for Telugu, Hindi, Kannada and Malayalam. The ONNX weights are licensed under CC BY 4.0. [Original model and references](https://huggingface.co/adalat-ai/koyal-te-120m-1.0) · [Telugu](https://huggingface.co/adalat-ai/koyal-te-120m-1.0-onnx) · [Hindi](https://huggingface.co/adalat-ai/koyal-hi-120m-1.0-onnx) · [Kannada](https://huggingface.co/adalat-ai/koyal-kn-120m-1.0-onnx) · [Malayalam](https://huggingface.co/adalat-ai/koyal-ml-120m-1.0-onnx) · [Browser reference implementation](https://huggingface.co/spaces/adalat-ai/Koyal-browser-demo) · [License](https://creativecommons.org/licenses/by/4.0/)

The player and video exporter include the Noto Sans Telugu font. [Font license](public/licenses/noto-sans-telugu.txt)

In the player, **CC** toggles subtitles. Search the transcript and select a timestamped line to jump to that moment. Open **Download → Subtitled video** to make the words visible in the video itself, with or without the camera where available. Choose **SRT** or **VTT** for a separate subtitle track, or **TXT** for the transcript.

Open [Recording settings](https://dcr6174.github.io/loopcast/#/settings/recording) to set defaults for quality, timing, frame rate, computer sound, countdown, floating controls and automatic subtitles. The **Storage** section shows library usage, including the second video saved for camera recordings.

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
