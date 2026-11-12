const imageMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
function matchesFilters(f, l) {
  if (f.city && !String(l.city || '').toLowerCase().includes(String(f.city).toLowerCase())) return false;
  if (f.q && ![l.title, l.area, l.description].join(' ').toLowerCase().includes(String(f.q).toLowerCase())) return false;
  if (f.type && String(l.type).toLowerCase() !== String(f.type).toLowerCase()) return false;
  if (f.min && l.price < +f.min) return false;
  if (f.max && l.price > +f.max) return false;
  if (f.beds && l.bedrooms < +f.beds) return false;
  const details = l.details || (() => { try { return JSON.parse(l.details_json || '{}'); } catch { return {}; } })();
  for (const key of ['power', 'water', 'internet', 'security', 'flooding', 'noise']) if (f[key] && !String(details[key] || '').toLowerCase().includes(String(f[key]).toLowerCase())) return false;
  return true;
}
function sortOrder(sort) {
  return sort === 'price_asc' ? 'l.price ASC,l.id DESC' : sort === 'price_desc' ? 'l.price DESC,l.id DESC' : 'l.id DESC';
}
function uploadSignatureMatches(header, mime, field) {
  if (field === 'images' || field === 'document' && imageMimes.has(mime)) {
    if (mime === 'image/jpeg') return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    if (mime === 'image/png') return header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    if (mime === 'image/webp') return header.length >= 12 && header.toString('ascii',0,4) === 'RIFF' && header.toString('ascii',8,12) === 'WEBP';
    return false;
  }
  if (field === 'videos') {
    if (mime === 'video/mp4') return header.length >= 8 && header.toString('ascii',4,8) === 'ftyp';
    if (mime === 'video/webm') return header.length >= 4 && header.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
    return false;
  }
  if (field === 'document' && mime === 'application/pdf') return header.toString('ascii',0,5) === '%PDF-';
  return false;
}
module.exports = { matchesFilters, sortOrder, uploadSignatureMatches };
