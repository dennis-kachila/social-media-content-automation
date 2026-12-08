# Codex video workflow

This local workflow turns a folder of raw video into an edit brief, an optional VoiceStudio transcript or voiceover, an optional Audio8 TTS voiceover, and a review package for Buffer. Codex coordinates the work. OpenMotion is the preferred editor. Nothing in this repository uploads or publishes a post.

## Install and connect

1. Run `npm install` in this folder. Node.js 20 or newer is required. FFmpeg and FFprobe are bundled by the npm dependencies.
2. Install [VoiceStudio for Windows](https://github.com/debpalash/VoiceStudio/releases/latest), open it, and install a speech recognition model in its Model Catalogue. Install a speech generation model only if you want new voiceovers. The local API runs at `http://127.0.0.1:3900`. Codex can also connect to its MCP server at `http://127.0.0.1:3900/mcp/`.
3. Install [OpenMotion](https://github.com/nexu-io/openmotion) and prepare its local rendering tools:

   ```powershell
   npx --yes --package @openmotion/app@0.2.1 openmotion setup --host codex
   npx --yes --package @openmotion/app@0.2.1 openmotion prepare
   ```

   The editable project and exports are stored under `%LOCALAPPDATA%\openmotion\data`. OpenMotion is already installed on this PC.
4. Connect your accounts in [Buffer](https://buffer.com/). The Free plan permits three channels; five channels require a paid plan or manual posting to two accounts. Use Buffer's upload interface for now.
5. Run `node src/cli.js doctor`. It reports which local tools are ready.

Audio8 TTS is an optional second narration engine. On this PC its CPU ONNX runtime and official model are installed at `D:\Audio8Runtime\onnx_runtime_0_1b_int8`. Start it with `./scripts/start-audio8.ps1`; its API listens at `http://127.0.0.1:8024`. The downloaded model is pinned to Hugging Face revision `317c12d4e0da83847b594fcf8bd74bf2c76615ec`. The runtime is from [Edge0-AI/Audio8_TTS](https://github.com/Edge0-AI/Audio8_TTS/tree/master/onnx_runtime_0_1b_int8) at commit `1d64afcc2da56222b41ddcf53de7b8bc54be1fb6`. Its separate [ONNX model export](https://huggingface.co/Edge0/audio8-TTS-0.1B-ONNX-INT8) states Apache-2.0 for code and weights.

The Codex MCP endpoints are registered globally as `video-voicestudio` and `openmotion`. Restart Codex after setup if the tools are not discovered in the current chat.

On this PC, VoiceStudio 0.5.7 uses `D:\VoiceStudioRuntime\VoiceStudio`. Faster-Whisper small is installed and selected for transcription, and KittenTTS mini is installed and selected for English narration. Live checks produced an SRT from a known speech sample and an MP3 narration that transcribed back to the intended words. The VoiceStudio desktop wizard currently asks for its default OmniVoice pack even though these lighter models and the local API work; OmniVoice weights are marked noncommercial in its model catalogue, so that pack has not been installed.

No account tokens or credentials should be stored in this repository.

## Work on one video

```powershell
node src/cli.js scan "D:\Videos\Raw"
node src/cli.js init "D:\Videos\Raw" "project\edit-plan.json"
node src/cli.js inspect "project\edit-plan.json"
```

Review `project/edit-plan.json` and choose the clips and cut times. The generated first cut is just a starting point. `rawFolder` is relative to the plan file.

For vertical OpenMotion edits, the handoff requests footage across the full 9:16 canvas where framing permits. Put the title and lower step label over the footage with transparent dark gradients, use a compact translucent caption backing, and review the export at key cuts. Reframe each shot so the repair or result remains visible. Color correction should be restrained; it cannot restore detail lost to glare or noise in the source.

If the source contains speech, transcribe it locally with VoiceStudio:

```powershell
node src/cli.js transcribe "D:\Videos\Raw\clip.mp4" "project\source.srt"
```

If the video needs a **new** voiceover, put the approved narration in `project\script.txt`, choose a voice or profile ID in VoiceStudio, and generate audio:

```powershell
node src/cli.js speak "project\script.txt" "VOICE_ID" "project\voiceover.mp3"
```

If you installed KittenTTS, set `$env:VOICESTUDIO_TTS_MODEL = "kittentts"` in PowerShell before running `speak`. The default `tts-1` alias uses whichever engine is active in VoiceStudio.

To try Audio8 instead, start its server and choose the provider explicitly:

```powershell
./scripts/start-audio8.ps1
node src/cli.js speak "project\script.txt" "default" "project\audio8-voiceover.mp3" audio8
```

Audio8 runs as a separate local service; it is not a VoiceStudio engine and does not transcribe. Its native API returns WAV, which this command converts to MP3. Long scripts are split into short segments. In a live English check on this PC, two Audio8 voices rendered files but VoiceStudio transcription heard only “Oh” from “Hello from Audio Eight.” Treat Audio8 as experimental here and listen to every result before using it in a video. VoiceStudio KittenTTS is the working narration default.

For videos with existing voiceover, skip `speak`. Create the handoff with whichever optional assets apply:

```powershell
node src/cli.js handoff "project\edit-plan.json" "project\edit-brief.md" "project\source.srt" "project\voiceover.mp3"
```

The transcript and voiceover arguments may be omitted. Ask Codex to follow the generated edit brief using OpenMotion, inspect the editable project and rendered frames, and export an MP4. If editing changes the spoken timing, transcribe the **finished export** again before finalizing captions.

The existing FFmpeg renderer remains a simple fallback for cuts and letterboxing:

```powershell
node src/cli.js render "project\edit-plan.json" "output\video.mp4"
```

It does not add VoiceStudio audio or captions. Use OpenMotion for the full edit.

## Review and publish

After checking the exported video, prepare a Buffer upload package:

```powershell
node src/cli.js package "project\edit-plan.json" "output\video.mp4" "output\publish"
```

Review `output\publish\post.json` and `caption.txt`, then upload the MP4 in Buffer. The package status is `ready_for_review`; it does not mean approved or published. Buffer's API requires a stable public media URL, so a future direct API adapter would also need media hosting.

YouTube publishing through Buffer is for Shorts. Check each platform's format and account requirements before scheduling.

## Suggested Codex request

> Scan my raw-video folder, create and review an edit plan, transcribe spoken clips with VoiceStudio, generate a new voiceover only if I ask, edit the project in OpenMotion, and show me the export and platform captions for approval. Try Audio8 for narration only when I request it, and have me listen to its output. Do not schedule or publish anything yet.
