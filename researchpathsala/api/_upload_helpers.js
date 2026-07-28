// ============================================================================
// MULTIPART PARSING + FILE STORAGE
// ============================================================================
// Vercel's serverless functions run on a read-only filesystem (aside from
// /tmp, which is wiped between invocations and not shared across instances),
// so files can't be saved to disk the way the original PHP app did (moving
// them into an /uploads folder next to the API). Instead, uploaded files are
// stored in Vercel Blob storage and we save/return the public URL Blob gives
// us, which is a drop-in replacement for the old UPLOADS_URL_PREFIX + filename
// URL the front end already expects.
//
// Requires the "@vercel/blob" package and a connected Blob store (Vercel
// Project -> Storage -> Blob), which provides the BLOB_READ_WRITE_TOKEN
// environment variable automatically.
const { formidable } = require('formidable');
const crypto = require('crypto');

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const form = formidable({ multiples: true, maxFileSize: 25 * 1024 * 1024 });
    form.parse(req, (err, fields, files) => {
      if (err) return reject(err);
      resolve({ fields, files });
    });
  });
}

// Normalizes formidable's field values: v3 wraps every value in an array.
function fieldValue(fields, name) {
  const v = fields[name];
  if (Array.isArray(v)) return v[0];
  return v;
}
function fieldValues(fields, name) {
  const v = fields[name];
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}
function fileValue(files, name) {
  const f = files[name];
  if (Array.isArray(f)) return f[0];
  return f || null;
}

function safeBaseName(originalName) {
  const dot = originalName.lastIndexOf('.');
  const base = dot >= 0 ? originalName.slice(0, dot) : originalName;
  return base.replace(/[^A-Za-z0-9._-]/g, '_');
}
function extOf(originalName) {
  const dot = originalName.lastIndexOf('.');
  return dot >= 0 ? originalName.slice(dot + 1).toLowerCase() : '';
}

// Uploads a formidable file object to Vercel Blob and returns { url, filename }.
// `prefix` becomes part of the stored filename (mirrors the old PHP naming:
// time()-random-name.ext).
async function saveFileToBlob(file, prefix) {
  const { put } = require('@vercel/blob');
  const fs = require('fs');
  const originalName = file.originalFilename || file.newFilename || 'upload';
  const ext = extOf(originalName);
  const base = safeBaseName(originalName);
  const filename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${prefix ? prefix + '-' : ''}${base}${ext ? '.' + ext : ''}`;
  const buffer = fs.readFileSync(file.filepath);
  const blob = await put(`uploads/${filename}`, buffer, {
    access: 'public',
    addRandomSuffix: false,
    contentType: file.mimetype || undefined,
  });
  return { url: blob.url, filename };
}

module.exports = { parseMultipart, fieldValue, fieldValues, fileValue, safeBaseName, extOf, saveFileToBlob };
