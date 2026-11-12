const express = require('express'), path = require('path'), fs = require('fs');
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), multer = require('multer');
const db = require('./db');
const { matchesFilters, sortOrder, uploadSignatureMatches } = require('./helpers');

// Load local development settings without requiring an additional package.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const entry = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!entry || Object.prototype.hasOwnProperty.call(process.env, entry[1])) continue;
    const value = entry[2].replace(/^(['"])(.*)\1$/, '$2');
    process.env[entry[1]] = value;
  }
}

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters before starting CRIB.');
const PORT = process.env.PORT || 3000;
const UP = path.join(__dirname, '..', 'uploads');
const VERIFY_UP = path.join(UP, 'verification');
fs.mkdirSync(UP, { recursive: true });
fs.mkdirSync(VERIFY_UP, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UP,
    filename: (q, f, cb) => cb(null, Date.now() + '-' + Math.round(Math.random() * 1e6) + path.extname(f.originalname).toLowerCase()),
  }),
  limits: { fileSize: 50e6, files: 8 },
  fileFilter: (q, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype) || /^video\/(mp4|webm)$/.test(f.mimetype)),
});
const proofUpload = multer({
  storage: multer.diskStorage({
    destination: VERIFY_UP,
    filename: (q, f, cb) => cb(null, Date.now() + '-' + Math.round(Math.random() * 1e6) + path.extname(f.originalname).toLowerCase()),
  }), limits: { fileSize: 12e6, files: 1 },
  fileFilter: (q, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype) || f.mimetype === 'application/pdf'),
});

const app = express();
app.use(express.json());
const sessionCookie = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api', maxAge: 7 * 24 * 60 * 60 * 1000 };
const setSession = (res, user) => res.cookie('crib_session', sign(user), sessionCookie).json({ user });
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try { if (new URL(origin).host.toLowerCase() !== req.get('host').toLowerCase()) return res.status(403).json({ error: 'Cross-origin request rejected' }); }
    catch { return res.status(403).json({ error: 'Invalid request origin' }); }
  }
  next();
});
const createRateLimiter = (max, windowMs) => {
  const attempts = new Map();
  const cleanup = setInterval(() => { const now = Date.now(); for (const [ip, entry] of attempts) if (entry.resetAt <= now) attempts.delete(ip); }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now(), key = req.ip || req.socket.remoteAddress || 'unknown';
    let entry = attempts.get(key);
    if (!entry || entry.resetAt <= now) { entry = { count: 0, resetAt: now + windowMs }; attempts.set(key, entry); }
    entry.count++;
    if (entry.count > max) { res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000))); return res.status(429).json({ error: 'Too many attempts. Please try again later.' }); }
    next();
  };
};
const registerRateLimit = createRateLimiter(5, 15 * 60 * 1000);
const loginRateLimit = createRateLimiter(10, 15 * 60 * 1000);
app.use('/uploads/verification', (q, res) => res.status(403).json({ error: 'Verification documents are private' }));
app.use('/uploads', express.static(UP));
app.use(express.static(path.join(__dirname, '..', 'public')));

const validateUploadedFiles = (req, res, next) => {
  const files = req.files ? Object.values(req.files).flat() : req.file ? [req.file] : [];
  let invalid = false;
  for (const file of files) {
    const fd = fs.openSync(file.path, 'r'), header = Buffer.alloc(16);
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    if (!uploadSignatureMatches(header, file.mimetype, file.fieldname)) invalid = true;
  }
  if (!invalid) return next();
  for (const file of files) { try { fs.unlinkSync(file.path); } catch {} }
  return res.status(400).json({ error: 'One or more uploaded files do not match their file type.' });
};

const wrap = fn => (req, res) => { try { fn(req, res); } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); } };
const bearer = req => {
  const authorization = req.headers.authorization || '';
  if (authorization.startsWith('Bearer ')) return authorization.slice(7);
  const cookie = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('crib_session='));
  try { return cookie ? decodeURIComponent(cookie.slice('crib_session='.length)) : ''; } catch { return ''; }
};
const auth = role => (req, res, next) => {
  const token = bearer(req);
  try { req.user = jwt.verify(token, SECRET); } catch { return res.status(401).json({ error: 'Please log in' }); }
  if ((req.headers.authorization || '').startsWith('Bearer ')) {
    res.cookie('crib_session', token, sessionCookie);
    res.set('X-CRIB-Session-Migrated', '1');
  }
  if (role && req.user.role !== role) return res.status(403).json({ error: 'Not allowed for your account type' });
  next();
};
const optAuth = (req, res, next) => { try { req.user = jwt.verify(bearer(req), SECRET); } catch {} next(); };
const adminAuth = (req, res, next) => {
  if (!process.env.ADMIN_KEY || req.get('x-admin-key') !== process.env.ADMIN_KEY) return res.status(403).json({ error: 'Admin access required' });
  next();
};
const sign = u => jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: '7d' });
const parse = l => ({ ...l, images: JSON.parse(l.images || '[]'), videos: JSON.parse(l.videos_json || '[]'), details: JSON.parse(l.details_json || '{}') });
const notifyListingMatches = listing => {
  if (!process.env.ALERT_WEBHOOK_URL || typeof fetch !== 'function') return;
  const subscribers = db.prepare(`SELECT s.name,s.filters_json,u.email,u.phone FROM saved_searches s JOIN users u ON u.id=s.user_id`).all();
  for (const subscriber of subscribers) {
    const filters=JSON.parse(subscriber.filters_json),channels=filters.alert_channels||[];
    if(!matchesFilters(filters,listing)||!channels.length)continue;
    fetch(process.env.ALERT_WEBHOOK_URL,{method:'POST',headers:{'content-type':'application/json',...(process.env.ALERT_WEBHOOK_SECRET?{'x-crib-hook-secret':process.env.ALERT_WEBHOOK_SECRET}:{})},
      body:JSON.stringify({event:'new_listing_match',channels,recipient:{email:subscriber.email,phone:subscriber.phone},search:subscriber.name,listing})}).catch(()=>{});
  }
};

app.get('/api/config', (q, res) => res.json({ currency: process.env.CURRENCY || 'NGN', agentFeeRate: Number(process.env.AGENT_FEE_RATE ?? 0.1), listingFee: Number(process.env.LISTING_FEE || 0), alertWebhook: !!process.env.ALERT_WEBHOOK_URL }));
app.get('/manifest.webmanifest', (q, res) => res.sendFile(path.join(__dirname, '..', 'public', 'manifest.webmanifest')));
app.get('/api/me', auth(), wrap((req, res) => {
  const profile = db.prepare('SELECT id, name, email, phone, role, verified, tenant_verified, employment, references_text, created_at FROM users WHERE id=?').get(req.user.id);
  if (!profile) return res.status(404).json({ error: 'Account not found' });
  res.json(profile);
}));
app.get('/api/users/:id/profile', optAuth, wrap((req, res) => {
  const profile = db.prepare('SELECT id, name, role, verified, tenant_verified, created_at FROM users WHERE id=?').get(req.params.id);
  if (!profile) return res.status(404).json({ error: 'Profile not found' });
  if (profile.role === 'tenant') {
    const allowed = req.user?.role === 'landlord' && !!db.prepare(`SELECT 1 FROM listings l JOIN inquiries i ON i.listing_id=l.id
      WHERE l.landlord_id=? AND i.tenant_id=? UNION SELECT 1 FROM tenancies WHERE landlord_id=? AND tenant_id=? LIMIT 1`)
      .get(req.user.id,profile.id,req.user.id,profile.id);
    if(allowed){const privateDetails=db.prepare('SELECT employment,references_text FROM users WHERE id=?').get(profile.id);Object.assign(profile,privateDetails,{screening_access:true})}
  }
  const stats = db.prepare('SELECT ROUND(AVG(rating), 1) average, COUNT(*) count FROM tenancy_reviews WHERE reviewee_id=?').get(profile.id);
  const reviews = db.prepare(`SELECT r.id,r.tenancy_id,r.rating,r.comment,r.created_at,r.updated_at,u.role reviewer_role
    FROM tenancy_reviews r JOIN users u ON u.id=r.reviewer_id WHERE r.reviewee_id=? ORDER BY r.updated_at DESC`).all(profile.id);
  const latestTenancy = req.user && profile.id !== req.user.id && profile.role !== req.user.role
    ? db.prepare(`SELECT * FROM tenancies WHERE ((landlord_id=? AND tenant_id=?) OR (landlord_id=? AND tenant_id=?))
      AND status IN('active','ended') ORDER BY id DESC LIMIT 1`).get(
        profile.role === 'landlord' ? profile.id : req.user.id, profile.role === 'landlord' ? req.user.id : profile.id,
        profile.role === 'tenant' ? profile.id : req.user.id, profile.role === 'tenant' ? req.user.id : profile.id)
    : null;
  const canReview = !!latestTenancy;
  const ownReview = canReview ? db.prepare('SELECT id,tenancy_id,rating,comment FROM tenancy_reviews WHERE tenancy_id=? AND reviewer_id=?').get(latestTenancy.id, req.user.id) || null : null;
  res.json({ ...profile, rating: stats.average || 0, rating_count: stats.count, reviews,
    can_review: canReview, review_tenancy_id: latestTenancy?.id || null, own_review: ownReview });
}));
app.post('/api/users/:id/reviews', auth(), wrap((req, res) => {
  const reviewee = db.prepare('SELECT id, role FROM users WHERE id=?').get(req.params.id);
  if (!reviewee || reviewee.id === req.user.id || reviewee.role === req.user.role) return res.status(404).json({ error: 'Review profile not found' });
  const rating = Number(req.body.rating), comment = String(req.body.comment || '').trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5 stars' });
  if (comment.length > 1200) return res.status(400).json({ error: 'Review must be 1,200 characters or fewer' });
  const landlordId = req.user.role === 'landlord' ? req.user.id : reviewee.id;
  const tenantId = req.user.role === 'tenant' ? req.user.id : reviewee.id;
  const tenancy = db.prepare(`SELECT id FROM tenancies WHERE landlord_id=? AND tenant_id=? AND status IN('active','ended') ORDER BY id DESC LIMIT 1`)
    .get(landlordId, tenantId);
  if (!tenancy) return res.status(403).json({ error: 'Reviews are available after a landlord confirms the tenancy' });
  db.prepare(`INSERT INTO tenancy_reviews(tenancy_id,reviewer_id,reviewee_id,rating,comment) VALUES(?,?,?,?,?)
    ON CONFLICT(tenancy_id,reviewer_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,updated_at=CURRENT_TIMESTAMP`)
    .run(tenancy.id, req.user.id, reviewee.id, rating, comment);
  res.json({ ok: true });
}));
app.post('/api/me/tenant-profile', auth('tenant'), wrap((req, res) => {
  const employment = String(req.body.employment || '').trim().slice(0, 300);
  const references = String(req.body.references_text || '').trim().slice(0, 1200);
  db.prepare('UPDATE users SET employment=?,references_text=? WHERE id=?').run(employment, references, req.user.id);
  res.json({ ok: true });
}));
app.get('/api/me/verification', auth(), wrap((req, res) => res.json(db.prepare(`SELECT id,doc_type,status,submitted_at,reviewed_at,reviewer_note
  FROM verification_submissions WHERE user_id=? ORDER BY id DESC`).all(req.user.id))));
app.post('/api/me/verification', auth(), proofUpload.single('document'), validateUploadedFiles, wrap((req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF or image file' });
  const allowed = req.user.role === 'landlord' ? ['utility_bill','title_document','identity'] : ['identity','employment','reference'];
  const docType = String(req.body.doc_type || '');
  if (!allowed.includes(docType)) { fs.unlinkSync(req.file.path); return res.status(400).json({ error: 'Choose a document type for your account' }); }
  const result = db.prepare('INSERT INTO verification_submissions(user_id,doc_type,file_path) VALUES(?,?,?)')
    .run(req.user.id, docType, req.file.filename);
  res.json({ id: result.lastInsertRowid, status: 'pending' });
}));
app.get('/api/admin/verifications', adminAuth, wrap((req, res) => res.json(db.prepare(`SELECT v.id,v.doc_type,v.status,v.submitted_at,u.id user_id,u.name,u.email,u.role
  FROM verification_submissions v JOIN users u ON u.id=v.user_id WHERE v.status='pending' ORDER BY v.id`).all())));
app.get('/api/admin/verifications/:id/document', adminAuth, wrap((req, res) => {
  const doc = db.prepare('SELECT file_path FROM verification_submissions WHERE id=?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  res.sendFile(path.join(VERIFY_UP, path.basename(doc.file_path)));
}));
app.patch('/api/admin/verifications/:id', adminAuth, wrap((req, res) => {
  const status = ['approved','rejected'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Choose approve or reject' });
  const result = db.prepare(`UPDATE verification_submissions SET status=?,reviewed_at=CURRENT_TIMESTAMP,reviewer_note=? WHERE id=?`)
    .run(status, String(req.body.note || '').slice(0, 500), req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Submission not found' });
  const submission = db.prepare('SELECT user_id FROM verification_submissions WHERE id=?').get(req.params.id);
  const user = db.prepare('SELECT role FROM users WHERE id=?').get(submission.user_id);
    const approved = db.prepare("SELECT 1 FROM verification_submissions WHERE user_id=? AND status='approved' LIMIT 1").get(submission.user_id);
    db.prepare(`UPDATE users SET ${user.role === 'landlord' ? 'verified' : 'tenant_verified'}=? WHERE id=?`)
      .run(approved ? 1 : 0, submission.user_id);
  res.json({ ok: true });
}));
app.get('/api/admin/reports', adminAuth, wrap((req, res) => res.json(db.prepare(`SELECT r.id,r.reason,r.status,r.created_at,m.body,m.inquiry_id,u.name reporter
  FROM message_reports r JOIN messages m ON m.id=r.message_id JOIN users u ON u.id=r.reporter_id
  WHERE r.status='open' ORDER BY r.id`).all())));
app.patch('/api/admin/reports/:id', adminAuth, wrap((req, res) => {
  const status = ['reviewed','dismissed'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Choose a report status' });
  res.json({ ok: !!db.prepare('UPDATE message_reports SET status=? WHERE id=?').run(status, req.params.id).changes });
}));

// ---- Auth
app.post('/api/auth/register', registerRateLimit, wrap((req, res) => {
  const { name, email, phone, password, role } = req.body;
  if (!name || !email || !password || password.length < 8 || !['tenant', 'landlord'].includes(role))
    return res.status(400).json({ error: 'Fill every field. Password needs 8+ characters.' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase()))
    return res.status(409).json({ error: 'That email is already registered' });
  const r = db.prepare('INSERT INTO users(name,email,phone,password,role) VALUES(?,?,?,?,?)')
    .run(name, email.toLowerCase(), phone || '', bcrypt.hashSync(password, 10), role);
  const user = { id: r.lastInsertRowid, name, role };
  setSession(res, user);
}));
app.post('/api/auth/login', loginRateLimit, wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((req.body.email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(req.body.password || '', u.password)) return res.status(401).json({ error: 'Wrong email or password' });
  const user = { id: u.id, name: u.name, role: u.role };
  setSession(res, user);
}));
app.post('/api/auth/logout', (req, res) => res.clearCookie('crib_session', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api' }).json({ ok: true }));

// ---- Listings (public search)
app.get('/api/listings', wrap((req, res) => {
  const { q, city, type, min, max, beds } = req.query; const a = [];
  let sql = `SELECT l.*, u.name landlord, u.verified FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.status='available'`;
  if (q) { sql += ' AND (l.title LIKE ? OR l.area LIKE ? OR l.description LIKE ?)'; a.push(...Array(3).fill(`%${q}%`)); }
  if (city) { sql += ' AND l.city LIKE ?'; a.push(`%${city}%`); }
  if (type) { sql += ' AND l.type=?'; a.push(type); }
  if (min && Number(min) > 0) { sql += ' AND l.price>=?'; a.push(Number(min)); }
  if (max) { sql += ' AND l.price<=?'; a.push(+max); }
  if (beds) { sql += ' AND l.bedrooms>=?'; a.push(+beds); }
  for (const key of ['power','water','internet','security','flooding','noise']) if (req.query[key]) {
    sql += ` AND json_extract(l.details_json,'$.${key}') LIKE ?`; a.push(`%${req.query[key]}%`);
  }
  const sort = ['newest', 'price_asc', 'price_desc'].includes(req.query.sort) ? req.query.sort : 'newest';
  const order = sortOrder(sort);
  const requestedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(requestedLimit) ? Math.min(60, Math.max(1, requestedLimit)) : 60;
  const requestedOffset = Number.parseInt(req.query.offset, 10);
  const offset = Number.isFinite(requestedOffset) ? Math.min(1000000, Math.max(0, requestedOffset)) : 0;
  const listings = db.prepare(`${sql} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...a, limit, offset).map(row => {
    const areaAverage = db.prepare(`SELECT AVG(price) average FROM listings WHERE status='available' AND lower(city)=lower(?) AND lower(area)=lower(?)`).get(row.city, row.area).average || 0;
    return { ...parse(row), area_average: Math.round(areaAverage), price_flag: areaAverage > 0 && row.price < areaAverage * 0.55 };
  });
  res.json(listings);
}));
app.get('/api/listings/:id', optAuth, wrap((req, res) => {
  const l = db.prepare(`SELECT l.*, u.name landlord, u.verified, u.phone FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.id=?`).get(req.params.id);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  if (!req.user) delete l.phone; // contact details only for logged-in users (anti-scraping)
  const areaAverage = db.prepare(`SELECT AVG(price) average FROM listings WHERE status='available' AND lower(city)=lower(?) AND lower(area)=lower(?)`).get(l.city,l.area).average || 0;
  l.area_average = Math.round(areaAverage); l.price_flag = areaAverage > 0 && l.price < areaAverage * 0.55;
  l.saved = req.user ? !!db.prepare('SELECT 1 FROM favorites WHERE user_id=? AND listing_id=?').get(req.user.id, l.id) : false;
  res.json(parse(l));
}));

// ---- Listings (landlord)
app.get('/api/my/listings', auth('landlord'), wrap((req, res) =>
  res.json(db.prepare('SELECT * FROM listings WHERE landlord_id=? ORDER BY id DESC').all(req.user.id).map(parse))));
app.get('/api/my/landlord-metrics', auth('landlord'), wrap((req,res)=>{
  const rate=Number(process.env.AGENT_FEE_RATE??0.1);
  const rows=db.prepare('SELECT monthly_rent FROM tenancies WHERE landlord_id=?').all(req.user.id);
  res.json({confirmed_tenancies:rows.length,annual_rent:rows.reduce((sum,r)=>sum+r.monthly_rent*12,0),estimated_agent_fees_avoided:Math.round(rows.reduce((sum,r)=>sum+r.monthly_rent*12*rate,0)),agent_fee_rate:rate,listing_fee:Number(process.env.LISTING_FEE||0)});
}));
app.post('/api/listings', auth('landlord'), upload.fields([{ name: 'images', maxCount: 6 }, { name: 'videos', maxCount: 1 }]), validateUploadedFiles, wrap((req, res) => {
  const b = req.body;
  if (!b.title || !(+b.price > 0)) return res.status(400).json({ error: 'Title and a valid price are required' });
  const files = req.files || {}, imgs = (files.images || []).map(f => '/uploads/' + f.filename), videos = (files.videos || []).map(f => '/uploads/' + f.filename);
  const details = Object.fromEntries(['power','water','internet','security','flooding','noise'].map(k => [k, String(b[k] || '').trim().slice(0,160)]));
  const lat = b.latitude === '' ? null : Number(b.latitude), lng = b.longitude === '' ? null : Number(b.longitude);
  const r = db.prepare(`INSERT INTO listings(landlord_id,title,description,type,city,area,price,bedrooms,bathrooms,images,details_json,videos_json,latitude,longitude)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.user.id, b.title, b.description || '', b.type || 'Apartment', b.city || '', b.area || '', +b.price, +b.bedrooms || 1, +b.bathrooms || 1, JSON.stringify(imgs), JSON.stringify(details), JSON.stringify(videos), Number.isFinite(lat)?lat:null, Number.isFinite(lng)?lng:null);
  notifyListingMatches({id:r.lastInsertRowid,title:b.title,description:b.description||'',price:+b.price,city:b.city||'',area:b.area||'',type:b.type||'Apartment',bedrooms:+b.bedrooms||1,details});
  res.json({ id: r.lastInsertRowid });
}));
app.patch('/api/listings/:id/status', auth('landlord'), wrap((req, res) => {
  const s = req.body.status === 'rented' ? 'rented' : 'available';
  const r = db.prepare('UPDATE listings SET status=? WHERE id=? AND landlord_id=?').run(s, req.params.id, req.user.id);
  res.status(r.changes ? 200 : 404).json({ ok: !!r.changes });
}));
app.delete('/api/listings/:id', auth('landlord'), wrap((req, res) => {
  const r = db.prepare('DELETE FROM listings WHERE id=? AND landlord_id=?').run(req.params.id, req.user.id);
  res.status(r.changes ? 200 : 404).json({ ok: !!r.changes });
}));

// ---- Favorites (tenant)
app.get('/api/favorites', auth(), wrap((req, res) =>
  res.json(db.prepare(`SELECT l.*, u.name landlord, u.verified FROM favorites f JOIN listings l ON l.id=f.listing_id JOIN users u ON u.id=l.landlord_id WHERE f.user_id=?`).all(req.user.id).map(parse))));
app.post('/api/favorites/:id', auth(), wrap((req, res) => {
  db.prepare('INSERT OR IGNORE INTO favorites VALUES(?,?)').run(req.user.id, req.params.id); res.json({ ok: true });
}));
app.delete('/api/favorites/:id', auth(), wrap((req, res) => {
  db.prepare('DELETE FROM favorites WHERE user_id=? AND listing_id=?').run(req.user.id, req.params.id); res.json({ ok: true });
}));

// ---- Inquiries & messages (tenant <-> landlord, direct)
app.post('/api/listings/:id/inquiries', auth('tenant'), wrap((req, res) => {
  const body = (req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Write a message to the landlord' });
  if (!db.prepare('SELECT 1 FROM listings WHERE id=?').get(req.params.id)) return res.status(404).json({ error: 'Listing not found' });
  db.prepare('INSERT OR IGNORE INTO inquiries(listing_id,tenant_id) VALUES(?,?)').run(req.params.id, req.user.id);
  const inq = db.prepare('SELECT id FROM inquiries WHERE listing_id=? AND tenant_id=?').get(req.params.id, req.user.id);
  db.prepare('INSERT INTO messages(inquiry_id,sender_id,body) VALUES(?,?,?)').run(inq.id, req.user.id, body);
  res.json({ id: inq.id });
}));
app.get('/api/inquiries', auth(), wrap((req, res) => res.json(db.prepare(`
  SELECT i.id, i.listing_id, i.tenant_id, l.landlord_id, l.title, l.price annual_rent, t.name tenant, o.name landlord,
    (SELECT body FROM messages WHERE inquiry_id=i.id ORDER BY id DESC LIMIT 1) last
  FROM inquiries i JOIN listings l ON l.id=i.listing_id JOIN users t ON t.id=i.tenant_id JOIN users o ON o.id=l.landlord_id
  WHERE i.tenant_id=? OR l.landlord_id=? ORDER BY i.id DESC`).all(req.user.id, req.user.id))));
const threadFor = (id, uid) => db.prepare(`SELECT i.id, l.title FROM inquiries i JOIN listings l ON l.id=i.listing_id
  WHERE i.id=? AND (i.tenant_id=? OR l.landlord_id=?)`).get(id, uid, uid);
app.get('/api/inquiries/:id/messages', auth(), wrap((req, res) => {
  const t = threadFor(req.params.id, req.user.id);
  if (!t) return res.status(404).json({ error: 'Conversation not found' });
  res.json({ ...t, me: req.user.id, messages: db.prepare('SELECT m.*, u.name sender FROM messages m JOIN users u ON u.id=m.sender_id WHERE inquiry_id=? ORDER BY m.id').all(t.id) });
}));
app.post('/api/inquiries/:id/messages', auth(), wrap((req, res) => {
  const body = (req.body.body || '').trim();
  if (!body || !threadFor(req.params.id, req.user.id)) return res.status(400).json({ error: 'Message not sent' });
  db.prepare('INSERT INTO messages(inquiry_id,sender_id,body) VALUES(?,?,?)').run(req.params.id, req.user.id, body);
  res.json({ ok: true });
}));
app.post('/api/messages/:id/report', auth(), wrap((req, res) => {
  const message = db.prepare(`SELECT m.id,m.inquiry_id FROM messages m JOIN inquiries i ON i.id=m.inquiry_id JOIN listings l ON l.id=i.listing_id
    WHERE m.id=? AND (i.tenant_id=? OR l.landlord_id=?)`).get(req.params.id, req.user.id, req.user.id);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  db.prepare('INSERT OR IGNORE INTO message_reports(message_id,reporter_id,reason) VALUES(?,?,?)')
    .run(message.id, req.user.id, String(req.body.reason || 'Possible scam or suspicious payment request').slice(0,500));
  res.json({ ok: true });
}));

// Viewing availability and bookings
app.get('/api/listings/:id/viewings', optAuth, wrap((req,res) => {
  const slots=db.prepare(`SELECT s.id,s.starts_at,s.ends_at,s.status,b.tenant_id,b.status booking_status
    FROM viewing_slots s LEFT JOIN viewing_bookings b ON b.slot_id=s.id
    WHERE s.listing_id=? AND (s.status='open' OR b.tenant_id=?) ORDER BY s.starts_at`).all(req.params.id,req.user?.id||-1);
  res.json(slots);
}));
app.post('/api/listings/:id/viewings', auth('landlord'), wrap((req,res) => {
  const listing=db.prepare('SELECT id FROM listings WHERE id=? AND landlord_id=?').get(req.params.id,req.user.id);
  if(!listing)return res.status(404).json({error:'Listing not found'});
  const starts=new Date(req.body.starts_at),ends=new Date(req.body.ends_at);
  if(!Number.isFinite(+starts)||!Number.isFinite(+ends)||starts<=new Date()||ends<=starts)return res.status(400).json({error:'Choose a future viewing time and a later end time'});
  const result=db.prepare('INSERT INTO viewing_slots(listing_id,landlord_id,starts_at,ends_at) VALUES(?,?,?,?)')
    .run(listing.id,req.user.id,starts.toISOString(),ends.toISOString());
  res.json({id:result.lastInsertRowid});
}));
app.post('/api/viewings/:id/book', auth('tenant'), wrap((req,res) => {
  const slot=db.prepare(`SELECT s.*,l.status listing_status FROM viewing_slots s JOIN listings l ON l.id=s.listing_id WHERE s.id=?`).get(req.params.id);
  if(!slot||slot.status!=='open'||slot.listing_status!=='available')return res.status(409).json({error:'That viewing slot is no longer available'});
  const landlord=db.prepare('SELECT landlord_id FROM listings WHERE id=?').get(slot.listing_id).landlord_id;
  if(landlord===req.user.id)return res.status(403).json({error:'You cannot book your own viewing'});
  const book=db.transaction(()=>{
    db.prepare('INSERT OR IGNORE INTO inquiries(listing_id,tenant_id) VALUES(?,?)').run(slot.listing_id,req.user.id);
    const inquiry=db.prepare('SELECT id FROM inquiries WHERE listing_id=? AND tenant_id=?').get(slot.listing_id,req.user.id);
    const changed=db.prepare("UPDATE viewing_slots SET status='booked' WHERE id=? AND status='open'").run(slot.id);
    if(!changed.changes)throw new Error('That viewing slot is no longer available');
    return db.prepare('INSERT INTO viewing_bookings(slot_id,tenant_id,inquiry_id) VALUES(?,?,?)').run(slot.id,req.user.id,inquiry.id).lastInsertRowid;
  });
  try{res.json({id:book()})}catch(e){res.status(409).json({error:e.message})}
}));
app.get('/api/my/viewings', auth(), wrap((req,res)=>{
  const rows=req.user.role==='landlord'
    ?db.prepare(`SELECT s.*,l.title,b.id booking_id,b.status booking_status,t.name tenant FROM viewing_slots s JOIN listings l ON l.id=s.listing_id
      LEFT JOIN viewing_bookings b ON b.slot_id=s.id LEFT JOIN users t ON t.id=b.tenant_id WHERE s.landlord_id=? ORDER BY s.starts_at`).all(req.user.id)
    :db.prepare(`SELECT s.*,l.title,b.id booking_id,b.status booking_status,o.name landlord FROM viewing_bookings b JOIN viewing_slots s ON s.id=b.slot_id
      JOIN listings l ON l.id=s.listing_id JOIN users o ON o.id=s.landlord_id WHERE b.tenant_id=? ORDER BY s.starts_at`).all(req.user.id);
  res.json(rows);
}));
app.delete('/api/viewings/:id', auth(), wrap((req,res)=>{
  const slot=db.prepare('SELECT * FROM viewing_slots WHERE id=?').get(req.params.id);
  if(!slot)return res.status(404).json({error:'Viewing slot not found'});
  if(slot.landlord_id!==req.user.id && req.user.role!=='landlord')return res.status(403).json({error:'Not allowed'});
  if(slot.landlord_id!==req.user.id && !db.prepare('SELECT 1 FROM viewing_bookings WHERE slot_id=? AND tenant_id=?').get(slot.id,req.user.id))return res.status(403).json({error:'Not allowed'});
  db.prepare("UPDATE viewing_slots SET status='cancelled' WHERE id=?").run(slot.id);
  db.prepare("UPDATE viewing_bookings SET status='cancelled' WHERE slot_id=?").run(slot.id);
  res.json({ok:true});
}));

// Confirmed tenancies unlock two-way reviews, agreements, and rent tracking.
app.post('/api/inquiries/:id/tenancy', auth('landlord'), wrap((req,res)=>{
  const inquiry=db.prepare(`SELECT i.id,i.tenant_id,l.id listing_id,l.landlord_id,l.price,l.status listing_status FROM inquiries i JOIN listings l ON l.id=i.listing_id WHERE i.id=? AND l.landlord_id=?`).get(req.params.id,req.user.id);
  if(!inquiry)return res.status(404).json({error:'Conversation not found'});
  const existing=db.prepare('SELECT id,status FROM tenancies WHERE listing_id=? AND tenant_id=?').get(inquiry.listing_id,inquiry.tenant_id);
  if(inquiry.listing_status==='rented'&&!existing)return res.status(409).json({error:'This listing has already been marked rented'});
  const startDate=String(req.body.start_date||'').slice(0,10),duration=Math.max(1,Math.min(60,Number(req.body.duration_months)||12));
  const parsedStartDate=new Date(startDate+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||Number.isNaN(parsedStartDate.getTime())||parsedStartDate.toISOString().slice(0,10)!==startDate)return res.status(400).json({error:'Choose a valid tenancy start date'});
  const rent=Math.max(0,Number(req.body.monthly_rent)||0),rules=String(req.body.rules||'').slice(0,3000);
  const create=db.transaction(()=>{
    const result=db.prepare(`INSERT INTO tenancies(listing_id,landlord_id,tenant_id,start_date,monthly_rent,duration_months,rules)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(listing_id,tenant_id) DO UPDATE SET start_date=excluded.start_date,monthly_rent=excluded.monthly_rent,duration_months=excluded.duration_months,rules=excluded.rules,status='active'`)
      .run(inquiry.listing_id,req.user.id,inquiry.tenant_id,startDate,rent,duration,rules);
    const tenancy=db.prepare('SELECT id FROM tenancies WHERE listing_id=? AND tenant_id=?').get(inquiry.listing_id,inquiry.tenant_id);
    db.prepare("UPDATE listings SET status='rented' WHERE id=?").run(inquiry.listing_id);
    db.prepare("UPDATE viewing_slots SET status='cancelled' WHERE listing_id=? AND status='open'").run(inquiry.listing_id);
    const base=new Date(startDate+'T00:00:00Z');
    for(let i=0;i<duration;i++){const due=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+i,base.getUTCDate())).toISOString().slice(0,10);
      db.prepare('INSERT OR IGNORE INTO rent_records(tenancy_id,due_date,amount) VALUES(?,?,?)').run(tenancy.id,due,rent)}
    return tenancy.id;
  });
  res.json({id:create()});
}));
app.get('/api/my/tenancies', auth(), wrap((req,res)=>res.json(db.prepare(`SELECT t.*,l.title,l.city,l.area,o.name landlord,n.name tenant
  FROM tenancies t JOIN listings l ON l.id=t.listing_id JOIN users o ON o.id=t.landlord_id JOIN users n ON n.id=t.tenant_id
  WHERE t.landlord_id=? OR t.tenant_id=? ORDER BY t.id DESC`).all(req.user.id,req.user.id))));
const tenancyForUser=(id,uid)=>db.prepare('SELECT * FROM tenancies WHERE id=? AND (landlord_id=? OR tenant_id=?)').get(id,uid,uid);
app.get('/api/tenancies/:id/rent', auth(), wrap((req,res)=>{
  if(!tenancyForUser(req.params.id,req.user.id))return res.status(404).json({error:'Tenancy not found'});
  db.prepare("UPDATE rent_records SET status='late' WHERE tenancy_id=? AND status='due' AND due_date<date('now')").run(req.params.id);
  res.json(db.prepare('SELECT * FROM rent_records WHERE tenancy_id=? ORDER BY due_date').all(req.params.id));
}));
app.post('/api/tenancies/:id/rent', auth('landlord'), wrap((req,res)=>{
  const tenancy=tenancyForUser(req.params.id,req.user.id);if(!tenancy||tenancy.landlord_id!==req.user.id)return res.status(404).json({error:'Tenancy not found'});
  const due=String(req.body.due_date||'').slice(0,10),amount=Number(req.body.amount);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!(amount>0))return res.status(400).json({error:'Enter a due date and rent amount'});
  const r=db.prepare('INSERT OR IGNORE INTO rent_records(tenancy_id,due_date,amount,note) VALUES(?,?,?,?)').run(tenancy.id,due,amount,String(req.body.note||'').slice(0,300));
  res.json({ok:true,created:!!r.changes});
}));
app.patch('/api/rent/:id/paid', auth('landlord'), wrap((req,res)=>{
  const record=db.prepare('SELECT r.id,t.landlord_id FROM rent_records r JOIN tenancies t ON t.id=r.tenancy_id WHERE r.id=?').get(req.params.id);
  if(!record||record.landlord_id!==req.user.id)return res.status(404).json({error:'Rent record not found'});
  const receipt='CRIB-'+Date.now().toString(36).toUpperCase();
  db.prepare("UPDATE rent_records SET status='paid',paid_at=CURRENT_TIMESTAMP,receipt_ref=? WHERE id=?").run(receipt,record.id);
  res.json({ok:true,receipt_ref:receipt});
}));
app.patch('/api/tenancies/:id/end', auth(), wrap((req,res)=>{
  const tenancy=tenancyForUser(req.params.id,req.user.id);if(!tenancy)return res.status(404).json({error:'Tenancy not found'});
  db.prepare("UPDATE tenancies SET status='ended' WHERE id=?").run(tenancy.id);res.json({ok:true});
}));

// Saved searches generate in-app alerts whenever new matching homes are published.
app.get('/api/saved-searches', auth('tenant'), wrap((req,res)=>res.json(db.prepare('SELECT * FROM saved_searches WHERE user_id=? ORDER BY id DESC').all(req.user.id).map(s=>({...s,filters:JSON.parse(s.filters_json)})))));
app.post('/api/saved-searches', auth('tenant'), wrap((req,res)=>{
  const filters=req.body.filters||{},name=String(req.body.name||'My search').trim().slice(0,80);
  const result=db.prepare('INSERT INTO saved_searches(user_id,name,filters_json,last_alerted_listing_id) VALUES(?,?,?,(SELECT COALESCE(MAX(id),0) FROM listings))').run(req.user.id,name,JSON.stringify(filters));
  res.json({id:result.lastInsertRowid});
}));
app.delete('/api/saved-searches/:id', auth('tenant'), wrap((req,res)=>res.json({ok:!!db.prepare('DELETE FROM saved_searches WHERE id=? AND user_id=?').run(req.params.id,req.user.id).changes})));
app.get('/api/saved-searches/alerts', auth('tenant'), wrap((req,res)=>{
  const searches=db.prepare('SELECT * FROM saved_searches WHERE user_id=?').all(req.user.id),alerts=[];
  for(const s of searches){const f=JSON.parse(s.filters_json);const rows=db.prepare("SELECT l.*,u.name landlord,u.verified FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.status='available' AND l.id>? ORDER BY l.id ASC LIMIT 100").all(s.last_alerted_listing_id||0);
    const matches=rows.map(parse).filter(l=>matchesFilters(f,l));
    if(rows.length){if(matches.length)alerts.push({search:s.name,listings:matches});db.prepare('UPDATE saved_searches SET last_alerted_listing_id=?,last_alerted_at=CURRENT_TIMESTAMP WHERE id=?').run(rows[rows.length-1].id,s.id)}
  }
  res.json(alerts);
}));

// Roommate matching: tenants can post a budget/area request and contact one another.
app.get('/api/roommates', wrap((req,res)=>res.json(db.prepare(`SELECT p.id,p.tenant_id,p.city,p.budget,p.bedrooms,p.intro,p.created_at,p.listing_id,u.name tenant_name,l.title listing_title
  FROM roommate_posts p JOIN users u ON u.id=p.tenant_id LEFT JOIN listings l ON l.id=p.listing_id WHERE p.status='open' ORDER BY p.id DESC`).all())));
app.post('/api/roommates', auth('tenant'), wrap((req,res)=>{
  const b=req.body;if(!String(b.city||'').trim()||!String(b.intro||'').trim())return res.status(400).json({error:'Add a city and a short introduction'});
  const r=db.prepare('INSERT INTO roommate_posts(tenant_id,listing_id,city,budget,bedrooms,intro) VALUES(?,?,?,?,?,?)').run(req.user.id,b.listing_id||null,String(b.city).slice(0,120),Math.max(0,+b.budget||0),Math.max(1,+b.bedrooms||1),String(b.intro).slice(0,1000));res.json({id:r.lastInsertRowid});
}));
app.get('/api/roommates/:id/messages', auth(), wrap((req,res)=>{
  const post=db.prepare('SELECT * FROM roommate_posts WHERE id=?').get(req.params.id);if(!post)return res.status(404).json({error:'Roommate post not found'});
  const hasSent=db.prepare('SELECT 1 FROM roommate_messages WHERE post_id=? AND (sender_id=? OR recipient_id=?)').get(post.id,req.user.id,req.user.id);
  if(post.tenant_id!==req.user.id&&!hasSent)return res.json({post,messages:[]});
  const messages=post.tenant_id===req.user.id
    ?db.prepare('SELECT m.*,u.name sender FROM roommate_messages m JOIN users u ON u.id=m.sender_id WHERE post_id=? ORDER BY m.id').all(post.id)
    :db.prepare('SELECT m.*,u.name sender FROM roommate_messages m JOIN users u ON u.id=m.sender_id WHERE post_id=? AND (sender_id=? OR recipient_id=?) ORDER BY m.id').all(post.id,req.user.id,req.user.id);
  res.json({post,messages});
}));
app.post('/api/roommates/:id/messages', auth('tenant'), wrap((req,res)=>{
  const post=db.prepare("SELECT * FROM roommate_posts WHERE id=? AND status='open'").get(req.params.id),body=String(req.body.body||'').trim();
  if(!post||!body)return res.status(400).json({error:'Roommate post is unavailable or message is empty'});
  let recipient=post.tenant_id;
  if(post.tenant_id===req.user.id){recipient=Number(req.body.recipient_id);if(!db.prepare('SELECT 1 FROM roommate_messages WHERE post_id=? AND sender_id=?').get(post.id,recipient))return res.status(403).json({error:'You can reply only to tenants who contacted you'})}
  else if(post.tenant_id===req.user.id)return res.status(400).json({error:'You cannot message yourself'});
  db.prepare('INSERT INTO roommate_messages(post_id,sender_id,recipient_id,body) VALUES(?,?,?,?)').run(post.id,req.user.id,recipient,body.slice(0,2000));res.json({ok:true});
}));
app.patch('/api/roommates/:id/close', auth('tenant'), wrap((req,res)=>res.json({ok:!!db.prepare("UPDATE roommate_posts SET status='closed' WHERE id=? AND tenant_id=?").run(req.params.id,req.user.id).changes})));

app.use('/api', (q, res) => res.status(404).json({ error: 'Not found' }));
app.listen(PORT, () => console.log(`CRIB running on http://localhost:${PORT}`));
