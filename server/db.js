const Database = require('better-sqlite3');
const path = require('path');
const db = new Database(path.join(__dirname, '..', 'crib.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, phone TEXT DEFAULT '',
  password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('tenant','landlord')),
  verified INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS listings(
  id INTEGER PRIMARY KEY, landlord_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT DEFAULT '', type TEXT DEFAULT 'Apartment', city TEXT DEFAULT '', area TEXT DEFAULT '',
  price INTEGER NOT NULL, bedrooms INTEGER DEFAULT 1, bathrooms INTEGER DEFAULT 1, images TEXT DEFAULT '[]',
  status TEXT DEFAULT 'available' CHECK(status IN('available','rented')), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_listings_search ON listings(status, city, price);
CREATE TABLE IF NOT EXISTS favorites(
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, listing_id INTEGER REFERENCES listings(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id, listing_id));
CREATE TABLE IF NOT EXISTS inquiries(
  id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(listing_id, tenant_id));
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, inquiry_id INTEGER NOT NULL REFERENCES inquiries(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS landlord_reviews(
  id INTEGER PRIMARY KEY, landlord_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(landlord_id, tenant_id));
CREATE TABLE IF NOT EXISTS verification_submissions(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL, file_path TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN('pending','approved','rejected')),
  submitted_at TEXT DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT, reviewer_note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS message_reports(
  id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','reviewed','dismissed')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(message_id, reporter_id));
CREATE TABLE IF NOT EXISTS viewing_slots(
  id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  landlord_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open'
    CHECK(status IN('open','booked','cancelled')), created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS viewing_bookings(
  id INTEGER PRIMARY KEY, slot_id INTEGER NOT NULL UNIQUE REFERENCES viewing_slots(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  inquiry_id INTEGER REFERENCES inquiries(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK(status IN('booked','cancelled','completed')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tenancies(
  id INTEGER PRIMARY KEY, listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  landlord_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL, monthly_rent INTEGER NOT NULL DEFAULT 0, duration_months INTEGER NOT NULL DEFAULT 12,
  rules TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','ended')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(listing_id, tenant_id));
CREATE TABLE IF NOT EXISTS tenancy_reviews(
  id INTEGER PRIMARY KEY, tenancy_id INTEGER NOT NULL REFERENCES tenancies(id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenancy_id, reviewer_id));
CREATE TABLE IF NOT EXISTS rent_records(
  id INTEGER PRIMARY KEY, tenancy_id INTEGER NOT NULL REFERENCES tenancies(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'due' CHECK(status IN('due','paid','late')),
  paid_at TEXT, receipt_ref TEXT DEFAULT '', note TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenancy_id,due_date));
CREATE TABLE IF NOT EXISTS saved_searches(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, filters_json TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  last_alerted_at TEXT DEFAULT CURRENT_TIMESTAMP, last_alerted_listing_id INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS roommate_posts(
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id INTEGER REFERENCES listings(id) ON DELETE SET NULL, city TEXT DEFAULT '', budget INTEGER DEFAULT 0,
  bedrooms INTEGER DEFAULT 1, intro TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','closed')),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS roommate_messages(
  id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES roommate_posts(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

// Additive migrations for databases created by earlier CRIB versions.
const addColumnIfMissing = (table, column, declaration) => {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
};
addColumnIfMissing('listings', 'details_json', "TEXT DEFAULT '{}'");
addColumnIfMissing('listings', 'videos_json', "TEXT DEFAULT '[]'");
addColumnIfMissing('listings', 'latitude', 'REAL');
addColumnIfMissing('listings', 'longitude', 'REAL');
addColumnIfMissing('users', 'employment', "TEXT DEFAULT ''");
addColumnIfMissing('users', 'references_text', "TEXT DEFAULT ''");
addColumnIfMissing('users', 'tenant_verified', 'INTEGER DEFAULT 0');
addColumnIfMissing('roommate_messages', 'recipient_id', 'INTEGER REFERENCES users(id) ON DELETE CASCADE');
addColumnIfMissing('saved_searches', 'last_alerted_listing_id', 'INTEGER DEFAULT 0');
module.exports = db;
