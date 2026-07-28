// One-time script to create your first admin account.
//
// Usage (run locally, not on Vercel):
//   1. npm install
//   2. Set MONGODB_URI (and MONGODB_DB if you changed it) in a local .env
//      file, or export them in your terminal.
//   3. node create-admin.js "Your Name" you@example.com "your-password"
//
// This inserts a single superadmin user into the `users` collection and
// then exits. Safe to delete this file after you've created your account.

require('dotenv').config();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { MongoClient } = require('mongodb');

async function main() {
  const [, , name, email, password] = process.argv;
  if (!name || !email || !password) {
    console.error('Usage: node create-admin.js "Your Name" you@example.com "your-password"');
    process.exit(1);
  }
  if (password.length < 6) {
    console.error('Password must be at least 6 characters.');
    process.exit(1);
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set. Set it in a .env file or your shell before running this.');
    process.exit(1);
  }

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'research_pathsala');
  const users = db.collection('users');

  const existing = await users.findOne({ email });
  if (existing) {
    console.error(`A user with email ${email} already exists.`);
    await client.close();
    process.exit(1);
  }

  const id = crypto.randomBytes(16).toString('hex');
  const username = (email.split('@')[0] || email).replace(/[^a-zA-Z0-9_.]/g, '');
  const hash = await bcrypt.hash(password, 10);

  await users.insertOne({
    id,
    username,
    name,
    email,
    password_hash: hash,
    password: '',
    role: 'superadmin',
    provider: 'local',
    avatar: null,
    is_active: true,
    force_password_change: false,
    last_login: null,
    login_count: 0,
    password_changed_at: null,
    created_at: new Date(),
    updated_at: new Date(),
  });

  console.log(`Superadmin account created for ${email}. You can now log in.`);
  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
