const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const {
  getDb, send, sendError, applyCommonHeaders, resolveMethod,
  jwtIssue, currentUserOr401,
} = require('./_db');

function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email, role: row.role, provider: row.provider };
}
function storedHashOf(user) {
  return user.password_hash || user.password || '';
}

module.exports = async function handler(req, res) {
  applyCommonHeaders(req, res);
  if (req.method === 'OPTIONS') return void res.status(204).end();

  const action = req.query.action || '';
  const method = resolveMethod(req);
  const db = await getDb();
  const users = db.collection('users');
  const passwordResets = db.collection('password_resets');

  try {
    if (action === 'config' && method === 'GET') {
      return send(res, { googleEnabled: false, googleClientId: null, emailEnabled: false });
    }

    if (action === 'login' && method === 'POST') {
      const body = req.body || {};
      const email = (body.email || '').trim();
      const password = body.password || '';
      if (!email || !password) return sendError(res, 'Email and password are required');

      const user = await users.findOne({ email });
      const hash = user ? storedHashOf(user) : '';
      if (!user || !hash || !(await bcrypt.compare(password, hash))) {
        return sendError(res, 'Invalid credentials', 401);
      }
      if (user.is_active !== undefined && !user.is_active) {
        return sendError(res, 'This account has been deactivated. Contact an administrator.', 403);
      }
      await users.updateOne({ id: user.id }, { $set: { last_login: new Date() }, $inc: { login_count: 1 } });

      const token = jwtIssue({ id: user.id, email: user.email, role: user.role, name: user.name });
      return send(res, { token, user: publicUser(user) });
    }

    if (action === 'register' && method === 'POST') {
      const body = req.body || {};
      const name = (body.name || '').trim();
      const email = (body.email || '').trim();
      const password = body.password || '';
      if (!name || !email || !password) return sendError(res, 'name, email and password are required');
      if (password.length < 6) return sendError(res, 'Password must be at least 6 characters');

      const existing = await users.findOne({ email }, { projection: { id: 1 } });
      if (existing) return sendError(res, 'An account with that email already exists', 409);

      const id = crypto.randomBytes(16).toString('hex');
      const username = (email.split('@')[0] || email).replace(/[^a-zA-Z0-9_.]/g, '');
      const hash = await bcrypt.hash(password, 10);
      await users.insertOne({
        id, username, name, email, password_hash: hash, password: '', role: 'user', provider: 'local',
        avatar: null, is_active: true, force_password_change: false, last_login: null, login_count: 0,
        password_changed_at: null, created_at: new Date(), updated_at: new Date(),
      });
      const token = jwtIssue({ id, email, role: 'user', name });
      return send(res, { token, user: { id, name, email, role: 'user', provider: 'local' } }, 201);
    }

    if (action === 'me' && method === 'GET') {
      const payload = currentUserOr401(req, res);
      if (!payload) return;
      const user = await users.findOne({ id: payload.id });
      if (!user) return sendError(res, 'Not found', 404);
      return send(res, { user: publicUser(user) });
    }

    if (action === 'change-password' && method === 'POST') {
      const payload = currentUserOr401(req, res);
      if (!payload) return;
      const body = req.body || {};
      const current = body.currentPassword || '';
      const next = body.newPassword || '';
      if (!current || !next) return sendError(res, 'currentPassword and newPassword are required');
      if (next.length < 6) return sendError(res, 'Password must be at least 6 characters');

      const user = await users.findOne({ id: payload.id });
      if (!user) return sendError(res, 'Not found', 404);
      const hash = storedHashOf(user);
      if (!hash || !(await bcrypt.compare(current, hash))) return sendError(res, 'Current password is incorrect', 401);

      const newHash = await bcrypt.hash(next, 10);
      await users.updateOne(
        { id: user.id },
        { $set: { password_hash: newHash, force_password_change: false, password_changed_at: new Date() } }
      );
      return send(res, { ok: true });
    }

    if (action === 'change-email' && method === 'POST') {
      const payload = currentUserOr401(req, res);
      if (!payload) return;
      const body = req.body || {};
      const newEmail = (body.newEmail || '').trim();
      const password = body.password || '';
      if (!newEmail || !password) return sendError(res, 'newEmail and password are required');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return sendError(res, 'Please enter a valid email address');

      const user = await users.findOne({ id: payload.id });
      if (!user) return sendError(res, 'Not found', 404);
      const hash = storedHashOf(user);
      if (!hash || !(await bcrypt.compare(password, hash))) return sendError(res, 'Password is incorrect', 401);

      const dupe = await users.findOne({ email: newEmail, id: { $ne: user.id } }, { projection: { id: 1 } });
      if (dupe) return sendError(res, 'An account with that email already exists', 409);

      await users.updateOne({ id: user.id }, { $set: { email: newEmail } });
      const updated = await users.findOne({ id: user.id });
      const token = jwtIssue({ id: updated.id, email: updated.email, role: updated.role, name: updated.name });
      return send(res, { token, user: publicUser(updated) });
    }

    if (action === 'forgot-password' && method === 'POST') {
      const body = req.body || {};
      const email = (body.email || '').trim();
      const generic = { message: 'If an account with that email exists, a password reset link has been sent.' };
      if (!email) return sendError(res, 'email is required');

      const user = await users.findOne({ email });
      if (!user) return send(res, generic);

      const token = crypto.randomBytes(32).toString('hex');
      await passwordResets.insertOne({
        user_id: user.id,
        token,
        expires_at: new Date(Date.now() + 60 * 60 * 1000), // +1 hour
        created_at: new Date(),
      });
      generic.devResetUrl = '/reset-password?token=' + token;
      return send(res, generic);
    }

    if (action === 'reset-password' && method === 'POST') {
      const body = req.body || {};
      const token = body.token || '';
      const newPassword = body.newPassword || '';
      if (!token || !newPassword) return sendError(res, 'token and newPassword are required');
      if (newPassword.length < 6) return sendError(res, 'Password must be at least 6 characters');

      const reset = await passwordResets.findOne({ token, expires_at: { $gt: new Date() } });
      if (!reset) return sendError(res, 'This reset link is invalid or has expired');

      const hash = await bcrypt.hash(newPassword, 10);
      await users.updateOne(
        { id: reset.user_id },
        { $set: { password_hash: hash, force_password_change: false, password_changed_at: new Date() } }
      );
      await passwordResets.deleteMany({ user_id: reset.user_id });
      return send(res, { ok: true });
    }

    return sendError(res, 'Unknown auth action', 404);
  } catch (err) {
    console.error(err);
    return sendError(res, 'Server error: ' + err.message, 500);
  }
};
