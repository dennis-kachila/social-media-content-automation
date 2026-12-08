import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v']);
export const PLATFORMS = ['youtube', 'tiktok', 'facebook', 'instagram', 'x'];
export const FFMPEG = ffmpegPath || 'ffmpeg';
export const FFPROBE = ffprobeStatic.path || 'ffprobe';

export async function scanVideos(folder) {
  const root = path.resolve(folder);
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(path.relative(root, full).replaceAll('\\', '/'));
      }
    }
  }
  await walk(root);
  return files.sort((a, b) => a.localeCompare(b));
}

export function validatePlan(plan) {
  if (!plan || plan.version !== 1) throw new Error('Plan version must be 1');
  if (!['vertical', 'horizontal'].includes(plan.format)) throw new Error('format must be vertical or horizontal');
  if (!Array.isArray(plan.clips) || !plan.clips.length) throw new Error('Plan needs at least one clip');
  if (!plan.post || typeof plan.post.title !== 'string' || !plan.post.title.trim()) throw new Error('post.title is required');
  if (typeof plan.post.caption !== 'string') throw new Error('post.caption is required');
  for (const [index, clip] of plan.clips.entries()) {
    if (typeof clip.file !== 'string' || !clip.file.trim()) throw new Error(`clips[${index}].file is required`);
    if (!Number.isFinite(clip.start) || clip.start < 0) throw new Error(`clips[${index}].start must be nonnegative`);
    if (!Number.isFinite(clip.end) || clip.end <= clip.start) throw new Error(`clips[${index}].end must exceed start`);
  }
  return plan;
}

export function resolveClipFile(rawFolder, relativeFile) {
  if (path.isAbsolute(relativeFile)) throw new Error('Clip paths must be relative to the raw folder');
  const root = path.resolve(rawFolder);
  const resolved = path.resolve(root, relativeFile);
  if (resolved === root || !resolved.startsWith(root + path.sep)) throw new Error(`Clip escapes raw folder: ${relativeFile}`);
  return resolved;
}

export function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: false });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`)));
  });
}

export async function probe(file) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { shell: false });
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    child.once('error', reject);
    child.once('close', code => {
      if (code !== 0) return reject(new Error(stderr || `ffprobe exited with code ${code}`));
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
  });
}

export async function createPlan(rawFolder, planFile) {
  const files = await scanVideos(rawFolder);
  if (!files.length) throw new Error('No supported video files found in raw folder');
  const source = resolveClipFile(rawFolder, files[0]);
  const info = await probe(source);
  const duration = Number(info.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`Could not read duration: ${source}`);
  const plan = {
    version: 1,
    rawFolder: path.relative(path.dirname(path.resolve(planFile)), path.resolve(rawFolder)).replaceAll('\\', '/'),
    format: 'vertical',
    clips: [{ file: files[0], start: 0, end: Math.min(30, Math.floor(duration * 100) / 100) }],
    post: { title: 'Edit this title', caption: 'Edit this caption', hashtags: [] },
    targets: PLATFORMS
  };
  validatePlan(plan);
  await mkdir(path.dirname(path.resolve(planFile)), { recursive: true });
  await writeFile(planFile, JSON.stringify(plan, null, 2) + '\n');
  return { files, plan };
}

export async function loadPlan(planFile) {
  const absolute = path.resolve(planFile);
  const plan = validatePlan(JSON.parse(await readFile(absolute, 'utf8')));
  const rawFolder = path.resolve(path.dirname(absolute), plan.rawFolder);
  for (const clip of plan.clips) {
    const file = resolveClipFile(rawFolder, clip.file);
    if (!(await stat(file)).isFile()) throw new Error(`Not a file: ${file}`);
  }
  return { plan, rawFolder };
}

export function segmentArgs(file, clip, format, output, hasAudio = true) {
  const vertical = format === 'vertical';
  const width = vertical ? 1080 : 1920;
  const height = vertical ? 1920 : 1080;
  const filter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30`;
  const duration = String(clip.end - clip.start);
  const inputs = ['-ss', String(clip.start), '-i', file];
  if (!hasAudio) inputs.push('-f', 'lavfi', '-t', duration, '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-t', duration, '-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0', '-vf', filter, '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', output];
}

export async function render(planFile, outputFile) {
  const { plan, rawFolder } = await loadPlan(planFile);
  const output = path.resolve(outputFile);
  const temp = path.join(path.dirname(output), `.video-agent-${process.pid}`);
  await mkdir(temp, { recursive: true });
  try {
    const segments = [];
    for (const [index, clip] of plan.clips.entries()) {
      const info = await probe(resolveClipFile(rawFolder, clip.file));
      if (clip.end > Number(info.format?.duration) + 0.05) throw new Error(`Clip ${index + 1} ends after source duration`);
      const segment = path.join(temp, `${String(index).padStart(4, '0')}.mp4`);
      const hasAudio = info.streams?.some(stream => stream.codec_type === 'audio') || false;
      await run(FFMPEG, segmentArgs(resolveClipFile(rawFolder, clip.file), clip, plan.format, segment, hasAudio));
      segments.push(segment);
    }
    const list = path.join(temp, 'concat.txt');
    await writeFile(list, segments.map(file => `file '${file.replaceAll("'", "'\\''").replaceAll('\\', '/')}'`).join('\n') + '\n');
    await mkdir(path.dirname(output), { recursive: true });
    await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', output]);
    return output;
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(temp, { recursive: true, force: true });
  }
}

export async function makePackage(planFile, videoFile, packageFolder) {
  const { plan } = await loadPlan(planFile);
  const video = path.resolve(videoFile);
  if (!(await stat(video)).isFile()) throw new Error(`Rendered video not found: ${video}`);
  const folder = path.resolve(packageFolder);
  await mkdir(folder, { recursive: true });
  const metadata = {
    video,
    format: plan.format,
    title: plan.post.title,
    caption: plan.post.caption,
    hashtags: plan.post.hashtags || [],
    targets: plan.targets || PLATFORMS,
    status: 'ready_for_review'
  };
  await writeFile(path.join(folder, 'post.json'), JSON.stringify(metadata, null, 2) + '\n');
  await writeFile(path.join(folder, 'caption.txt'), `${metadata.caption}\n\n${metadata.hashtags.join(' ')}\n`);
  return folder;
}
