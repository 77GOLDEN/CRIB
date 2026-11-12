const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { q, close } = require('../server/db');

async function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Usage: node scripts/make-admin.js <email>');
    process.exitCode = 2;
    return;
  }
  const rows = await q("UPDATE users SET role='admin' WHERE email=$1 RETURNING id", [email]);
  if (!rows.length) {
    console.error('No matching account was found.');
    process.exitCode = 1;
    return;
  }
  console.log('Administrator access granted.');
}

main().catch(error => {
  console.error('Could not promote the account:', error.message);
  process.exitCode = 1;
}).finally(close);
