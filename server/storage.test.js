const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { saveImage, saveVideo } = require('./storage');

delete process.env.CLOUDINARY_URL;

test('videos fall back to local storage when Cloudinary is not configured', async () => {
  const url = await saveVideo(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]), 'walkthrough.webm');
  assert.match(url, /^\/uploads\/[0-9a-f-]+\.webm$/);
  const file = path.join(__dirname, '..', url);
  assert.ok(fs.existsSync(file));
  fs.unlinkSync(file);
});

test('images keep their extension rule and local fallback', async () => {
  const url = await saveImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'photo.jpg');
  assert.match(url, /^\/uploads\/[0-9a-f-]+\.jpg$/);
  fs.unlinkSync(path.join(__dirname, '..', url));
  await assert.rejects(saveImage(Buffer.alloc(4), 'photo.gif'), error => error.statusCode === 400 && /\.webp/.test(error.message));
});

test('unsupported video extensions are rejected before storage', async () => {
  await assert.rejects(saveVideo(Buffer.alloc(8), 'clip.avi'), error => error.statusCode === 400 && /mp4 or \.webm/.test(error.message));
});
