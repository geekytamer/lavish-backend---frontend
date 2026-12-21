const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');
const config = require('../config');

const uploadsDir = path.join(__dirname, '..', '..', 'uploads');

function ensureUploadsDir() {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
}

function resolveBaseUrl(req) {
  if (config.publicUrl) return config.publicUrl.replace(/\/$/, '');
  const protocol = req?.protocol || 'http';
  const host = req?.get ? req.get('host') : `localhost:${config.port || 4000}`;
  return `${protocol}://${host}`;
}

// The extension comes from the checked image type, never from the uploaded
// file name, so a file can't be stored as .html/.svg/.js and run in a browser.
const SAFE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

function saveFile(buffer, imageType, req) {
  ensureUploadsDir();
  const ext = SAFE_EXT[imageType];
  if (!ext) throw new Error('Unsupported image type');
  const filename = `${Date.now()}-${uuid()}${ext}`;
  const filePath = path.join(uploadsDir, filename);
  fs.writeFileSync(filePath, buffer);
  const publicPath = `/uploads/${filename}`;
  const url = `${resolveBaseUrl(req)}${publicPath}`;
  return { filename, path: publicPath, url };
}

// 1.53.0: removes one uploaded file ("/uploads/<name>"). Never leaves the folder.
function deleteFile(publicPath) {
  const name = path.basename(String(publicPath || ''));
  if (!/^[\w.-]+$/.test(name) || String(publicPath) !== `/uploads/${name}`) return false;
  try {
    fs.unlinkSync(path.join(uploadsDir, name));
    return true;
  } catch (_e) {
    return false;
  }
}

module.exports = {
  deleteFile,
  ensureUploadsDir,
  saveFile,
};
