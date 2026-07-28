const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const {
  getDb, nextId, stripId, stripIds, send, sendError, applyCommonHeaders, resolveMethod,
  currentUserOr401, requireRole,
} = require('./_db');

// resource key => [ collection, [editable fields in order] ]
const RESOURCES = {
  posts: ['posts', ['title', 'content', 'author', 'image', 'status', 'type']],
  services: ['services', ['title', 'description', 'icon', 'status']],
  projects: ['projects', ['title', 'client', 'description', 'status', 'start_date', 'end_date', 'photo']],
  publications: ['publications', ['title', 'authors', 'year', 'type', 'description', 'file_url', 'filename']],
  grants: ['grants_table', ['title', 'funder', 'amount', 'status', 'deadline', 'photo']],
  grantees: ['grantees', ['name', 'institution', 'project', 'grant_title', 'amount', 'year', 'photo']],
  events: ['events', ['title', 'location', 'date', 'status', 'photo']],
  trainings: ['trainings', ['title', 'instructor', 'seats', 'status', 'photo']],
  team: ['team', ['name', 'role', 'category', 'bio', 'photo']],
  collaborations: ['collaborations', ['title', 'description', 'icon', 'photo', 'status']],
  programs: ['programs', ['title', 'date', 'mode', 'location', 'description', 'photo']],
  areas: ['areas', ['title', 'description', 'icon', 'count']],
  resources: ['resources', ['type', 'title', 'description', 'credit', 'image', 'video', 'thumbnail', 'audio']],
  notes: ['notes', ['title', 'content', 'category', 'semester', 'file_url', 'filename']],
  'practical-files': ['practical_files', ['title', 'description', 'category', 'semester', 'file_url', 'filename']],
  iaas: ['iaas', ['title', 'description', 'file_url', 'filename', 'semester', 'question_type']],
  'afu-bulletin': ['afu_bulletin', ['title', 'description', 'file_url', 'filename']],
  'hero-slides': ['hero_slides', ['image', 'caption', 'sort_order', 'status']],
};

async function getById(db, table, id) {
  const row = await db.collection(table).findOne({ id });
  return row ? stripId(row) : null;
}
async function insertRow(db, table, fields, data) {
  const cols = fields.filter((f) => Object.prototype.hasOwnProperty.call(data, f));
  if (!cols.length) return null;
  const doc = { id: await nextId(db, table), created_at: new Date() };
  cols.forEach((c) => { doc[c] = data[c]; });
  await db.collection(table).insertOne(doc);
  return getById(db, table, doc.id);
}
async function updateRow(db, table, fields, id, data) {
  const cols = fields.filter((f) => Object.prototype.hasOwnProperty.call(data, f));
  if (!cols.length) return getById(db, table, id);
  const set = {};
  cols.forEach((c) => { set[c] = data[c]; });
  await db.collection(table).updateOne({ id }, { $set: set });
  return getById(db, table, id);
}
async function deleteRow(db, table, id) {
  const result = await db.collection(table).deleteOne({ id });
  return result.deletedCount > 0;
}

module.exports = async function handler(req, res) {
  applyCommonHeaders(req, res);
  if (req.method === 'OPTIONS') return void res.status(204).end();

  const db = await getDb();
  const payload = currentUserOr401(req, res);
  if (!payload) return;
  if (!requireRole(res, payload, ['admin', 'superadmin'])) return;

  const method = resolveMethod(req);
  const resource = req.query.resource || '';
  const rawId = req.query.id !== undefined && req.query.id !== '' ? req.query.id : null;
  const id = resource === 'users' ? rawId : (rawId !== null ? parseInt(rawId, 10) : null);

  try {
    // -------------------------------------------------------------------
    // Generic CRUD
    // -------------------------------------------------------------------
    if (RESOURCES[resource]) {
      const [table, fields] = RESOURCES[resource];

      if (method === 'GET' && id === null) {
        const rows = await db.collection(table).find({}).sort({ id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      if (method === 'GET' && id !== null) {
        const row = await getById(db, table, id);
        if (!row) return sendError(res, 'Not found', 404);
        return send(res, row);
      }
      if (method === 'POST') {
        const body = req.body || {};
        return send(res, await insertRow(db, table, fields, body), 201);
      }
      if (method === 'PUT') {
        if (id === null) return sendError(res, 'id is required');
        const existing = await getById(db, table, id);
        if (!existing) return sendError(res, 'Not found', 404);
        const body = req.body || {};
        return send(res, await updateRow(db, table, fields, id, body));
      }
      if (method === 'DELETE') {
        if (id === null) return sendError(res, 'id is required');
        const ok = await deleteRow(db, table, id);
        if (!ok) return sendError(res, 'Not found', 404);
        return send(res, { ok: true }, 204);
      }
      return sendError(res, 'Method not allowed', 405);
    }

    // -------------------------------------------------------------------
    // USERS
    // -------------------------------------------------------------------
    if (resource === 'users') {
      if (!requireRole(res, payload, ['superadmin'])) return;
      const users = db.collection('users');

      if (method === 'GET') {
        const rows = await users.find({}, {
          projection: { _id: 0, id: 1, username: 1, name: 1, email: 1, role: 1, is_active: 1, last_login: 1, created_at: 1 },
        }).sort({ created_at: -1 }).toArray();
        rows.forEach((r) => { r.is_active = !!r.is_active; });
        return send(res, rows);
      }
      if (method === 'POST') {
        const body = req.body || {};
        const name = (body.name || '').trim();
        const email = (body.email || '').trim();
        const username = (body.username || '').trim() || (email.split('@')[0] || email).replace(/[^a-zA-Z0-9_.]/g, '');
        const password = body.password || '';
        const role = ['user', 'admin', 'superadmin'].includes(body.role) ? body.role : 'admin';
        if (!name || !email || !password) return sendError(res, 'name, email and password are required');
        if (password.length < 6) return sendError(res, 'Password must be at least 6 characters');

        const dupe = await users.findOne({ $or: [{ email }, { username }] }, { projection: { id: 1 } });
        if (dupe) return sendError(res, 'A user with that email or username already exists', 409);

        const newId = crypto.randomBytes(16).toString('hex');
        const hash = await bcrypt.hash(password, 10);
        await users.insertOne({
          id: newId, username, name, email, password_hash: hash, password: '', role, provider: 'local',
          avatar: null, is_active: true, force_password_change: false, last_login: null, login_count: 0,
          password_changed_at: null, created_at: new Date(), updated_at: new Date(),
        });
        const row = await getById(db, 'users', newId);
        if (row) { delete row.password; delete row.password_hash; }
        return send(res, row, 201);
      }
      if (method === 'PUT') {
        if (id === null) return sendError(res, 'id is required');
        const existing = await getById(db, 'users', id);
        if (!existing) return sendError(res, 'Not found', 404);
        const body = { ...(req.body || {}) };

        if (Object.prototype.hasOwnProperty.call(body, 'is_active')) {
          body.is_active = (body.is_active === true || body.is_active === 'true' || body.is_active === 1 || body.is_active === '1');
        }
        if (Object.prototype.hasOwnProperty.call(body, 'role') && !['user', 'admin', 'superadmin'].includes(body.role)) {
          delete body.role;
        }

        const changingRole = Object.prototype.hasOwnProperty.call(body, 'role') && body.role !== existing.role;
        const changingActive = Object.prototype.hasOwnProperty.call(body, 'is_active') && Boolean(body.is_active) !== Boolean(existing.is_active);
        if (id === payload.id && (changingRole || changingActive)) {
          return sendError(res, 'You cannot change your own role or active status', 400);
        }
        if (existing.role === 'superadmin' && (changingRole || (changingActive && !body.is_active))) {
          const cnt = await users.countDocuments({ role: 'superadmin', is_active: true });
          if (cnt <= 1) return sendError(res, 'Cannot remove the last remaining superadmin', 400);
        }
        if (body.password) {
          if (body.password.length < 6) return sendError(res, 'Password must be at least 6 characters');
          body.password_hash = await bcrypt.hash(body.password, 10);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'email') || Object.prototype.hasOwnProperty.call(body, 'username')) {
          const checkEmail = body.email ?? existing.email;
          const checkUsername = body.username ?? existing.username;
          const dupe = await users.findOne(
            { $or: [{ email: checkEmail }, { username: checkUsername }], id: { $ne: id } },
            { projection: { id: 1 } }
          );
          if (dupe) return sendError(res, 'A user with that email or username already exists', 409);
        }
        delete body.password;
        delete body.id;
        const editable = ['username', 'name', 'email', 'password_hash', 'role', 'is_active'];
        const row = await updateRow(db, 'users', editable, id, body);
        if (row) { delete row.password; delete row.password_hash; }
        return send(res, row);
      }
      if (method === 'DELETE') {
        if (id === null) return sendError(res, 'id is required');
        if (id === payload.id) return sendError(res, 'You cannot delete your own account', 400);
        const existing = await getById(db, 'users', id);
        if (existing && existing.role === 'superadmin') {
          const cnt = await users.countDocuments({ role: 'superadmin', is_active: true });
          if (cnt <= 1) return sendError(res, 'Cannot delete the last remaining superadmin', 400);
        }
        const ok = await deleteRow(db, 'users', id);
        if (!ok) return sendError(res, 'Not found', 404);
        return send(res, { ok: true }, 204);
      }
    }

    // -------------------------------------------------------------------
    // SETTINGS
    // -------------------------------------------------------------------
    if (resource === 'settings') {
      const fields = [
        'sitename', 'email', 'phone', 'address', 'about', 'intro_video', 'hero_image', 'about_image',
        'mission_vision_pdf', 'mission_vision_filename', 'mission_pdf', 'mission_filename', 'vision_pdf', 'vision_filename',
        'facebook_url', 'twitter_url', 'linkedin_url', 'youtube_url',
        'about_paragraph2', 'about_badge1', 'about_badge2', 'about_badge3',
        'notice_enabled', 'notice_title', 'notice_message', 'notice_button_text', 'notice_image',
      ];
      const settings = db.collection('settings');
      if (method === 'GET') {
        const row = await settings.findOne({ id: 1 });
        return send(res, row ? stripId(row) : null);
      }
      if (method === 'PUT') {
        const body = req.body || {};
        const cols = fields.filter((f) => Object.prototype.hasOwnProperty.call(body, f));
        if (cols.length) {
          const set = {};
          cols.forEach((c) => { set[c] = body[c]; });
          await settings.updateOne({ id: 1 }, { $set: set }, { upsert: true });
        }
        const row = await settings.findOne({ id: 1 });
        return send(res, row ? stripId(row) : null);
      }
    }

    // -------------------------------------------------------------------
    // ENQUIRIES / SUBSCRIBERS / APPLICATIONS / ENROLLMENTS (list + delete)
    // -------------------------------------------------------------------
    const LIST_RESOURCES = {
      enquiries: 'enquiries',
      subscribers: 'subscribers',
      'farm-applications': 'farm_applications',
      'service-enrollments': 'service_enrollments',
      'event-participants': 'event_participants',
      'grant-applications': 'grant_applications',
    };
    if (LIST_RESOURCES[resource]) {
      const table = LIST_RESOURCES[resource];
      if (method === 'GET') {
        const rows = await db.collection(table).find({}).sort({ id: -1 }).toArray();
        rows.forEach((row) => {
          if (table === 'farm_applications' || table === 'grant_applications') {
            if (typeof row.interests === 'string') {
              try { row.interests = JSON.parse(row.interests || '[]'); } catch (e) { row.interests = []; }
            } else if (!Array.isArray(row.interests)) {
              row.interests = [];
            }
          }
        });
        return send(res, stripIds(rows));
      }
      if (method === 'DELETE') {
        if (id === null) return sendError(res, 'id is required');
        const ok = await deleteRow(db, table, id);
        if (!ok) return sendError(res, 'Not found', 404);
        return send(res, { ok: true }, 204);
      }
    }

    // -------------------------------------------------------------------
    // DASHBOARD
    // -------------------------------------------------------------------
    if (resource === 'dashboard' && method === 'GET') {
      const count = (table) => db.collection(table).countDocuments();
      return send(res, {
        posts: await count('posts'),
        services: await count('services'),
        projects: await count('projects'),
        enquiries: await count('enquiries'),
        serviceEnrollments: await count('service_enrollments'),
        eventParticipants: await count('event_participants'),
        subscribers: await count('subscribers'),
        farmApplications: await count('farm_applications'),
        grantApplications: await count('grant_applications'),
        publications: await count('publications'),
        grants: await count('grants_table'),
        events: await count('events'),
        trainings: await count('trainings'),
        team: await count('team'),
        collaborations: await count('collaborations'),
      });
    }

    return sendError(res, 'Unknown admin resource', 404);
  } catch (err) {
    console.error(err);
    return sendError(res, 'Server error: ' + err.message, 500);
  }
};
