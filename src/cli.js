#!/usr/bin/env node
import path from 'node:path';
import { access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createPlan, FFMPEG, FFPROBE, loadPlan, makePackage, probe, render, resolveClipFile, scanVideos } from './core.js';
import { checkAudio8, checkVoiceStudio, createOpenMotionHandoff, speakWithAudio8, speakWithVoiceStudio, transcribeWithVoiceStudio } from './integrations.js';

const [command, ...args] = process.argv.slice(2);
const usage = `video-agent commands:
  doctor
  scan <raw-folder>
  init <raw-folder> <plan.json>
  inspect <plan.json>
  transcribe <audio-or-video> <transcript.srt>
  speak <script.txt> <voice-id> <voiceover.mp3> [voicestudio|audio8]
  handoff <plan.json> <edit-brief.md> [transcript.srt] [voiceover.mp3]
  render <plan.json> <output.mp4>
  package <plan.json> <output.mp4> <package-folder>`;

function portListening(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(1500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}

try {
  if (command === 'doctor' && args.length === 0) {
    await access(FFMPEG);
    await access(FFPROBE);
    console.log('FFmpeg and FFprobe: ready (bundled with this project)');
    try {
      const health = await checkVoiceStudio();
      console.log(`VoiceStudio: ready (${health.version || 'version unknown'})`);
    } catch (error) {
      console.log(`VoiceStudio: not ready — ${error.message}`);
    }
    try {
      await checkAudio8();
      console.log('Audio8 TTS: ready (local CPU server)');
    } catch {
      console.log('Audio8 TTS: not running (optional; start its local server to use it)');
    }
    const openmotionInstalled = !!process.env.LOCALAPPDATA && existsSync(path.join(process.env.LOCALAPPDATA, 'openmotion', 'run-mcp.mjs'));
    const openmotionListening = await portListening(4173);
    console.log(`OpenMotion: ${openmotionInstalled ? 'installed' : 'not installed; see README.md'}; editor ${openmotionListening ? 'listening on localhost:4173' : 'not currently running'}`);
    console.log('Buffer: connect your channels in Buffer; this workflow prepares files for review and manual upload.');
  } else if (command === 'scan' && args.length === 1) {
    for (const file of await scanVideos(args[0])) console.log(file);
  } else if (command === 'init' && args.length === 2) {
    const { files } = await createPlan(args[0], args[1]);
    console.log(`Created ${path.resolve(args[1])} from ${files.length} video(s). Review and edit the plan before rendering.`);
  } else if (command === 'inspect' && args.length === 1) {
    const { plan, rawFolder } = await loadPlan(args[0]);
    for (const clip of plan.clips) {
      const info = await probe(resolveClipFile(rawFolder, clip.file));
      const video = info.streams?.find(stream => stream.codec_type === 'video');
      console.log(`${clip.file}: ${Number(info.format?.duration).toFixed(2)}s, ${video?.width || '?'}x${video?.height || '?'}, selected ${clip.start}-${clip.end}s`);
    }
  } else if (command === 'transcribe' && args.length === 2) {
    console.log(await transcribeWithVoiceStudio(args[0], args[1]));
  } else if (command === 'speak' && (args.length === 3 || args.length === 4)) {
    const provider = (args[3] || 'voicestudio').toLowerCase();
    if (provider === 'audio8') console.log(await speakWithAudio8(args[0], args[2], args[1]));
    else if (provider === 'voicestudio') console.log(await speakWithVoiceStudio(args[0], args[2], args[1]));
    else throw new Error(`Unknown voiceover provider: ${provider}`);
  } else if (command === 'handoff' && args.length >= 2 && args.length <= 4) {
    console.log(await createOpenMotionHandoff(args[0], args[1], args[2], args[3]));
  } else if (command === 'render' && args.length === 2) {
    console.log(await render(args[0], args[1]));
  } else if (command === 'package' && args.length === 3) {
    console.log(await makePackage(args[0], args[1], args[2]));
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
