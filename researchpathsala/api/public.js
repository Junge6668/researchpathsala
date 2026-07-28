const { getDb, stripId, stripIds, send, sendError, applyCommonHeaders } = require('./_db');

module.exports = async function handler(req, res) {
  applyCommonHeaders(req, res);
  if (req.method === 'OPTIONS') return void res.status(204).end();
  if (req.method !== 'GET') return sendError(res, 'Method not allowed', 405);

  const resource = req.query.resource || '';
  const db = await getDb();

  try {
    switch (resource) {
      case 'posts': {
        const posts = db.collection('posts');
        if (req.query.id) {
          const row = await posts.findOne({ id: parseInt(req.query.id, 10) });
          if (!row) return sendError(res, 'Not found', 404);
          return send(res, stripId(row));
        }
        const postType = req.query.type || '';
        if (postType === 'blog' || postType === 'news') {
          const rows = await posts.find({ status: 'published', type: postType }).sort({ created_at: -1 }).toArray();
          return send(res, stripIds(rows));
        }
        const rows = await posts.find({ status: 'published' }).sort({ created_at: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'services': {
        const rows = await db.collection('services').find({ status: 'active' }).sort({ id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'areas': {
        const rows = await db.collection('areas').find({}).sort({ id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'publications': {
        const rows = await db.collection('publications').find({}).sort({ year: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'programs': {
        const rows = await db.collection('programs').find({}).sort({ date: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'events': {
        const rows = await db.collection('events').find({ status: { $ne: 'completed' } }).sort({ date: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'team': {
        const category = req.query.category || '';
        const filter = category && category !== 'all' ? { category } : {};
        const rows = await db.collection('team').find(filter).sort({ id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'resources': {
        const type = req.query.type || '';
        if (!type) return sendError(res, 'type is required');
        const rows = await db.collection('resources').find({ type }).sort({ id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'settings': {
        const row = await db.collection('settings').findOne({ id: 1 });
        return send(res, row ? stripId(row) : null);
      }
      case 'projects': {
        const rows = await db.collection('projects').find({}).sort({ id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'grants': {
        const rows = await db.collection('grants_table').find({}).sort({ id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'grantees': {
        const rows = await db.collection('grantees').find({}).sort({ id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'trainings': {
        const rows = await db.collection('trainings').find({ status: 'active' }).sort({ id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'collaborations': {
        const rows = await db.collection('collaborations').find({ status: 'active' }).sort({ id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'notes': {
        const category = req.query.category || '';
        const filter = category && category !== 'all' ? { category } : {};
        const rows = await db.collection('notes').find(filter).sort({ created_at: -1, id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'practical-files': {
        const category = req.query.category || '';
        const filter = category && category !== 'all' ? { category } : {};
        const rows = await db.collection('practical_files').find(filter).sort({ created_at: -1, id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'iaas': {
        const rows = await db.collection('iaas').find({}).sort({ created_at: -1, id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'afu-bulletin': {
        const rows = await db.collection('afu_bulletin').find({}).sort({ created_at: -1, id: -1 }).toArray();
        return send(res, stripIds(rows));
      }
      case 'hero-slides': {
        const rows = await db.collection('hero_slides').find({ status: 'active' }).sort({ sort_order: 1, id: 1 }).toArray();
        return send(res, stripIds(rows));
      }
      default:
        return sendError(res, 'Unknown resource', 404);
    }
  } catch (err) {
    console.error(err);
    return sendError(res, 'Server error: ' + err.message, 500);
  }
};
