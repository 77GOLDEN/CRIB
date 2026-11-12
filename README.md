# CRIB: rent direct, no agent fees

## Architecture
```
Browser (public/index.html, vanilla JS SPA, hash router)
   │  JSON over HTTPS  +  multipart (photos)
   ▼
Express API (server/index.js)
   ├─ Auth: bcrypt password hashes, JWT (7d), roles: tenant | landlord
   ├─ Listings: public search/filter, landlord CRUD, photo upload (multer -> /uploads)
   ├─ Favorites: tenant-saved listings
   ├─ Inquiries + Messages: direct tenant <-> landlord threads (no agent in between)
   └─ Static hosting of frontend + uploads
   ▼
SQLite (crib.db): users, listings, favorites, inquiries, messages
```
Flow: landlord signs up -> publishes listing -> tenant searches -> logs in (unlocks landlord phone) -> messages landlord -> they chat / arrange viewing -> landlord marks listing "rented".

## Run
```
npm install
cp .env.example .env   # set JWT_SECRET and CURRENCY; JWT_SECRET must be at least 32 characters
# Generate a secret with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm start    # http://localhost:3000
```

## Trust, scheduling, and local details

CRIB uses an HttpOnly, same-site session cookie, checks request origins on API writes, and limits login attempts to 10 and registration attempts to 5 per IP per 15 minutes. These limits are held in memory, so use a shared rate-limit store when running multiple server instances. Private landlord/tenant proof submissions and an admin review queue are available at `/#/admin`; set `ADMIN_KEY` in `.env` to review documents and scam reports. The "documents reviewed" badge reflects a manual CRIB review and does not independently prove ownership. The server applies additive SQLite migrations when it starts; restart it after updating code.

Set `AGENT_FEE_RATE` to the reference agent fee used for the dashboard's illustrative savings estimate (`0.10` by default), and `LISTING_FEE=0` for free listings. Landlords can publish viewing slots; tenants book them from listing pages. Confirming a tenancy from its conversation creates a printable agreement and a rent ledger. Payments are recorded manually by the landlord and produce printable receipt references; CRIB does not collect money.

Saved searches always create in-app alerts. To send email, SMS, or WhatsApp alerts, configure `ALERT_WEBHOOK_URL` and optionally `ALERT_WEBHOOK_SECRET`. CRIB posts `new_listing_match` events with the selected channels, recipient email/phone, saved search name, and matching listing. Connect this to a trusted delivery service. Google Maps links provide route and commute estimates after the tenant enters a workplace; CRIB does not calculate routes itself.

The app can be installed as a PWA. Listing photos are resized and compressed in the browser; landlords can add one MP4/WebM walkthrough. Verification files are private and limited to PDF/image uploads.

## Production follow-up
Before handling real identity documents or payments, deploy with HTTPS, a shared rate-limit store if running multiple instances, backups, and a retention policy for verification files. CRIB's admin review is a manual trust signal;
it does not independently validate title documents or identity. Payments, escrow, and tenant/landlord
identity checks still require trusted providers and a review process.
