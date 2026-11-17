const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('node:path');
const cloudinary = require('cloudinary').v2;

const uploadDirectory = path.join(__dirname, '..', 'uploads');
const allowedExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);

async function saveLocally(buffer, extension) {
  const filename = `${crypto.randomUUID()}${extension}`;
  try {
    await fs.mkdir(uploadDirectory, { recursive: true });
    await fs.writeFile(path.join(uploadDirectory, filename), buffer, { flag: 'wx' });
  } catch {
    const error = new Error('The image could not be saved locally. Check that the uploads folder is writable.');
    error.storageFailure = true;
    throw error;
  }
  return `/uploads/${filename}`;
}

function uploadToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const stream = cloudinary.uploader.upload_stream({
      folder: 'crib',
      resource_type: 'image',
      transformation: [{ width: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
    }, (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) return reject(error);
      if (!result?.secure_url) return reject(new Error('Cloudinary returned no image URL'));
      resolve(result.secure_url);
    });
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(new Error('Cloudinary image upload timed out'));
    }, 10_000);
    stream.end(buffer);
  });
}

async function saveImage(buffer, originalName) {
  const extension = path.extname(String(originalName || '')).toLowerCase();
  if (!allowedExtensions.has(extension)) {
    const error = new Error('Photos must use a .jpg, .jpeg, .png, or .webp filename.');
    error.statusCode = 400;
    throw error;
  }

  if (String(process.env.STORAGE || '').trim().toLowerCase() === 'local' || !process.env.CLOUDINARY_URL) {
    return saveLocally(buffer, extension);
  }

  try {
    return await uploadToCloudinary(buffer);
  } catch (error) {
    console.warn('[storage] Cloudinary image upload failed or timed out; using local storage.', error?.code || error?.name || 'upload_error');
    return saveLocally(buffer, extension);
  }
}

module.exports = { saveImage };
