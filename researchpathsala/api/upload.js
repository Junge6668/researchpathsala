const { getDb, send, sendError, applyCommonHeaders, resolveMethod, currentUserOr401 } = require('./_db');
const { parseMultipart, fileValue, extOf, saveFileToBlob } = require('./_upload_helpers');

const ALLOWED_EXT = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', svg: 'image',
  mp4: 'video', webm: 'video', mov: 'video', ogv: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', ogg: 'audio',
  pdf: 'document', doc: 'document', docx: 'document', ppt: 'document', pptx: 'document',
  xls: 'document', xlsx: 'document', zip: 'document', rar: 'document', txt: 'document',
};
const MAX_BYTES = 25 * 1024 * 1024;

module.exports = async function handler(req, res) {
  applyCommonHeaders(req, res);
  if (req.method === 'OPTIONS') return void res.status(204).end();

  await getDb(); // ensure db/env are ready before touching auth
  const payload = currentUserOr401(req, res);
  if (!payload) return;

  const method = resolveMethod(req);
  if (method !== 'POST') return sendError(res, 'Method not allowed', 405);

  try {
    const { files } = await parseMultipart(req);
    const file = fileValue(files, 'file');
    if (!file) return sendError(res, 'No file uploaded, or the upload failed', 400);
    if (file.size > MAX_BYTES) return sendError(res, 'File too large (max 25MB)', 413);

    const originalName = file.originalFilename || 'upload';
    const ext = extOf(originalName);
    const type = ALLOWED_EXT[ext];
    if (!type) {
      return sendError(
        res,
        `Unsupported file type: .${ext}. Allowed: images (jpg, png, gif, webp, svg), video (mp4, webm, mov, ogv), audio (mp3, wav, m4a, ogg), documents (pdf, doc, docx, ppt, pptx, xls, xlsx, zip, rar, txt)`,
        400
      );
    }

    const { url, filename } = await saveFileToBlob(file, '');
    return send(res, { url, filename, type }, 201);
  } catch (err) {
    console.error(err);
    // formidable throws (rather than returning a normal error field) when a
    // file exceeds the configured maxFileSize — map that back to the same
    // 413 the original PHP upload endpoint returned for an oversized file.
    if (err.code === 1009 || /maxFileSize|max file size/i.test(err.message || '')) {
      return sendError(res, 'File too large (max 25MB)', 413);
    }
    if (err.message && /BLOB_READ_WRITE_TOKEN/i.test(err.message)) {
      return sendError(res, 'File storage is not configured. Connect a Vercel Blob store to this project.', 500);
    }
    return sendError(res, 'Failed to save the uploaded file: ' + err.message, 500);
  }
};
