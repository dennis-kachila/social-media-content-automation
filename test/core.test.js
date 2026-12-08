import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveClipFile, segmentArgs, validatePlan } from '../src/core.js';

const plan = { version: 1, format: 'vertical', clips: [{ file: 'camera/a.mp4', start: 2, end: 7 }], post: { title: 'Title', caption: 'Caption' } };

test('validates editable plan and rejects invalid cuts', () => {
  assert.equal(validatePlan(plan), plan);
  assert.throws(() => validatePlan({ ...plan, clips: [{ ...plan.clips[0], end: 1 }] }), /end must exceed start/);
});

test('keeps source clips inside the raw folder', () => {
  assert.match(resolveClipFile('C:/raw', 'camera/a.mp4'), /camera[\\/]a.mp4$/);
  assert.throws(() => resolveClipFile('C:/raw', '../outside.mp4'), /escapes raw folder/);
});

test('renders silent clips with a generated audio track', () => {
  const args = segmentArgs('a.mp4', plan.clips[0], 'vertical', 'out.mp4', false);
  assert.ok(args.includes('anullsrc=channel_layout=stereo:sample_rate=48000'));
  assert.deepEqual(args.slice(args.indexOf('-map'), args.indexOf('-map') + 4), ['-map', '0:v:0', '-map', '1:a:0']);
});
