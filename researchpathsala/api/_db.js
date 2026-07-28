// ============================================================================
// SHARED DB CONNECTION + HELPERS (MongoDB)
// ============================================================================
// Uses module-level caches so the MongoClient connection and one-time seed
// step are reused across warm serverless invocations instead of repeating on
// every request — same pattern the old MySQL pool used.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MongoClient } = require('mongodb');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-to-a-long-random-secret';
const JWT_EXPIRES_SECONDS = 7 * 24 * 60 * 60; // 7 days

let clientPromise;
let seedReady;

// MongoDB Atlas' X.509 auth mechanism needs a client certificate, not just a
// username/password in the URI. Accept it either as a path already on disk
// (MONGODB_TLS_CERT_KEY_FILE) or as base64 text in an env var
// (MONGODB_TLS_CERT_KEY_BASE64), which gets written to a tmp file once per
// cold start. Neither is needed for a normal SCRAM (username/password) URI.
function resolveCertFile() {
  if (process.env.MONGODB_TLS_CERT_KEY_FILE) return process.env.MONGODB_TLS_CERT_KEY_FILE;
  if (process.env.MONGODB_TLS_CERT_KEY_BASE64) {
    const dest = path.join(os.tmpdir(), 'mongodb-client.pem');
    if (!fs.existsSync(dest)) {
      fs.writeFileSync(dest, Buffer.from(process.env.MONGODB_TLS_CERT_KEY_BASE64, 'base64'));
    }
    return dest;
  }
  return null;
}

function getClient() {
  if (!clientPromise) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI environment variable is not set');
    const options = {};
    const certFile = resolveCertFile();
    if (certFile) {
      options.tls = true;
      options.tlsCertificateKeyFile = certFile;
    }
    const client = new MongoClient(uri, options);
    clientPromise = client.connect().catch((err) => {
      clientPromise = undefined; // allow retry on next request if it failed
      throw err;
    });
  }
  return clientPromise;
}

// Idempotent index creation + seed data — Mongo equivalent of the old
// ensureSchema(). Collections themselves need no upfront schema; they're
// created implicitly on first insert.
async function ensureSeed(db) {
  const users = db.collection('users');
  const settings = db.collection('settings');

  await users.createIndex({ email: 1 }, { unique: true }).catch(() => {});
  await users.createIndex({ username: 1 }, { unique: true, sparse: true }).catch(() => {});
  await db.collection('subscribers').createIndex({ email: 1 }, { unique: true }).catch(() => {});
  await db.collection('password_resets').createIndex({ token: 1 }, { unique: true }).catch(() => {});
  await db.collection('password_resets').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }).catch(() => {});

  // No default admin account is auto-created. Run `node create-admin.js`
  // once (see README) to create your own first superadmin login.

  if ((await settings.countDocuments({ id: 1 })) === 0) {
    await settings.insertOne({
      id: 1,
      sitename: 'Research Pathsala',
      email: 'researchpathsala@gmail.com',
      phone: '+977 9744520149',
      address: 'Kathmandu, Nepal',
      about: 'Research Pathsala Pvt. Ltd. is a Nepal-based private research and consultancy organization dedicated to empowering researchers, academicians, and institutions.',
      about_paragraph2: 'We work with students, researchers, academicians, NGOs, INGOs, government agencies and private organizations.',
      about_badge1: 'Integrity',
      about_badge2: 'Accountability',
      about_badge3: 'Excellence',
    });
  }
}

async function getDb() {
  const client = await getClient();
  const db = client.db(process.env.MONGODB_DB || 'research_pathsala');
  if (!seedReady) {
    seedReady = ensureSeed(db).catch((err) => {
      seedReady = undefined; // allow retry on next request if it failed
      throw err;
    });
  }
  await seedReady;
  return db;
}

// Auto-increment style numeric ids, kept for compatibility with the existing
// front end: index.html embeds ids as unquoted numeric literals in
// onclick="editX(${row.id})" handlers all over the page, and sorts/compares
// them as numbers (e.g. `.sort((a,b) => b.id - a.id)`). Using Mongo's default
// ObjectId strings there would break both. This mirrors MySQL's
// AUTO_INCREMENT instead, via a small counters collection.
async function nextId(db, name) {
  const doc = await db.collection('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return doc.seq;
}

// Every doc carries Mongo's own ObjectId in `_id` alongside our numeric `id`
// field; strip it before sending JSON to the client so responses match the
// old MySQL shape exactly (which had no such field).
function stripId(doc) {
  if (doc && Object.prototype.hasOwnProperty.call(doc, '_id')) delete doc._id;
  return doc;
}
function stripIds(docs) {
  docs.forEach(stripId);
  return docs;
}

// ---------------------------------------------------------------------------
// RESPONSE / REQUEST HELPERS
// ---------------------------------------------------------------------------
function send(res, data, code = 200) {
  res.status(code);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(data === undefined ? '' : JSON.stringify(data));
}
function sendError(res, message, code = 400) {
  send(res, { error: message }, code);
}

function applyCommonHeaders(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

// Resolve the effective HTTP method, honoring ?_method=PUT/DELETE overrides
// the same way config.php did.
function resolveMethod(req) {
  let method = (req.method || 'GET').toUpperCase();
  if (req.query && req.query._method) method = String(req.query._method).toUpperCase();
  return method;
}

function jwtIssue(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_SECONDS });
}
function jwtVerify(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return null;
  }
}
function getAuthHeader(req) {
  const header = req.headers['authorization'] || req.headers['Authorization'];
  if (header) return header;
  if (req.query && req.query.token) return 'Bearer ' + req.query.token;
  return '';
}
// Returns the JWT payload, or sends 401 and returns null if missing/invalid.
// Callers must `if (!payload) return;` immediately after calling this.
function currentUserOr401(req, res) {
  const header = getAuthHeader(req);
  if (!header || header.toLowerCase().indexOf('bearer ') !== 0) {
    sendError(res, 'Missing token', 401);
    return null;
  }
  const token = header.slice(7).trim();
  const payload = jwtVerify(token);
  if (!payload) {
    sendError(res, 'Invalid or expired token', 401);
    return null;
  }
  return payload;
}
// Returns true if allowed; sends 403 and returns false otherwise.
function requireRole(res, payload, allowedRoles) {
  if (!allowedRoles.includes(payload && payload.role)) {
    sendError(res, 'You do not have permission to perform this action', 403);
    return false;
  }
  return true;
}

module.exports = {
  getDb,
  nextId,
  stripId,
  stripIds,
  send,
  sendError,
  applyCommonHeaders,
  resolveMethod,
  jwtIssue,
  jwtVerify,
  currentUserOr401,
  requireRole,
};
