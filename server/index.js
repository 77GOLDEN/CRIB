require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const express = require('express'), path = require('path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken'), multer = require('multer');
const cloudinary = require('cloudinary').v2;
const helmet = require('helmet'), compression = require('compression');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser'), morgan = require('morgan');
const Sentry = require('@sentry/node');
const { z } = require('zod');
const { Resend } = require('resend');
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.NODE_ENV || 'development', sendDefaultPii: false });
const { matchesFilters, sortOrder, uploadSignatureMatches } = require('./helpers');
const { saveImage, saveVideo } = require('./storage');

const SECRET = process.env.JWT_SECRET;
if (process.env.NODE_ENV === 'production' && (!SECRET || SECRET.length < 32)) {
  console.error('Production requires JWT_SECRET to be at least 32 characters long.');
  process.exit(1);
}
if (!SECRET) throw new Error('Set JWT_SECRET before starting CRIB.');
const PORT = process.env.PORT || 3000;
const { q: query, withTransaction, close: closeDb } = require('./db');
const transaction = fn => () => withTransaction(fn);
const imageMimes = /^image\/(jpeg|png|webp)$/;
const videoMimes = /^video\/(mp4|webm)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 7 },
  fileFilter: (req, file, cb) => imageMimes.test(file.mimetype) || videoMimes.test(file.mimetype)
    ? cb(null, true) : cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname)),
});
const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => imageMimes.test(file.mimetype) || file.mimetype === 'application/pdf'
    ? cb(null, true) : cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname)),
});
const uploadToCloudinary = (file, options) => new Promise((resolve, reject) => {
  if (!process.env.CLOUDINARY_URL) return reject(new Error('Image uploads are not configured. Set CLOUDINARY_URL.'));
  const stream = cloudinary.uploader.upload_stream(options, (error, result) => error ? reject(Object.assign(error, { uploadFailure: true })) : resolve(result));
  stream.end(file.buffer);
});

const app = express();
app.param('id', (req, res, next, value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0
  ? next() : res.status(400).json({ error: 'Invalid ID.' }));
app.set('trust proxy', 1);
app.use(compression());
app.use(helmet({ contentSecurityPolicy: process.env.NODE_ENV === 'production' ? { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'], mediaSrc: ["'self'", 'https://res.cloudinary.com'],
} } : false }));
app.use(cookieParser());
app.use(morgan(':method :status :response-time ms'));
app.use(express.json({ limit: '50kb' }));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), {
  setHeaders: res => res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'),
}));
const sessionCookie = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api', maxAge: 7 * 24 * 60 * 60 * 1000 };
const setSession = (res, user) => { const token = sign(user); return res.cookie('crib_session', token, sessionCookie).json({ user, token }); };
const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(320),
  phone: z.string().trim().max(32).refine(value => !value || /^\+?[0-9().\s-]{7,32}$/.test(value), 'Enter a valid phone number.').optional().default(''),
  password: z.string().min(8).max(128),
  role: z.enum(['tenant', 'landlord']),
});
const loginSchema = z.object({ email: z.string().trim().toLowerCase().email().max(320), password: z.string().min(1).max(128) });
const listingSchema = z.object({
  title: z.string().trim().min(4).max(160), description: z.string().trim().max(5000).optional().default(''),
  type: z.enum(['Apartment', 'House', 'Room', 'Studio']).default('Apartment'),
  city: z.string().trim().max(120).optional().default(''), area: z.string().trim().max(120).optional().default(''),
  price: z.coerce.number().int().positive(), bedrooms: z.coerce.number().int().min(0).max(30).default(1), bathrooms: z.coerce.number().int().min(0).max(30).default(1),
  latitude: z.preprocess(v => v === '' || v == null ? undefined : v, z.coerce.number().min(-90).max(90).optional()),
  longitude: z.preprocess(v => v === '' || v == null ? undefined : v, z.coerce.number().min(-180).max(180).optional()),
  power: z.string().trim().max(160).optional().default(''), water: z.string().trim().max(160).optional().default(''),
  internet: z.string().trim().max(160).optional().default(''), security: z.string().trim().max(160).optional().default(''),
  flooding: z.string().trim().max(160).optional().default(''), noise: z.string().trim().max(160).optional().default(''),
});
const listingSearchSchema = z.object({
  q: z.string().trim().max(200).optional(), city: z.string().trim().max(120).optional(),
  type: z.enum(['Apartment', 'House', 'Room', 'Studio']).optional(),
  min: z.coerce.number().int().min(0).optional(), max: z.coerce.number().int().min(0).optional(),
  beds: z.coerce.number().int().min(0).max(30).optional(),
  power: z.string().trim().max(160).optional(), water: z.string().trim().max(160).optional(),
  internet: z.string().trim().max(160).optional(), security: z.string().trim().max(160).optional(),
  flooding: z.string().trim().max(160).optional(), noise: z.string().trim().max(160).optional(),
  sort: z.enum(['newest', 'price_asc', 'price_desc']).optional().default('newest'),
  limit: z.coerce.number().int().min(1).max(60).optional().default(24),
  offset: z.coerce.number().int().min(0).max(1000000).optional().default(0),
}).strict();
const listingReportSchema = z.object({ reason: z.string().trim().min(3).max(100), details: z.string().trim().max(1200).optional().default('') });
const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email().max(320) });
const resetSchema = z.object({ token: z.string().min(32).max(256), password: z.string().min(8).max(128) });
const sendEmail = async ({ to, subject, html }) => {
  if (!resend || !process.env.EMAIL_FROM) return;
  await resend.emails.send({ from: process.env.EMAIL_FROM, to, subject, html });
};
const sendConversationEmail = async (inquiryId, recipientId, subject, message) => {
  if (!resend || !process.env.EMAIL_FROM) return;
  const permitted = await query(`INSERT INTO email_throttles(conversation_key,last_sent_at) VALUES($1,now())
    ON CONFLICT(conversation_key) DO UPDATE SET last_sent_at=now()
    WHERE email_throttles.last_sent_at < now() - interval '10 minutes' RETURNING conversation_key`, [`inquiry:${inquiryId}`]);
  if (!permitted.length) return;
  const recipient = ((await query('SELECT email FROM users WHERE id=$1', [recipientId]))[0]);
  if (!recipient?.email) return;
  await sendEmail({ to: recipient.email, subject, html: `<p>${escapeHtml(message)}</p><p>Open your CRIB inbox to reply.</p>` });
};
const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'XMLHttpRequest') return res.status(403).json({ error: 'Request verification failed. Refresh and try again.' });
  const origin = req.get('origin');
  if (origin) {
    try { if (new URL(origin).host.toLowerCase() !== req.get('host').toLowerCase()) return res.status(403).json({ error: 'Cross-origin request rejected' }); }
    catch { return res.status(403).json({ error: 'Invalid request origin' }); }
  }
  next();
});
const apiRateLimit = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests. Please try again shortly.' } });
const authRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' } });
app.get('/health', (req, res) => res.type('text').send('ok'));
app.use('/api', apiRateLimit);
app.use('/api/auth', authRateLimit);
app.use(express.static(path.join(__dirname, '..', 'public')));

const validateUploadedFiles = (req, res, next) => {
  const files = req.files ? Object.values(req.files).flat() : req.file ? [req.file] : [];
  const imageFiles = files.filter(file => file.fieldname === 'images');
  const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  if (imageFiles.some(file => !imageExtensions.has(path.extname(file.originalname || '').toLowerCase())))
    return res.status(400).json({ error: 'Photos must use a .jpg, .jpeg, .png, or .webp filename.' });
  if (imageFiles.some(file => file.size > 5 * 1024 * 1024))
    return res.status(400).json({ error: 'Each photo must be 5 MB or smaller.' });
  let invalid = false;
  for (const file of files) {
    const header = file.buffer.subarray(0, 16);
    if (!uploadSignatureMatches(header, file.mimetype, file.fieldname)) invalid = true;
  }
  if (!invalid) return next();
  return res.status(400).json({ error: 'An uploaded photo or video does not match its declared file type.' });
};

const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(e => {
  console.error('Request failed:', e.name || 'Error', e.message || 'Unknown error');
  if (process.env.SENTRY_DSN) Sentry.captureException(e);
  if (!res.headersSent) res.status(e.statusCode || (e.uploadFailure ? 502 : 500)).json({ error: e.statusCode === 400 ? e.message : e.storageFailure ? e.message : e.uploadFailure ? 'The upload service could not store that file. Please try again.' : 'Server error' });
});
const cookieSessionToken = req => {
  if (req.cookies?.crib_session) return req.cookies.crib_session;
  const cookie = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith('crib_session='));
  try { return cookie ? decodeURIComponent(cookie.slice('crib_session='.length)) : ''; } catch { return ''; }
};
const bearer = req => {
  const authorization = req.headers.authorization || '';
  if (req.get('x-crib-tab-session') === '1') {
    const tabToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (tabToken) { try { jwt.verify(tabToken, SECRET); return tabToken; } catch {} }
    const cookieToken = cookieSessionToken(req), tabUserId = req.get('x-crib-tab-user');
    if (!cookieToken || !tabUserId) return '';
    try { return String(jwt.verify(cookieToken, SECRET).id) === String(tabUserId) ? cookieToken : ''; } catch { return ''; }
  }
  if (authorization.startsWith('Bearer ')) return authorization.slice(7);
  return cookieSessionToken(req);
};
const auth = role => (req, res, next) => {
  const token = bearer(req);
  try { req.user = jwt.verify(token, SECRET); } catch { return res.status(401).json({ error: 'Please log in' }); }
  if (req.get('x-crib-tab-session') !== '1' && (req.headers.authorization || '').startsWith('Bearer ')) {
    res.cookie('crib_session', token, sessionCookie);
    res.set('X-CRIB-Session-Migrated', '1');
  }
  if (role && req.user.role !== role) return res.status(403).json({ error: 'Not allowed for your account type' });
  next();
};
const optAuth = (req, res, next) => { try { req.user = jwt.verify(bearer(req), SECRET); } catch {} next(); };
const adminAuth = auth('admin');
const sign = u => jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: '7d' });
const jsonValue = (value, fallback) => value == null ? fallback : typeof value === 'string' ? JSON.parse(value) : value;
const parse = l => ({ ...l, images: jsonValue(l.images, []), videos: jsonValue(l.videos_json, []), details: jsonValue(l.details_json, {}) });
const notifyListingMatches = async listing => {
  if (!process.env.ALERT_WEBHOOK_URL || typeof fetch !== 'function') return;
  const subscribers = (await query(`SELECT s.name,s.filters_json,u.email,u.phone FROM saved_searches s JOIN users u ON u.id=s.user_id`, []));
  for (const subscriber of subscribers) {
    const filters=jsonValue(subscriber.filters_json,{}),channels=filters.alert_channels||[];
    if(!matchesFilters(filters,listing)||!channels.length)continue;
    fetch(process.env.ALERT_WEBHOOK_URL,{method:'POST',headers:{'content-type':'application/json',...(process.env.ALERT_WEBHOOK_SECRET?{'x-crib-hook-secret':process.env.ALERT_WEBHOOK_SECRET}:{})},
      body:JSON.stringify({event:'new_listing_match',channels,recipient:{email:subscriber.email,phone:subscriber.phone},search:subscriber.name,listing})}).catch(()=>{});
  }
};

app.get('/api/config', (q, res) => res.json({ currency: process.env.CURRENCY || 'NGN', agentFeeRate: Number(process.env.AGENT_FEE_RATE ?? 0.1), listingFee: Number(process.env.LISTING_FEE || 0), alertWebhook: !!process.env.ALERT_WEBHOOK_URL }));
app.get('/manifest.webmanifest', (q, res) => res.sendFile(path.join(__dirname, '..', 'public', 'manifest.webmanifest')));
app.get('/api/me', auth(), wrap(async (req, res) => {
  const profile = ((await query('SELECT id, name, email, phone, role, verified, tenant_verified, employment, references_text, created_at FROM users WHERE id=$1', [req.user.id]))[0]);
  if (!profile) return res.status(404).json({ error: 'Account not found' });
  res.json(profile);
}));
app.get('/api/users/:id/profile', optAuth, wrap(async (req, res) => {
  const profile = ((await query('SELECT id, name, role, verified, tenant_verified, created_at FROM users WHERE id=$1', [req.params.id]))[0]);
  if (!profile) return res.status(404).json({ error: 'Profile not found' });
  if (profile.role === 'tenant') {
    const allowed = req.user?.role === 'landlord' && !!((await query(`SELECT 1 FROM listings l JOIN inquiries i ON i.listing_id=l.id
      WHERE l.landlord_id=$1 AND i.tenant_id=$2 UNION SELECT 1 FROM tenancies WHERE landlord_id=$3 AND tenant_id=$4 LIMIT 1`, [req.user.id,profile.id,req.user.id,profile.id]))[0]);
    if(allowed){const privateDetails=((await query('SELECT employment,references_text FROM users WHERE id=$1', [profile.id]))[0]);Object.assign(profile,privateDetails,{screening_access:true})}
  }
  const stats = ((await query('SELECT ROUND(AVG(rating), 1) average, COUNT(*) count FROM tenancy_reviews WHERE reviewee_id=$1', [profile.id]))[0]);
  const reviews = (await query(`SELECT r.id,r.tenancy_id,r.rating,r.comment,r.created_at,r.updated_at,u.role reviewer_role
    FROM tenancy_reviews r JOIN users u ON u.id=r.reviewer_id WHERE r.reviewee_id=$1 ORDER BY r.updated_at DESC`, [profile.id]));
  const latestTenancy = req.user && profile.id !== req.user.id && profile.role !== req.user.role
    ? ((await query(`SELECT * FROM tenancies WHERE ((landlord_id=$1 AND tenant_id=$2) OR (landlord_id=$3 AND tenant_id=$4))
      AND status IN('active','ended') ORDER BY id DESC LIMIT 1`, [profile.role === 'landlord' ? profile.id : req.user.id, profile.role === 'landlord' ? req.user.id : profile.id,
        profile.role === 'tenant' ? profile.id : req.user.id, profile.role === 'tenant' ? req.user.id : profile.id]))[0])
    : null;
  const canReview = !!latestTenancy;
  const ownReview = canReview ? ((await query('SELECT id,tenancy_id,rating,comment FROM tenancy_reviews WHERE tenancy_id=$1 AND reviewer_id=$2', [latestTenancy.id, req.user.id]))[0]) || null : null;
  res.json({ ...profile, rating: stats.average || 0, rating_count: stats.count, reviews,
    can_review: canReview, review_tenancy_id: latestTenancy?.id || null, own_review: ownReview });
}));
app.post('/api/users/:id/reviews', auth(), wrap(async (req, res) => {
  const reviewee = ((await query('SELECT id, role FROM users WHERE id=$1', [req.params.id]))[0]);
  if (!reviewee || reviewee.id === req.user.id || reviewee.role === req.user.role) return res.status(404).json({ error: 'Review profile not found' });
  const rating = Number(req.body.rating), comment = String(req.body.comment || '').trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5 stars' });
  if (comment.length > 1200) return res.status(400).json({ error: 'Review must be 1,200 characters or fewer' });
  const landlordId = req.user.role === 'landlord' ? req.user.id : reviewee.id;
  const tenantId = req.user.role === 'tenant' ? req.user.id : reviewee.id;
  const tenancy = ((await query(`SELECT id FROM tenancies WHERE landlord_id=$1 AND tenant_id=$2 AND status IN('active','ended') ORDER BY id DESC LIMIT 1`, [landlordId, tenantId]))[0]);
  if (!tenancy) return res.status(403).json({ error: 'Reviews are available after a landlord confirms the tenancy' });
  (await query(`INSERT INTO tenancy_reviews(tenancy_id,reviewer_id,reviewee_id,rating,comment) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(tenancy_id,reviewer_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,updated_at=CURRENT_TIMESTAMP` + ' RETURNING id', [tenancy.id, req.user.id, reviewee.id, rating, comment]));
  res.json({ ok: true });
}));
app.post('/api/me/tenant-profile', auth('tenant'), wrap(async (req, res) => {
  const employment = String(req.body.employment || '').trim().slice(0, 300);
  const references = String(req.body.references_text || '').trim().slice(0, 1200);
  (await query('UPDATE users SET employment=$1,references_text=$2 WHERE id=$3', [employment, references, req.user.id]));
  res.json({ ok: true });
}));
app.get('/api/me/verification', auth(), wrap(async (req, res) => res.json((await query(`SELECT id,doc_type,status,submitted_at,reviewed_at,reviewer_note
  FROM verification_submissions WHERE user_id=$1 ORDER BY id DESC`, [req.user.id])))));
app.post('/api/me/verification', auth(), proofUpload.single('document'), validateUploadedFiles, wrap(async (req, res) => {
  if (!['tenant', 'landlord'].includes(req.user.role)) return res.status(403).json({ error: 'Only tenant and landlord accounts can submit verification documents.' });
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF or image file' });
  const allowed = req.user.role === 'landlord' ? ['utility_bill','title_document','identity'] : ['identity','employment','reference'];
  const docType = String(req.body.doc_type || '');
  if (!allowed.includes(docType)) return res.status(400).json({ error: 'Choose a document type for your account' });
  const proof = await uploadToCloudinary(req.file, { folder: 'crib/private', resource_type: req.file.mimetype === 'application/pdf' ? 'raw' : 'image', type: 'authenticated' });
  const result = (await query('INSERT INTO verification_submissions(user_id,doc_type,file_path) VALUES($1,$2,$3)' + ' RETURNING id', [req.user.id, docType, JSON.stringify({ public_id: proof.public_id, format: proof.format, resource_type: proof.resource_type })]));
  res.json({ id: result.lastInsertRowid, status: 'pending' });
}));
app.get('/api/admin/reports', adminAuth, wrap(async (req, res) => {
  const reports = await query(`SELECT r.id,r.message_id,r.reason,r.status,r.created_at,m.body,m.inquiry_id,u.name reporter
    FROM message_reports r JOIN messages m ON m.id=r.message_id JOIN users u ON u.id=r.reporter_id
    WHERE r.status='open' ORDER BY r.id`, []);
  const history = new Map();
  for (const edit of await query(`SELECT e.message_id,e.body,e.edited_at FROM message_edits e JOIN message_reports r ON r.message_id=e.message_id
    WHERE r.status='open' ORDER BY e.id`, [])) {
    const key = Number(edit.message_id);
    history.set(key, [...(history.get(key) || []), { body: edit.body, edited_at: edit.edited_at }]);
  }
  res.json(reports.map(report => ({ ...report, edits: history.get(Number(report.message_id)) || [] })));
}));
app.patch('/api/admin/reports/:id', adminAuth, wrap(async (req, res) => {
  const status = ['reviewed','dismissed'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Choose a report status' });
  res.json({ ok: !!(await query('UPDATE message_reports SET status=$1 WHERE id=$2', [status, req.params.id])).changes });
}));
app.get('/api/admin/landlords', adminAuth, wrap(async (req, res) => {
  const status = String(req.query.status || 'pending');
  if (!['pending', 'verified', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose a valid verification status.' });
  res.json(await query(`SELECT v.id,v.user_id,u.name,u.email,v.doc_type,v.status,v.submitted_at,v.reviewer_note
    FROM verification_submissions v JOIN users u ON u.id=v.user_id
    WHERE u.role='landlord' AND v.status=$1 ORDER BY v.submitted_at`, [status]));
}));
app.get('/api/admin/landlords/:id/document', adminAuth, wrap(async (req, res) => {
  const doc = ((await query(`SELECT v.file_path FROM verification_submissions v JOIN users u ON u.id=v.user_id
    WHERE u.id=$1 AND u.role='landlord' ORDER BY v.id DESC LIMIT 1`, [req.params.id]))[0]);
  if (!doc) return res.status(404).json({ error: 'Document not found.' });
  const stored = jsonValue(doc.file_path, { public_id: doc.file_path, format: 'pdf', resource_type: 'raw' });
  const url = cloudinary.utils.private_download_url(stored.public_id, stored.format, { resource_type: stored.resource_type, type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 300 });
  res.json({ url });
}));
app.patch('/api/admin/users/:id/verify', adminAuth, wrap(async (req, res) => {
  const decision = req.body.decision;
  if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'Choose approve or reject.' });
  const status = decision === 'approve' ? 'verified' : 'rejected';
  const reason = String(req.body.reason || '').trim().slice(0, 500);
  const result = await query(`UPDATE verification_submissions SET status=$1,reviewed_at=now(),reviewer_note=$2
    WHERE id=(SELECT id FROM verification_submissions WHERE user_id=$3 ORDER BY id DESC LIMIT 1)
      AND user_id=$3 RETURNING id`, [status, reason, req.params.id]);
  if (!result.length) return res.status(404).json({ error: 'Landlord verification request not found.' });
  await query('UPDATE users SET verified=$1 WHERE id=$2 AND role=$3', [decision === 'approve', req.params.id, 'landlord']);
  res.json({ ok: true, status });
}));
app.get('/api/admin/listing-reports', adminAuth, wrap(async (req, res) => res.json(await query(`SELECT r.*,l.title,u.name reporter FROM reports r
  JOIN listings l ON l.id=r.listing_id JOIN users u ON u.id=r.reporter_id WHERE r.status='open' ORDER BY r.id DESC`, []))));
app.patch('/api/admin/listing-reports/:id', adminAuth, wrap(async (req, res) => {
  const status = ['reviewed', 'dismissed'].includes(req.body.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Choose reviewed or dismissed.' });
  res.json({ ok: !!(await query('UPDATE reports SET status=$1 WHERE id=$2', [status, req.params.id])).changes });
}));

// ---- Auth
app.post('/api/auth/register', wrap(async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the registration fields.' });
  const { name, email, phone, password, role } = parsed.data;
  if (((await query('SELECT 1 FROM users WHERE email=$1', [email]))[0]))
    return res.status(409).json({ error: 'That email is already registered' });
  const r = (await query('INSERT INTO users(name,email,phone,password,role) VALUES($1,$2,$3,$4,$5)' + ' RETURNING id', [name, email, phone, bcrypt.hashSync(password, 10), role]));
  const user = { id: r.lastInsertRowid, name, role };
  setSession(res, user);
}));
app.post('/api/auth/login', wrap(async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password.' });
  const u = ((await query('SELECT * FROM users WHERE email=$1', [parsed.data.email]))[0]);
  if (!u || !bcrypt.compareSync(parsed.data.password, u.password)) return res.status(401).json({ error: 'Wrong email or password' });
  const user = { id: u.id, name: u.name, role: u.role };
  setSession(res, user);
}));
app.post('/api/auth/logout', (req, res) => req.get('x-crib-tab-session') === '1'
  ? res.json({ ok: true })
  : res.clearCookie('crib_session', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api' }).json({ ok: true }));
app.post('/api/auth/forgot-password', wrap(async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email address.' });
  const account = ((await query('SELECT id,email FROM users WHERE email=$1', [parsed.data.email]))[0]);
  if (account) {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    await query('DELETE FROM password_reset_tokens WHERE user_id=$1 AND used_at IS NULL', [account.id]);
    await query(`INSERT INTO password_reset_tokens(user_id,token_hash,expires_at)
      VALUES($1,$2,now() + interval '1 hour')`, [account.id, tokenHash]);
    const origin = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const link = `${origin}/#/reset-password?token=${encodeURIComponent(token)}`;
    await sendEmail({ to: account.email, subject: 'Reset your CRIB password', html: `<p>Use this single-use link to reset your CRIB password. It expires in one hour.</p><p><a href="${link}">Reset password</a></p>` });
  }
  res.json({ ok: true, message: 'If an account matches that email, a reset link will be sent.' });
}));
app.post('/api/auth/reset-password', wrap(async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Use a valid reset link and a password with at least 8 characters.' });
  const tokenHash = crypto.createHash('sha256').update(parsed.data.token).digest('hex');
  const updated = await withTransaction(async () => {
    const token = ((await query(`SELECT id,user_id FROM password_reset_tokens
      WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE`, [tokenHash]))[0]);
    if (!token) return false;
    await query('UPDATE users SET password=$1 WHERE id=$2', [bcrypt.hashSync(parsed.data.password, 10), token.user_id]);
    await query('UPDATE password_reset_tokens SET used_at=now() WHERE id=$1', [token.id]);
    return true;
  });
  if (!updated) return res.status(400).json({ error: 'That reset link is invalid or expired.' });
  res.json({ ok: true });
}));

// ---- Listings (public search)
app.get('/api/listings', wrap(async (req, res) => {
  const parsed = listingSearchSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check your search filters.' });
  const { q: searchText, city, type, min, max, beds, limit, offset, sort } = parsed.data; const a = [];
  if (min != null && max != null && max < min) return res.status(400).json({ error: 'Maximum rent must be at least the minimum rent.' });
  let sql = `SELECT l.*, u.name landlord, u.verified FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.status='available'`;
  if (searchText) { const p = a.length + 1; sql += ` AND (l.title ILIKE $${p} OR l.area ILIKE $${p + 1} OR l.description ILIKE $${p + 2})`; a.push(...Array(3).fill(`%${searchText}%`)); }
  if (city) { sql += ` AND l.city ILIKE $${a.length + 1}`; a.push(`%${city}%`); }
  if (type) { sql += ` AND l.type=$${a.length + 1}`; a.push(type); }
  if (min && Number(min) > 0) { sql += ` AND l.price>=$${a.length + 1}`; a.push(Number(min)); }
  if (max) { sql += ` AND l.price<=$${a.length + 1}`; a.push(+max); }
  if (beds) { sql += ` AND l.bedrooms>=$${a.length + 1}`; a.push(+beds); }
  for (const key of ['power','water','internet','security','flooding','noise']) if (parsed.data[key]) {
    sql += ` AND l.details_json->>'${key}' ILIKE $${a.length + 1}`; a.push(`%${parsed.data[key]}%`);
  }
  const order = sortOrder(sort);
  const countSql = sql.replace(/^SELECT[\s\S]*?\sFROM\s/i, 'SELECT COUNT(*)::int AS total FROM ');
  const total = ((await query(countSql, a))[0]?.total) || 0;
  const listings = await Promise.all((await query(`${sql} ORDER BY ${order} LIMIT $${a.length + 1} OFFSET $${a.length + 2}`, [...a, limit, offset])).map(async row => {
    const areaAverage = ((await query(`SELECT AVG(price) average FROM listings WHERE status='available' AND lower(city)=lower($1) AND lower(area)=lower($2)`, [row.city, row.area]))[0]).average || 0;
    return { ...parse(row), area_average: Math.round(areaAverage), price_flag: areaAverage > 0 && row.price < areaAverage * 0.55 };
  }));
  res.json({ listings, total });
}));
app.get('/api/listings/:id', optAuth, wrap(async (req, res) => {
  const l = ((await query(`SELECT l.*, u.name landlord, u.verified, u.phone FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.id=$1`, [req.params.id]))[0]);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  if (!req.user) delete l.phone; // contact details only for logged-in users (anti-scraping)
  const areaAverage = ((await query(`SELECT AVG(price) average FROM listings WHERE status='available' AND lower(city)=lower($1) AND lower(area)=lower($2)`, [l.city,l.area]))[0]).average || 0;
  l.area_average = Math.round(areaAverage); l.price_flag = areaAverage > 0 && l.price < areaAverage * 0.55;
  l.saved = req.user ? !!((await query('SELECT 1 FROM favorites WHERE user_id=$1 AND listing_id=$2', [req.user.id, l.id]))[0]) : false;
  res.json(parse(l));
}));

// ---- Listings (landlord)
app.get('/api/my/listings', auth('landlord'), wrap(async (req, res) =>
  res.json((await query('SELECT * FROM listings WHERE landlord_id=$1 ORDER BY id DESC', [req.user.id])).map(parse))));
app.get('/api/my/landlord-metrics', auth('landlord'), wrap(async (req,res) =>{
  const rate=Number(process.env.AGENT_FEE_RATE??0.1);
  const rows=(await query('SELECT monthly_rent FROM tenancies WHERE landlord_id=$1', [req.user.id]));
  res.json({confirmed_tenancies:rows.length,annual_rent:rows.reduce((sum,r)=>sum+r.monthly_rent*12,0),estimated_agent_fees_avoided:Math.round(rows.reduce((sum,r)=>sum+r.monthly_rent*12*rate,0)),agent_fee_rate:rate,listing_fee:Number(process.env.LISTING_FEE||0)});
}));
app.post('/api/listings', auth('landlord'), upload.fields([{ name: 'images', maxCount: 6 }, { name: 'videos', maxCount: 1 }]), validateUploadedFiles, wrap(async (req, res) => {
  const parsed = listingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the property details.' });
  const b = parsed.data;
  const files = req.files || {};
  const imgs = await Promise.all((files.images || []).map(file => saveImage(file.buffer, file.originalname)));
  const videos = await Promise.all((files.videos || []).map(file => saveVideo(file.buffer, file.originalname)));
  const details = Object.fromEntries(['power','water','internet','security','flooding','noise'].map(k => [k, String(b[k] || '').trim().slice(0,160)]));
  const lat = b.latitude === '' ? null : Number(b.latitude), lng = b.longitude === '' ? null : Number(b.longitude);
  const r = (await query(`INSERT INTO listings(landlord_id,title,description,type,city,area,price,bedrooms,bathrooms,images,details_json,videos_json,latitude,longitude)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)` + ' RETURNING id', [req.user.id, b.title, b.description || '', b.type || 'Apartment', b.city || '', b.area || '', +b.price, +b.bedrooms || 1, +b.bathrooms || 1, JSON.stringify(imgs), JSON.stringify(details), JSON.stringify(videos), Number.isFinite(lat)?lat:null, Number.isFinite(lng)?lng:null]));
  await notifyListingMatches({id:r.lastInsertRowid,title:b.title,description:b.description||'',price:+b.price,city:b.city||'',area:b.area||'',type:b.type||'Apartment',bedrooms:+b.bedrooms||1,details});
  res.json({ id: r.lastInsertRowid });
}));
app.patch('/api/listings/:id', auth('landlord'), upload.fields([{ name: 'images', maxCount: 6 }, { name: 'videos', maxCount: 1 }]), validateUploadedFiles, wrap(async (req, res) => {
  const parsed = listingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the property details.' });
  const existing = ((await query('SELECT images,videos_json FROM listings WHERE id=$1 AND landlord_id=$2', [req.params.id, req.user.id]))[0]);
  if (!existing) return res.status(404).json({ error: 'Listing not found' });
  const files = req.files || {}, b = parsed.data;
  const currentImages = jsonValue(existing.images, []), currentVideos = jsonValue(existing.videos_json, []);
  const keep = (value, current) => {
    try { const chosen = JSON.parse(value); return Array.isArray(chosen) ? current.filter(url => chosen.includes(url)) : current; }
    catch { return current; }
  };
  const keptImages = keep(req.body.keep_images, currentImages), keptVideos = keep(req.body.keep_videos, currentVideos);
  const newImages = files.images || [], newVideos = files.videos || [];
  if (keptImages.length + newImages.length > 6 || keptVideos.length + newVideos.length > 1)
    return res.status(400).json({ error: 'A listing can have up to six photos and one video.' });
  const imgs = [...keptImages, ...(await Promise.all(newImages.map(file => saveImage(file.buffer, file.originalname))))];
  const videos = [...keptVideos, ...(await Promise.all(newVideos.map(file => saveVideo(file.buffer, file.originalname))))];
  const details = Object.fromEntries(['power','water','internet','security','flooding','noise'].map(k => [k, String(b[k] || '').trim().slice(0,160)]));
  const lat = b.latitude === '' ? null : Number(b.latitude), lng = b.longitude === '' ? null : Number(b.longitude);
  await query(`UPDATE listings SET title=$1,description=$2,type=$3,city=$4,area=$5,price=$6,bedrooms=$7,bathrooms=$8,images=$9,details_json=$10,videos_json=$11,latitude=$12,longitude=$13
    WHERE id=$14 AND landlord_id=$15`, [b.title, b.description || '', b.type || 'Apartment', b.city || '', b.area || '', +b.price, +b.bedrooms || 1, +b.bathrooms || 1, JSON.stringify(imgs), JSON.stringify(details), JSON.stringify(videos), Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null, req.params.id, req.user.id]);
  res.json({ id: Number(req.params.id) });
}));
app.patch('/api/listings/:id/status', auth('landlord'), wrap(async (req, res) => {
  const parsed = z.object({ status: z.enum(['available', 'rented']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose available or rented.' });
  const s = parsed.data.status;
  const r = (await query('UPDATE listings SET status=$1 WHERE id=$2 AND landlord_id=$3', [s, req.params.id, req.user.id]));
  res.status(r.changes ? 200 : 404).json({ ok: !!r.changes });
}));
app.delete('/api/listings/:id', auth('landlord'), wrap(async (req, res) => {
  const r = (await query('DELETE FROM listings WHERE id=$1 AND landlord_id=$2', [req.params.id, req.user.id]));
  res.status(r.changes ? 200 : 404).json({ ok: !!r.changes });
}));

// ---- Favorites (tenant)
app.get('/api/favorites', auth(), wrap(async (req, res) =>
  res.json((await query(`SELECT l.*, u.name landlord, u.verified FROM favorites f JOIN listings l ON l.id=f.listing_id JOIN users u ON u.id=l.landlord_id WHERE f.user_id=$1`, [req.user.id])).map(parse))));
app.post('/api/favorites/:id', auth(), wrap(async (req, res) => {
  (await query('INSERT INTO favorites VALUES($1,$2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id])); res.json({ ok: true });
}));
app.delete('/api/favorites/:id', auth(), wrap(async (req, res) => {
  (await query('DELETE FROM favorites WHERE user_id=$1 AND listing_id=$2', [req.user.id, req.params.id])); res.json({ ok: true });
}));

// ---- Inquiries & messages (tenant <-> landlord, direct)
app.post('/api/listings/:id/inquiries', auth('tenant'), wrap(async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Write a message of 2,000 characters or fewer.' });
  const body = parsed.data.body;
  if (!((await query('SELECT 1 FROM listings WHERE id=$1', [req.params.id]))[0])) return res.status(404).json({ error: 'Listing not found' });
  (await query('INSERT INTO inquiries(listing_id,tenant_id) VALUES($1,$2) ON CONFLICT(listing_id,tenant_id) DO NOTHING' + ' RETURNING id', [req.params.id, req.user.id]));
  const inq = ((await query('SELECT id FROM inquiries WHERE listing_id=$1 AND tenant_id=$2', [req.params.id, req.user.id]))[0]);
  (await query('INSERT INTO messages(inquiry_id,sender_id,body) VALUES($1,$2,$3)' + ' RETURNING id', [inq.id, req.user.id, body]));
  const landlord = ((await query('SELECT landlord_id,title FROM listings WHERE id=$1', [req.params.id]))[0]);
  await sendConversationEmail(inq.id, landlord.landlord_id, 'New CRIB rental inquiry', `A tenant sent a new inquiry about ${landlord.title}.`);
  res.json({ id: inq.id });
}));
app.get('/api/inquiries', auth(), wrap(async (req, res) => res.json((await query(`
  SELECT i.id, i.listing_id, i.tenant_id, l.landlord_id, l.title, l.price annual_rent, t.name tenant, o.name landlord,
    (SELECT body FROM messages WHERE inquiry_id=i.id ORDER BY id DESC LIMIT 1) last
  FROM inquiries i JOIN listings l ON l.id=i.listing_id JOIN users t ON t.id=i.tenant_id JOIN users o ON o.id=l.landlord_id
  WHERE i.tenant_id=$1 OR l.landlord_id=$2 ORDER BY i.id DESC`, [req.user.id, req.user.id])))));
const threadFor = async (id, uid) => ((await query(`SELECT i.id, l.title FROM inquiries i JOIN listings l ON l.id=i.listing_id
  WHERE i.id=$1 AND (i.tenant_id=$2 OR l.landlord_id=$3)`, [id, uid, uid]))[0]);
app.get('/api/inquiries/:id/messages', auth(), wrap(async (req, res) => {
  const t = await threadFor(req.params.id, req.user.id);
  if (!t) return res.status(404).json({ error: 'Conversation not found' });
  const messages = await query(`SELECT m.*, u.name sender, parent.body reply_body, parent_user.name reply_sender
    FROM messages m JOIN users u ON u.id=m.sender_id
    LEFT JOIN messages parent ON parent.id=m.reply_to_id
    LEFT JOIN users parent_user ON parent_user.id=parent.sender_id
    WHERE m.inquiry_id=$1 ORDER BY m.id`, [t.id]);
  const reported = new Set((await query(`SELECT DISTINCT r.message_id FROM message_reports r JOIN messages m ON m.id=r.message_id
    WHERE m.inquiry_id=$1 AND r.status='open'`, [t.id])).map(row => Number(row.message_id)));
  res.json({ ...t, me: req.user.id, messages: messages.map(message => ({ ...message, reported: reported.has(Number(message.id)) })) });
}));
app.post('/api/inquiries/:id/messages', auth(), wrap(async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1).max(2000), reply_to_id: z.coerce.number().int().positive().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Write a message of 2,000 characters or fewer.' });
  const { body, reply_to_id: replyToId } = parsed.data;
  const thread = await threadFor(req.params.id, req.user.id);
  if (!body || !thread) return res.status(400).json({ error: 'Message not sent' });
  if (replyToId && !((await query('SELECT id FROM messages WHERE id=$1 AND inquiry_id=$2', [replyToId, req.params.id]))[0]))
    return res.status(400).json({ error: 'You can only reply to a message in this conversation.' });
  (await query('INSERT INTO messages(inquiry_id,sender_id,body,reply_to_id) VALUES($1,$2,$3,$4)' + ' RETURNING id', [req.params.id, req.user.id, body, replyToId || null]));
  const peer = ((await query(`SELECT CASE WHEN i.tenant_id=$2 THEN l.landlord_id ELSE i.tenant_id END recipient_id
    FROM inquiries i JOIN listings l ON l.id=i.listing_id WHERE i.id=$1`, [req.params.id, req.user.id]))[0]);
  await sendConversationEmail(req.params.id, peer.recipient_id, 'New message in your CRIB conversation', `You have a new message about ${thread.title}.`);
  res.json({ ok: true });
}));
app.patch('/api/messages/:id', auth(), wrap(async (req,res) =>{
  const parsed = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Write a message of 2,000 characters or fewer.' });
  const message = ((await query('SELECT id,created_at,body FROM messages WHERE id=$1 AND sender_id=$2', [req.params.id, req.user.id]))[0]);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  if (((await query("SELECT 1 FROM message_reports WHERE message_id=$1 AND status='open' LIMIT 1", [message.id]))[0]))
    return res.status(409).json({ error: 'This message is under report review and cannot be edited.' });
  if (new Date(message.created_at).getTime() < Date.now() - 10 * 60 * 1000)
    return res.status(403).json({ error: 'Messages can only be edited within 10 minutes of sending.' });
  if (parsed.data.body === message.body) return res.json({ ok: true, body: message.body, edited_at: null });
  const updated = await withTransaction(async () => {
    await query('INSERT INTO message_edits(message_id,body) VALUES($1,$2)', [message.id, message.body]);
    return (await query('UPDATE messages SET body=$1,edited_at=CURRENT_TIMESTAMP WHERE id=$2 RETURNING body,edited_at', [parsed.data.body, message.id]))[0];
  });
  res.json({ ok: true, body: updated.body, edited_at: updated.edited_at });
}));
app.post('/api/messages/:id/report', auth(), wrap(async (req,res) =>{
  const message = ((await query(`SELECT m.id,m.inquiry_id FROM messages m JOIN inquiries i ON i.id=m.inquiry_id JOIN listings l ON l.id=i.listing_id
    WHERE m.id=$1 AND (i.tenant_id=$2 OR l.landlord_id=$3)`, [req.params.id, req.user.id, req.user.id]))[0]);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  (await query('INSERT INTO message_reports(message_id,reporter_id,reason) VALUES($1,$2,$3) ON CONFLICT(message_id,reporter_id) DO NOTHING' + ' RETURNING id', [message.id, req.user.id, String(req.body.reason || 'Possible scam or suspicious payment request').slice(0,500)]));
  res.json({ ok: true });
}));
app.post('/api/listings/:id/report', auth(), wrap(async (req, res) => {
  const parsed = listingReportSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the report details.' });
  const listing = ((await query('SELECT id FROM listings WHERE id=$1', [req.params.id]))[0]);
  if (!listing) return res.status(404).json({ error: 'Listing not found.' });
  await query(`INSERT INTO reports(listing_id,reporter_id,reason,details) VALUES($1,$2,$3,$4)
    ON CONFLICT(listing_id,reporter_id) DO NOTHING RETURNING id`, [listing.id, req.user.id, parsed.data.reason, parsed.data.details]);
  res.json({ ok: true });
}));

// Viewing availability and bookings
app.get('/api/listings/:id/viewings', optAuth, wrap(async (req,res) => {
  const slots=(await query(`SELECT s.id,s.starts_at,s.ends_at,s.status,b.tenant_id,b.status booking_status
    FROM viewing_slots s LEFT JOIN viewing_bookings b ON b.slot_id=s.id
    WHERE s.listing_id=$1 AND (s.status='open' OR b.tenant_id=$2) ORDER BY s.starts_at`, [req.params.id,req.user?.id||-1]));
  res.json(slots);
}));
app.post('/api/listings/:id/viewings', auth('landlord'), wrap(async (req,res) => {
  const listing=((await query('SELECT id FROM listings WHERE id=$1 AND landlord_id=$2', [req.params.id,req.user.id]))[0]);
  if(!listing)return res.status(404).json({error:'Listing not found'});
  const starts=new Date(req.body.starts_at),ends=new Date(req.body.ends_at);
  if(!Number.isFinite(+starts)||!Number.isFinite(+ends)||starts<=new Date()||ends<=starts)return res.status(400).json({error:'Choose a future viewing time and a later end time'});
  const result=(await query('INSERT INTO viewing_slots(listing_id,landlord_id,starts_at,ends_at) VALUES($1,$2,$3,$4)' + ' RETURNING id', [listing.id,req.user.id,starts.toISOString(),ends.toISOString()]));
  res.json({id:result.lastInsertRowid});
}));
app.post('/api/viewings/:id/book', auth('tenant'), wrap(async (req,res) => {
  const slot=((await query(`SELECT s.*,l.status listing_status FROM viewing_slots s JOIN listings l ON l.id=s.listing_id WHERE s.id=$1`, [req.params.id]))[0]);
  if(!slot||slot.status!=='open'||slot.listing_status!=='available')return res.status(409).json({error:'That viewing slot is no longer available'});
  const landlord=((await query('SELECT landlord_id FROM listings WHERE id=$1', [slot.listing_id]))[0]).landlord_id;
  if(landlord===req.user.id)return res.status(403).json({error:'You cannot book your own viewing'});
  const book=transaction(async () => {
    (await query('INSERT INTO inquiries(listing_id,tenant_id) VALUES($1,$2) ON CONFLICT(listing_id,tenant_id) DO NOTHING' + ' RETURNING id', [slot.listing_id,req.user.id]));
    const inquiry=((await query('SELECT id FROM inquiries WHERE listing_id=$1 AND tenant_id=$2', [slot.listing_id,req.user.id]))[0]);
    const changed=(await query("UPDATE viewing_slots SET status='booked' WHERE id=$1 AND status='open'", [slot.id]));
    if(!changed.changes)throw new Error('That viewing slot is no longer available');
    return (await query('INSERT INTO viewing_bookings(slot_id,tenant_id,inquiry_id) VALUES($1,$2,$3)' + ' RETURNING id', [slot.id,req.user.id,inquiry.id])).lastInsertRowid;
  });
  try{res.json({id:await book()})}catch(e){res.status(409).json({error:e.message})}
}));
app.get('/api/my/viewings', auth(), wrap(async (req,res) =>{
  const rows=req.user.role==='landlord'
    ?(await query(`SELECT s.*,l.title,b.id booking_id,b.status booking_status,t.name tenant FROM viewing_slots s JOIN listings l ON l.id=s.listing_id
      LEFT JOIN viewing_bookings b ON b.slot_id=s.id LEFT JOIN users t ON t.id=b.tenant_id WHERE s.landlord_id=$1 ORDER BY s.starts_at`, [req.user.id]))
    :(await query(`SELECT s.*,l.title,b.id booking_id,b.status booking_status,o.name landlord FROM viewing_bookings b JOIN viewing_slots s ON s.id=b.slot_id
      JOIN listings l ON l.id=s.listing_id JOIN users o ON o.id=s.landlord_id WHERE b.tenant_id=$1 ORDER BY s.starts_at`, [req.user.id]));
  res.json(rows);
}));
app.delete('/api/viewings/:id', auth(), wrap(async (req,res) =>{
  const slot=((await query('SELECT * FROM viewing_slots WHERE id=$1', [req.params.id]))[0]);
  if(!slot)return res.status(404).json({error:'Viewing slot not found'});
  if(slot.landlord_id!==req.user.id && req.user.role!=='landlord')return res.status(403).json({error:'Not allowed'});
  if(slot.landlord_id!==req.user.id && !((await query('SELECT 1 FROM viewing_bookings WHERE slot_id=$1 AND tenant_id=$2', [slot.id,req.user.id]))[0]))return res.status(403).json({error:'Not allowed'});
  (await query("UPDATE viewing_slots SET status='cancelled' WHERE id=$1", [slot.id]));
  (await query("UPDATE viewing_bookings SET status='cancelled' WHERE slot_id=$1", [slot.id]));
  res.json({ok:true});
}));

// Confirmed tenancies unlock two-way reviews, agreements, and rent tracking.
app.post('/api/inquiries/:id/tenancy', auth('landlord'), wrap(async (req,res) =>{
  const inquiry=((await query(`SELECT i.id,i.tenant_id,l.id listing_id,l.landlord_id,l.price,l.status listing_status FROM inquiries i JOIN listings l ON l.id=i.listing_id WHERE i.id=$1 AND l.landlord_id=$2`, [req.params.id,req.user.id]))[0]);
  if(!inquiry)return res.status(404).json({error:'Conversation not found'});
  const existing=((await query('SELECT id,status FROM tenancies WHERE listing_id=$1 AND tenant_id=$2', [inquiry.listing_id,inquiry.tenant_id]))[0]);
  if(inquiry.listing_status==='rented'&&!existing)return res.status(409).json({error:'This listing has already been marked rented'});
  const startDate=String(req.body.start_date||'').slice(0,10),duration=Math.max(1,Math.min(60,Number(req.body.duration_months)||12));
  const parsedStartDate=new Date(startDate+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate)||Number.isNaN(parsedStartDate.getTime())||parsedStartDate.toISOString().slice(0,10)!==startDate)return res.status(400).json({error:'Choose a valid tenancy start date'});
  const rent=Math.max(0,Number(req.body.monthly_rent)||0),rules=String(req.body.rules||'').slice(0,3000);
  const create=transaction(async () => {
    const result=(await query(`INSERT INTO tenancies(listing_id,landlord_id,tenant_id,start_date,monthly_rent,duration_months,rules)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(listing_id,tenant_id) DO UPDATE SET start_date=excluded.start_date,monthly_rent=excluded.monthly_rent,duration_months=excluded.duration_months,rules=excluded.rules,status='active'` + ' RETURNING id', [inquiry.listing_id,req.user.id,inquiry.tenant_id,startDate,rent,duration,rules]));
    const tenancy=((await query('SELECT id FROM tenancies WHERE listing_id=$1 AND tenant_id=$2', [inquiry.listing_id,inquiry.tenant_id]))[0]);
    (await query("UPDATE listings SET status='rented' WHERE id=$1", [inquiry.listing_id]));
    (await query("UPDATE viewing_slots SET status='cancelled' WHERE listing_id=$1 AND status='open'", [inquiry.listing_id]));
    const base=new Date(startDate+'T00:00:00Z');
    for(let i=0;i<duration;i++){const due=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+i,base.getUTCDate())).toISOString().slice(0,10);
      (await query('INSERT INTO rent_records(tenancy_id,due_date,amount) VALUES($1,$2,$3) ON CONFLICT(tenancy_id,due_date) DO NOTHING' + ' RETURNING id', [tenancy.id,due,rent]))}
    return tenancy.id;
  });
  res.json({id:await create()});
}));
app.get('/api/my/tenancies', auth(), wrap(async (req,res) =>res.json((await query(`SELECT t.*,l.title,l.city,l.area,o.name landlord,n.name tenant
  FROM tenancies t JOIN listings l ON l.id=t.listing_id JOIN users o ON o.id=t.landlord_id JOIN users n ON n.id=t.tenant_id
  WHERE t.landlord_id=$1 OR t.tenant_id=$2 ORDER BY t.id DESC`, [req.user.id,req.user.id])))));
const tenancyForUser=async (id,uid)=>((await query('SELECT * FROM tenancies WHERE id=$1 AND (landlord_id=$2 OR tenant_id=$3)', [id,uid,uid]))[0]);
app.get('/api/tenancies/:id/rent', auth(), wrap(async (req,res) =>{
  if(!await tenancyForUser(req.params.id,req.user.id))return res.status(404).json({error:'Tenancy not found'});
  (await query("UPDATE rent_records SET status='late' WHERE tenancy_id=$1 AND status='due' AND due_date<CURRENT_DATE", [req.params.id]));
  res.json((await query('SELECT * FROM rent_records WHERE tenancy_id=$1 ORDER BY due_date', [req.params.id])));
}));
app.post('/api/tenancies/:id/rent', auth('landlord'), wrap(async (req,res) =>{
  const tenancy=await tenancyForUser(req.params.id,req.user.id);if(!tenancy||tenancy.landlord_id!==req.user.id)return res.status(404).json({error:'Tenancy not found'});
  const due=String(req.body.due_date||'').slice(0,10),amount=Number(req.body.amount);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isSafeInteger(amount)||!(amount>0))return res.status(400).json({error:'Enter a valid due date and positive whole-number rent amount'});
  const r=(await query('INSERT INTO rent_records(tenancy_id,due_date,amount,note) VALUES($1,$2,$3,$4) ON CONFLICT(tenancy_id,due_date) DO NOTHING' + ' RETURNING id', [tenancy.id,due,amount,String(req.body.note||'').slice(0,300)]));
  res.json({ok:true,created:!!r.changes});
}));
app.patch('/api/rent/:id/paid', auth('landlord'), wrap(async (req,res) =>{
  const record=((await query('SELECT r.id,t.landlord_id FROM rent_records r JOIN tenancies t ON t.id=r.tenancy_id WHERE r.id=$1', [req.params.id]))[0]);
  if(!record||record.landlord_id!==req.user.id)return res.status(404).json({error:'Rent record not found'});
  const receipt='CRIB-'+Date.now().toString(36).toUpperCase();
  (await query("UPDATE rent_records SET status='paid',paid_at=CURRENT_TIMESTAMP,receipt_ref=$1 WHERE id=$2", [receipt,record.id]));
  res.json({ok:true,receipt_ref:receipt});
}));
app.patch('/api/tenancies/:id/end', auth(), wrap(async (req,res) =>{
  const tenancy=await tenancyForUser(req.params.id,req.user.id);if(!tenancy)return res.status(404).json({error:'Tenancy not found'});
  (await query("UPDATE tenancies SET status='ended' WHERE id=$1", [tenancy.id]));res.json({ok:true});
}));

// Saved searches generate in-app alerts whenever new matching homes are published.
app.get('/api/saved-searches', auth('tenant'), wrap(async (req,res) =>res.json((await query('SELECT * FROM saved_searches WHERE user_id=$1 ORDER BY id DESC', [req.user.id])).map(s=>({...s,filters:jsonValue(s.filters_json,{})})))));
app.post('/api/saved-searches', auth('tenant'), wrap(async (req,res) =>{
  const filters=req.body.filters||{},name=String(req.body.name||'My search').trim().slice(0,80);
  const result=(await query('INSERT INTO saved_searches(user_id,name,filters_json,last_alerted_listing_id) VALUES($1,$2,$3,(SELECT COALESCE(MAX(id),0) FROM listings))' + ' RETURNING id', [req.user.id,name,JSON.stringify(filters)]));
  res.json({id:result.lastInsertRowid});
}));
app.delete('/api/saved-searches/:id', auth('tenant'), wrap(async (req,res) =>res.json({ok:!!(await query('DELETE FROM saved_searches WHERE id=$1 AND user_id=$2', [req.params.id,req.user.id])).changes})));
app.get('/api/saved-searches/alerts', auth('tenant'), wrap(async (req,res) =>{
  const searches=(await query('SELECT * FROM saved_searches WHERE user_id=$1', [req.user.id])),alerts=[];
  for(const s of searches){const f=jsonValue(s.filters_json,{});const rows=(await query("SELECT l.*,u.name landlord,u.verified FROM listings l JOIN users u ON u.id=l.landlord_id WHERE l.status='available' AND l.id>$1 ORDER BY l.id ASC LIMIT 100", [s.last_alerted_listing_id||0]));
    const matches=rows.map(parse).filter(l=>matchesFilters(f,l));
    if(rows.length){if(matches.length)alerts.push({search:s.name,listings:matches});(await query('UPDATE saved_searches SET last_alerted_listing_id=$1,last_alerted_at=CURRENT_TIMESTAMP WHERE id=$2', [rows[rows.length-1].id,s.id]))}
  }
  res.json(alerts);
}));

// Roommate matching: tenants can post a budget/area request and contact one another.
app.get('/api/roommates', wrap(async (req,res) =>res.json((await query(`SELECT p.id,p.tenant_id,p.city,p.budget,p.bedrooms,p.intro,p.created_at,p.listing_id,u.name tenant_name,l.title listing_title
  FROM roommate_posts p JOIN users u ON u.id=p.tenant_id LEFT JOIN listings l ON l.id=p.listing_id WHERE p.status='open' ORDER BY p.id DESC`, [])))));
app.post('/api/roommates', auth('tenant'), wrap(async (req,res) =>{
  const b=req.body;if(!String(b.city||'').trim()||!String(b.intro||'').trim())return res.status(400).json({error:'Add a city and a short introduction'});
  const r=(await query('INSERT INTO roommate_posts(tenant_id,listing_id,city,budget,bedrooms,intro) VALUES($1,$2,$3,$4,$5,$6)' + ' RETURNING id', [req.user.id,b.listing_id||null,String(b.city).slice(0,120),Math.max(0,+b.budget||0),Math.max(1,+b.bedrooms||1),String(b.intro).slice(0,1000)]));res.json({id:r.lastInsertRowid});
}));
app.get('/api/roommates/:id/messages', auth(), wrap(async (req,res) =>{
  const post=((await query('SELECT * FROM roommate_posts WHERE id=$1', [req.params.id]))[0]);if(!post)return res.status(404).json({error:'Roommate post not found'});
  const hasSent=((await query('SELECT 1 FROM roommate_messages WHERE post_id=$1 AND (sender_id=$2 OR recipient_id=$3)', [post.id,req.user.id,req.user.id]))[0]);
  if(post.tenant_id!==req.user.id&&!hasSent)return res.json({post,messages:[]});
  const messages=post.tenant_id===req.user.id
    ?(await query('SELECT m.*,u.name sender FROM roommate_messages m JOIN users u ON u.id=m.sender_id WHERE post_id=$1 ORDER BY m.id', [post.id]))
    :(await query('SELECT m.*,u.name sender FROM roommate_messages m JOIN users u ON u.id=m.sender_id WHERE post_id=$1 AND (sender_id=$2 OR recipient_id=$3) ORDER BY m.id', [post.id,req.user.id,req.user.id]));
  res.json({post,messages});
}));
app.post('/api/roommates/:id/messages', auth('tenant'), wrap(async (req,res) =>{
  const post=((await query("SELECT * FROM roommate_posts WHERE id=$1 AND status='open'", [req.params.id]))[0]),body=String(req.body.body||'').trim();
  if(!post||!body)return res.status(400).json({error:'Roommate post is unavailable or message is empty'});
  let recipient=post.tenant_id;
  if(post.tenant_id===req.user.id){recipient=Number(req.body.recipient_id);if(!((await query('SELECT 1 FROM roommate_messages WHERE post_id=$1 AND sender_id=$2', [post.id,recipient]))[0]))return res.status(403).json({error:'You can reply only to tenants who contacted you'})}
  (await query('INSERT INTO roommate_messages(post_id,sender_id,recipient_id,body) VALUES($1,$2,$3,$4)' + ' RETURNING id', [post.id,req.user.id,recipient,body.slice(0,2000)]));res.json({ok:true});
}));
app.patch('/api/roommates/:id/close', auth('tenant'), wrap(async (req,res) =>res.json({ok:!!(await query("UPDATE roommate_posts SET status='closed' WHERE id=$1 AND tenant_id=$2", [req.params.id,req.user.id])).changes})));

app.use('/api', (q, res) => res.status(404).json({ error: 'Not found' }));
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE' ? 'Each photo must be 5 MB or smaller and each video 50 MB or smaller.' : error.code === 'LIMIT_UNEXPECTED_FILE' ? 'Use JPEG, PNG, or WebP photos and MP4 or WebM walkthroughs. Upload up to six photos and one video.' : 'Upload up to six photos and one video.';
    return res.status(400).json({ error: message });
  }
  console.error('Unhandled request error:', error.name || 'Error', error.message || 'Unknown error');
  if (process.env.SENTRY_DSN) Sentry.captureException(error);
  if (res.headersSent) return next(error);
  res.status(error.statusCode || (error.uploadFailure ? 502 : 500)).json({ error: error.statusCode === 400 ? error.message : error.storageFailure ? error.message : error.uploadFailure ? 'The upload service could not store that file. Please try again.' : 'Server error' });
});

let server;
if (require.main === module) {
  server = app.listen(PORT, () => console.log(`CRIB running on http://localhost:${PORT}`));
  const shutdown = signal => {
    console.log(`Received ${signal}; closing CRIB.`);
    server.close(() => closeDb().then(() => process.exit(0)).catch(() => process.exit(1)));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}
module.exports = app;
