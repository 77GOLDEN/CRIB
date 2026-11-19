const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { newDb } = require('pg-mem');
const request = require('supertest');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://crib:test@localhost:5432/crib_test';
process.env.JWT_SECRET = 'test-secret-with-more-than-thirty-two-characters';
process.env.NODE_ENV = 'test';
process.env.STORAGE = 'local';
const memoryDb = newDb({ autoCreateForeignKeyIndices: true });
memoryDb.public.none(fs.readFileSync(path.join(__dirname, 'server', 'schema.sql'), 'utf8'));
const { Pool } = memoryDb.adapters.createPg();
const db = require('./server/db');
db.setPoolForTests(new Pool());
const app = require('./server');
const csrf = { 'X-Requested-With': 'XMLHttpRequest' };

after(async () => db.close());

test('registration, login, role protections, listing validation, and rate headers', async () => {
  const landlord = request.agent(app);
  let response = await landlord.post('/api/auth/register').set(csrf).send({ name: 'Owner One', email: ' OWNER@example.com ', phone: '08000000000', password: 'password123', role: 'landlord' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.ok(response.headers['set-cookie']?.some(value => value.includes('crib_session=')));
  const owner = response.body.user;

  response = await landlord.get('/api/me');
  assert.equal(response.status, 200);
  assert.equal(response.body.role, 'landlord');

  const login = request.agent(app);
  response = await login.post('/api/auth/login').set(csrf).send({ email: 'owner@example.com', password: 'password123' });
  assert.equal(response.status, 200);
  assert.ok(response.headers['set-cookie']?.some(value => value.includes('crib_session=')));
  assert.ok(response.headers['ratelimit-policy'] || response.headers['ratelimit']);

  const secondLandlord = request.agent(app);
  await secondLandlord.post('/api/auth/register').set(csrf).send({ name: 'Owner Two', email: 'owner2@example.com', password: 'password123', role: 'landlord' }).expect(200);
  response = await landlord.post('/api/listings').set(csrf).field('title', 'Sunny Flat').field('description', 'A quiet home').field('price', '450000').field('city', 'Lagos').field('area', 'Yaba');
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const listingId = response.body.id;
  await secondLandlord.patch(`/api/listings/${listingId}/status`).set(csrf).send({ status: 'rented' }).expect(404);

  await landlord.post('/api/listings').set(csrf).field('title', 'Invalid home').field('price', '0').expect(400);
  const page = await request(app).get('/api/listings?limit=1&offset=0');
  assert.ok(page.headers['ratelimit-policy'] || page.headers['ratelimit']);
  assert.equal(page.body.total, 1);
  assert.equal(page.body.listings.length, 1);
  await landlord.get('/api/admin/landlords').expect(403);

  const oversizedPhoto = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024)]);
  await landlord.post('/api/listings').set(csrf).field('title', 'Huge photo home').field('price', '450000')
    .attach('images', oversizedPhoto, 'big.jpg').expect(400);
  const photos = Array.from({ length: 6 }, () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(256)]));
  const largeVideo = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(6 * 1024 * 1024)]);
  const fullForm = landlord.post('/api/listings').set(csrf).field('title', 'Full media listing').field('price', '520000').field('city', 'Lagos').field('area', 'Yaba');
  photos.forEach((photo, index) => fullForm.attach('images', photo, `photo-${index}.jpg`));
  const fullUpload = await fullForm.attach('videos', largeVideo, { filename: 'walk.webm', contentType: 'video/webm' }).expect(200);
  const fullListing = await request(app).get(`/api/listings/${fullUpload.body.id}`).expect(200);
  assert.equal(fullListing.body.images.length, 6);
  assert.equal(fullListing.body.videos.length, 1);
  assert.match(fullListing.body.videos[0], /^\/uploads\/[0-9a-f-]+\.webm$/);

  const editedResponse = await landlord.patch(`/api/listings/${fullUpload.body.id}`).set(csrf)
    .field('title', 'Renamed media listing').field('price', '530000')
    .field('keep_images', JSON.stringify(fullListing.body.images.slice(0, 2))).expect(200);
  assert.equal(editedResponse.body.id, fullUpload.body.id);
  const editedListing = await request(app).get(`/api/listings/${fullUpload.body.id}`).expect(200);
  assert.equal(editedListing.body.title, 'Renamed media listing');
  assert.equal(editedListing.body.price, 530000);
  assert.equal(editedListing.body.images.length, 2);
  assert.equal(editedListing.body.videos.length, 1);
  await secondLandlord.patch(`/api/listings/${fullUpload.body.id}`).set(csrf)
    .field('title', 'Not my listing').field('price', '400000').expect(404);

  [...fullListing.body.images, ...fullListing.body.videos].forEach(url => fs.unlinkSync(path.join(__dirname, url)));
  await landlord.delete(`/api/listings/${fullUpload.body.id}`).set(csrf).expect(200);

  const tenant = request.agent(app);
  await tenant.post('/api/auth/register').set(csrf).send({ name: 'Tenant One', email: 'tenant@example.com', password: 'password123', role: 'tenant' }).expect(200);
  await tenant.post(`/api/listings/${listingId}/report`).set(csrf).send({ reason: 'Potential scam', details: 'Price seems suspicious' }).expect(200);
  const inquiry = await tenant.post(`/api/listings/${listingId}/inquiries`).set(csrf).send({ body: 'Can I see the flat?' });
  assert.equal(inquiry.status, 200, JSON.stringify(inquiry.body));
  await landlord.post(`/api/inquiries/${inquiry.body.id}/messages`).set(csrf).send({ body: 'Yes, let us arrange a viewing.' }).expect(200);
  const threadBeforeReply = await tenant.get(`/api/inquiries/${inquiry.body.id}/messages`).expect(200);
  const quotedMessage = threadBeforeReply.body.messages[0];
  await tenant.post(`/api/inquiries/${inquiry.body.id}/messages`).set(csrf).send({ body: 'I am replying to that message.', reply_to_id: quotedMessage.id }).expect(200);
  const threadAfterReply = await landlord.get(`/api/inquiries/${inquiry.body.id}/messages`).expect(200);
  const savedReply = threadAfterReply.body.messages.find(message => message.body === 'I am replying to that message.');
  assert.equal(Number(savedReply.reply_to_id), Number(quotedMessage.id));
  assert.equal(savedReply.reply_body, quotedMessage.body);
  assert.equal(savedReply.reply_sender, quotedMessage.sender);
  await tenant.post(`/api/inquiries/${inquiry.body.id}/messages`).set(csrf).send({ body: 'Invalid target', reply_to_id: 999999 }).expect(400);
  const edited = await tenant.patch(`/api/messages/${quotedMessage.id}`).set(csrf).send({ body: 'Edited inquiry message' }).expect(200);
  assert.equal(edited.body.body, 'Edited inquiry message');
  assert.ok(edited.body.edited_at);
  const versions = await db.q('SELECT body FROM message_edits WHERE message_id=$1 ORDER BY id', [quotedMessage.id]);
  assert.deepEqual(versions.map(row => row.body), ['Can I see the flat?']);
  await landlord.patch(`/api/messages/${quotedMessage.id}`).set(csrf).send({ body: 'Not mine to edit' }).expect(404);
  await db.q('UPDATE messages SET created_at=$1 WHERE id=$2', [new Date(Date.now() - 11 * 60 * 1000), quotedMessage.id]);
  await tenant.patch(`/api/messages/${quotedMessage.id}`).set(csrf).send({ body: 'Too late to change' }).expect(403);
  await tenant.post(`/api/messages/${quotedMessage.id}/report`).set(csrf).send({ reason: 'Testing the edit lock' }).expect(200);
  await tenant.patch(`/api/messages/${quotedMessage.id}`).set(csrf).send({ body: 'Change while reported' }).expect(409);
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const slot = await landlord.post(`/api/listings/${listingId}/viewings`).set(csrf).send({ starts_at: start.toISOString(), ends_at: end.toISOString() }).expect(200);
  await tenant.post(`/api/viewings/${slot.body.id}/book`).set(csrf).send({}).expect(200);
  const tenancy = await landlord.post(`/api/inquiries/${inquiry.body.id}/tenancy`).set(csrf).send({ start_date: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 10), duration_months: 3, monthly_rent: 450000, rules: 'Keep shared areas clean.' }).expect(200);
  assert.ok(tenancy.body.id);
  const rent = await landlord.get(`/api/tenancies/${tenancy.body.id}/rent`).expect(200);
  assert.equal(rent.body.length, 3);
  const otherTenant = request.agent(app);
  await otherTenant.post('/api/auth/register').set(csrf).send({ name: 'Tenant Two', email: 'tenant2@example.com', password: 'password123', role: 'tenant' }).expect(200);
  await otherTenant.get(`/api/inquiries/${inquiry.body.id}/messages`).expect(404);

  await db.q("UPDATE users SET role='admin' WHERE email=$1", ['owner2@example.com']);
  const admin = request.agent(app);
  await admin.post('/api/auth/login').set(csrf).send({ email: 'owner2@example.com', password: 'password123' }).expect(200);
  const messageReports = await admin.get('/api/admin/reports').expect(200);
  assert.equal(messageReports.body.length, 1);
  assert.deepEqual(messageReports.body[0].edits.map(edit => edit.body), ['Can I see the flat?']);
  await db.q("INSERT INTO verification_submissions(user_id,doc_type,file_path) VALUES($1,$2,$3)", [owner.id, 'title_document', JSON.stringify({ public_id: 'crib/private/test', format: 'pdf', resource_type: 'raw' })]);
  const pending = await admin.get('/api/admin/landlords?status=pending').expect(200);
  assert.equal(pending.body.length, 1);
  await admin.patch(`/api/admin/users/${owner.id}/verify`).set(csrf).send({ decision: 'approve', reason: 'Document reviewed' }).expect(200);
  const verified = await db.q('SELECT verified FROM users WHERE id=$1', [owner.id]);
  assert.equal(verified[0].verified, true);
  const listingReports = await admin.get('/api/admin/listing-reports').expect(200);
  assert.equal(listingReports.body.length, 1);
  await admin.patch(`/api/admin/listing-reports/${listingReports.body[0].id}`).set(csrf).send({ status: 'reviewed' }).expect(200);
  await tenant.post(`/api/favorites/${listingId}`).set(csrf).expect(200);
  assert.equal((await tenant.get('/api/favorites')).body.length, 1);
  await tenant.delete(`/api/favorites/${listingId}`).set(csrf).expect(200);
  await landlord.patch(`/api/listings/${listingId}/status`).set(csrf).send({ status: 'rented' }).expect(200);
  await landlord.patch(`/api/listings/${listingId}/status`).set(csrf).send({ status: 'available' }).expect(200);
  await landlord.delete(`/api/listings/${listingId}`).set(csrf).expect(200);

  const resetToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
  await db.q("INSERT INTO password_reset_tokens(user_id,token_hash,expires_at) VALUES($1,$2,now() + interval '1 hour')", [owner.id, tokenHash]);
  await landlord.post('/api/auth/reset-password').set(csrf).send({ token: resetToken, password: 'updated-password-123' }).expect(200);
  await landlord.post('/api/auth/reset-password').set(csrf).send({ token: resetToken, password: 'another-password-123' }).expect(400);
  await request.agent(app).post('/api/auth/login').set(csrf).send({ email: 'owner@example.com', password: 'password123' }).expect(401);
  await request.agent(app).post('/api/auth/login').set(csrf).send({ email: 'owner@example.com', password: 'updated-password-123' }).expect(200);
  assert.ok(owner.id);
});
