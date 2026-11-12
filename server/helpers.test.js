const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesFilters, sortOrder, uploadSignatureMatches } = require('./helpers');
const listing = { city: 'Lagos', title: 'Bright flat', area: 'Yaba', description: '', type: 'Apartment', price: 1200000, bedrooms: 2, details: { power: 'grid' } };
test('saved search matching enforces minimum and maximum rent', () => {
  assert.equal(matchesFilters({ min: 1000000, max: 1300000 }, listing), true);
  assert.equal(matchesFilters({ min: 1300000 }, listing), false);
  assert.equal(matchesFilters({ max: 1100000 }, listing), false);
});
test('newest sort is newest first and price sorts are explicit', () => {
  assert.equal(sortOrder('newest'), 'l.id DESC');
  assert.equal(sortOrder('price_asc'), 'l.price ASC,l.id DESC');
  assert.equal(sortOrder('price_desc'), 'l.price DESC,l.id DESC');
});
test('upload signature validation checks content against declared file type', () => {
  assert.equal(uploadSignatureMatches(Buffer.from([0xff,0xd8,0xff,0]), 'image/jpeg', 'images'), true);
  assert.equal(uploadSignatureMatches(Buffer.from('%PDF-1.7'), 'application/pdf', 'document'), true);
  assert.equal(uploadSignatureMatches(Buffer.from('not an image'), 'image/png', 'images'), false);
  assert.equal(uploadSignatureMatches(Buffer.from('RIFF0000WEBP'), 'image/webp', 'images'), true);
});
