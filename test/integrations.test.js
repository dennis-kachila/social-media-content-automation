import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { FFMPEG, run } from '../src/core.js';

test('VoiceStudio handoff transcribes video audio and generates optional narration', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'video-agent-test-'));
  const requests = [];
  const server = http.createServer(async (request, response) => {
    requests.push(request.url);
    for await (const _chunk of request) { /* consume uploaded body */ }
    if (request.url === '/v1/audio/transcriptions') {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.end('1\n00:00:00,000 --> 00:00:01,000\nHello world\n');
    } else if (request.url === '/v1/audio/speech') {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      response.end(Buffer.from('fake-mp3'));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.VOICESTUDIO_URL = `http://127.0.0.1:${server.address().port}`;
  const { transcribeWithVoiceStudio, speakWithVoiceStudio } = await import('../src/integrations.js?test=voice');
  try {
    const source = path.join(folder, 'source.wav');
    await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-y', source]);
    const srt = path.join(folder, 'source.srt');
    await transcribeWithVoiceStudio(source, srt);
    assert.match(await readFile(srt, 'utf8'), /Hello world/);
    const script = path.join(folder, 'script.txt');
    await writeFile(script, 'A new voiceover');
    const narration = path.join(folder, 'voiceover.mp3');
    await speakWithVoiceStudio(script, narration, 'test-voice');
    assert.equal((await readFile(narration)).toString(), 'fake-mp3');
    assert.deepEqual(requests, ['/v1/audio/transcriptions', '/v1/audio/speech']);
  } finally {
    server.close();
    await rm(folder, { recursive: true, force: true });
    delete process.env.VOICESTUDIO_URL;
  }
});

test('Audio8 voiceover endpoint returns WAV that is converted to MP3', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'video-agent-audio8-test-'));
  const source = path.join(folder, 'sample.wav');
  await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-y', source]);
  const sample = await readFile(source);
  const requests = [];
  const server = http.createServer(async (request, response) => {
    if (request.url === '/api/health') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{"status":"ok"}');
      return;
    }
    requests.push(JSON.parse((await Array.fromAsync(request)).map(chunk => chunk.toString()).join('')));
    response.writeHead(200, { 'Content-Type': 'audio/wav' });
    response.end(sample);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.AUDIO8_URL = `http://127.0.0.1:${server.address().port}`;
  const { checkAudio8, speakWithAudio8 } = await import('../src/integrations.js?test=audio8');
  try {
    assert.equal((await checkAudio8()).status, 'ok');
    const script = path.join(folder, 'script.txt');
    const output = path.join(folder, 'voiceover.mp3');
    await writeFile(script, 'A short narration');
    await speakWithAudio8(script, output, 'default');
    const mp3 = await readFile(output);
    assert.ok(mp3.length > 100);
    assert.deepEqual(requests, [{ text: 'A short narration', voice_name: 'default', max_new_tokens: 128 }]);
    await writeFile(script, 'A short narration '.repeat(9).trim());
    const longerOutput = path.join(folder, 'longer.mp3');
    await speakWithAudio8(script, longerOutput, 'default');
    assert.equal(requests.length, 3);
    assert.ok(requests.slice(1).every(request => request.text.length <= 120));
    assert.ok((await readFile(longerOutput)).length > mp3.length);
  } finally {
    server.close();
    await rm(folder, { recursive: true, force: true });
    delete process.env.AUDIO8_URL;
  }
});

test('vertical OpenMotion handoff carries the transparent overlay direction', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'video-agent-handoff-test-'));
  try {
    const raw = path.join(folder, 'raw');
    await mkdir(raw);
    await writeFile(path.join(raw, 'clip.mp4'), 'fixture');
    const planFile = path.join(folder, 'plan.json');
    await writeFile(planFile, JSON.stringify({
      version: 1, rawFolder: 'raw', format: 'vertical',
      clips: [{ file: 'clip.mp4', start: 0, end: 3 }],
      post: { title: 'Repair', caption: 'Review' }
    }));
    const { createOpenMotionHandoff } = await import('../src/integrations.js');
    const briefFile = path.join(folder, 'brief.md');
    await createOpenMotionHandoff(planFile, briefFile);
    const brief = await readFile(briefFile, 'utf8');
    assert.match(brief, /full 9:16 canvas/);
    assert.match(brief, /transparent dark gradient at the top/);
    assert.match(brief, /transparent dark gradient at the bottom/);
    assert.match(brief, /Do not reserve a solid text band/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
