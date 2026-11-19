const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('node:path');
const cloudinary = require('cloudinary').v2;

const uploadDirectory = path.join(__dirname, '..', 'uploads');
const mediaTypes = {
  image: {
    extensions: new Set(['.jpg', '.jpeg', '.png', '.webp']),
    invalidExtension: 'Photos must use a .jpg, .jpeg, .png, or .webp filename.',
    timeout: 10_000,
    options: {
      folder: 'crib',
      resource_type: 'image',
      transformation: [{ width: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
    },
  },
  video: {
    extensions: new Set(['.mp4', '.webm']),
    invalidExtension: 'Videos must use an .mp4 or .webm filename.',
    timeout: 60_000,
    options: { folder: 'crib', resource_type: 'video' },
  },
};

async function saveLocally(buffer, extension) {
  const filename = `${crypto.randomUUID()}${extension}`;
  try {
    await fs.mkdir(uploadDirectory, { recursive: true });
    await fs.writeFile(path.join(uploadDirectory, filename), buffer, { flag: 'wx' });
  } catch {
    const error = new Error('The file could not be saved locally. Check that the uploads folder is writable.');
    error.storageFailure = true;
    throw error;
  }
  return `/uploads/${filename}`;
}

function uploadToCloudinary(buffer, options, timeout) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) return reject(error);
      if (!result?.secure_url) return reject(new Error('Cloudinary returned no file URL'));
      resolve(result.secure_url);
    });
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(new Error('Cloudinary upload timed out'));
    }, timeout);
    stream.end(buffer);
  });
}

async function saveMedia(buffer, originalName, kind) {
  const type = mediaTypes[kind];
  const extension = path.extname(String(originalName || '')).toLowerCase();
  if (!type.extensions.has(extension)) {
    const error = new Error(type.invalidExtension);
    error.statusCode = 400;
    throw error;
  }

  if (String(process.env.STORAGE || '').trim().toLowerCase() === 'local' || !process.env.CLOUDINARY_URL) {
    return saveLocally(buffer, extension);
  }

  try {
    return await uploadToCloudinary(buffer, type.options, type.timeout);
  } catch (error) {
    console.warn(`[storage] Cloudinary ${kind} upload failed or timed out; using local storage.`, error?.code || error?.name || 'upload_error');
    return saveLocally(buffer, extension);
  }
}

const saveImage = (buffer, originalName) => saveMedia(buffer, originalName, 'image');
const saveVideo = (buffer, originalName) => saveMedia(buffer, originalName, 'video');

module.exports = { saveImage, saveVideo };
