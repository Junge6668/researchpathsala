const { getDb, nextId, send, sendError, applyCommonHeaders } = require('./_db');
const { parseMultipart, fieldValue, fieldValues, fileValue, extOf, saveFileToBlob } = require('./_upload_helpers');

// The front end sends repeated checkboxes as "interests[]" (PHP auto-collects
// that bracket syntax into $_POST['interests']; formidable does not, so the
// raw field name must be looked up as-is here).
function interestsFrom(fields) {
  const raw = fieldValues(fields, 'interests[]');
  if (raw.length) return raw;
  return fieldValues(fields, 'interests'); // fallback, in case the field name is ever sent without brackets
}

const MAX_DOC_BYTES = 10 * 1024 * 1024;

// Saves a PDF-only upload field the same way farm-application / grant-application
// did in forms.php (enforced server-side even though the client only offers PDF).
async function savePdfField(files, field) {
  const file = fileValue(files, field);
  if (!file) return '';
  if (file.size > MAX_DOC_BYTES) {
    const err = new Error(`${field[0].toUpperCase()}${field.slice(1)} file is too large (max 10MB)`);
    err.status = 413;
    throw err;
  }
  const ext = extOf(file.originalFilename || '');
  if (ext !== 'pdf') {
    const err = new Error(`${field[0].toUpperCase()}${field.slice(1)} must be a PDF file`);
    err.status = 400;
    throw err;
  }
  const { filename } = await saveFileToBlob(file, field);
  return filename;
}

module.exports = async function handler(req, res) {
  applyCommonHeaders(req, res);
  if (req.method === 'OPTIONS') return void res.status(204).end();
  if (req.method !== 'POST') return sendError(res, 'Method not allowed', 405);

  const action = req.query.action || '';
  const db = await getDb();

  try {
    if (action === 'contact') {
      const body = req.body || {};
      const name = (body.name || '').trim();
      const email = (body.email || '').trim();
      const phone = (body.phone || '').trim();
      const subject = (body.subject || '').trim();
      const message = (body.message || '').trim();
      if (!name || !email || !message) return sendError(res, 'name, email and message are required');

      const id = await nextId(db, 'enquiries');
      await db.collection('enquiries').insertOne({
        id, name, email, phone, subject, message, created_at: new Date(),
      });
      return send(res, { id, name, email, phone, subject, message }, 201);
    }

    if (action === 'subscribe') {
      const body = req.body || {};
      const email = (body.email || '').trim();
      if (!email) return sendError(res, 'email is required');

      const existing = await db.collection('subscribers').findOne({ email }, { projection: { id: 1 } });
      if (existing) return sendError(res, 'Already subscribed', 409);

      const id = await nextId(db, 'subscribers');
      await db.collection('subscribers').insertOne({ id, email, created_at: new Date() });
      return send(res, { id, email }, 201);
    }

    if (action === 'farm-application') {
      const { fields, files } = await parseMultipart(req);
      const fullname = (fieldValue(fields, 'fullname') || '').trim();
      const email = (fieldValue(fields, 'email') || '').trim();
      const contact = (fieldValue(fields, 'contact') || '').trim();
      const batch = (fieldValue(fields, 'batch') || '').trim();
      if (!fullname || !email) return sendError(res, 'fullname and email are required');

      const interests = interestsFrom(fields);
      const cvFilename = await savePdfField(files, 'cv');
      const letterFilename = await savePdfField(files, 'letter');

      const id = await nextId(db, 'farm_applications');
      await db.collection('farm_applications').insertOne({
        id, fullname, email, contact, batch, interests,
        cv_filename: cvFilename, letter_filename: letterFilename, created_at: new Date(),
      });
      return send(res, { id, fullname, email }, 201);
    }

    if (action === 'grant-application') {
      const { fields, files } = await parseMultipart(req);
      const grantIdRaw = fieldValue(fields, 'grant_id');
      const grantId = grantIdRaw !== undefined && grantIdRaw !== '' ? parseInt(grantIdRaw, 10) : null;
      const grantTitle = (fieldValue(fields, 'grant_title') || '').trim();
      const fullname = (fieldValue(fields, 'fullname') || '').trim();
      const email = (fieldValue(fields, 'email') || '').trim();
      const contact = (fieldValue(fields, 'contact') || '').trim();
      const batch = (fieldValue(fields, 'batch') || '').trim();
      const proposalTitle = (fieldValue(fields, 'proposal_title') || '').trim();
      const proposalSummary = (fieldValue(fields, 'proposal_summary') || '').trim();
      if (!fullname || !email) return sendError(res, 'fullname and email are required');

      const interests = interestsFrom(fields);
      const cvFilename = await savePdfField(files, 'cv');
      const proposalFilename = await savePdfField(files, 'proposal');

      const id = await nextId(db, 'grant_applications');
      await db.collection('grant_applications').insertOne({
        id, grant_id: grantId, grant_title: grantTitle, fullname, email, contact, batch, interests,
        proposal_title: proposalTitle, proposal_summary: proposalSummary,
        cv_filename: cvFilename, proposal_filename: proposalFilename, created_at: new Date(),
      });
      return send(res, { id, fullname, email }, 201);
    }

    if (action === 'service-enroll') {
      const body = req.body || {};
      const serviceId = body.service_id !== undefined && body.service_id !== '' ? parseInt(body.service_id, 10) : null;
      const serviceTitle = (body.service_title || '').trim();
      const name = (body.name || '').trim();
      const email = (body.email || '').trim();
      const phone = (body.phone || '').trim();
      const message = (body.message || '').trim();
      if (!name || !email) return sendError(res, 'name and email are required');

      const id = await nextId(db, 'service_enrollments');
      await db.collection('service_enrollments').insertOne({
        id, service_id: serviceId, service_title: serviceTitle, name, email, phone, message, created_at: new Date(),
      });
      return send(res, { id, service_title: serviceTitle, name, email }, 201);
    }

    if (action === 'event-participate') {
      const body = req.body || {};
      const eventId = body.event_id !== undefined && body.event_id !== '' ? parseInt(body.event_id, 10) : null;
      const eventTitle = (body.event_title || '').trim();
      const name = (body.name || '').trim();
      const email = (body.email || '').trim();
      const phone = (body.phone || '').trim();
      const college = (body.college || '').trim();
      const location = (body.location || '').trim();
      const batch = (body.batch || '').trim();
      const semester = (body.semester || '').trim();
      const message = (body.message || '').trim();
      if (!name || !email) return sendError(res, 'name and email are required');

      const id = await nextId(db, 'event_participants');
      await db.collection('event_participants').insertOne({
        id, event_id: eventId, event_title: eventTitle, name, email, phone, college, location,
        batch, semester, message, created_at: new Date(),
      });
      return send(res, { id, event_title: eventTitle, name, email }, 201);
    }

    return sendError(res, 'Unknown form action', 404);
  } catch (err) {
    console.error(err);
    if (err.code === 1009 || /maxFileSize|max file size/i.test(err.message || '')) {
      return sendError(res, 'File is too large (max 10MB)', 413);
    }
    return sendError(res, err.message || 'Server error', err.status || 500);
  }
};
