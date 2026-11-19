# CRIB

CRIB is a rental marketplace for direct tenant-to-landlord contact. The frontend is a vanilla JavaScript single-page app in `public/`; Express serves the app and API from `server/`. PostgreSQL stores application data. Listing photos use Cloudinary by default, with a local-storage fallback; private verification documents remain in Cloudinary.

## Local setup

Requirements: Node.js 20+, npm, and a PostgreSQL database.

1. Install dependencies: `npm install`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and a random `JWT_SECRET` of at least 32 characters. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
3. Create a PostgreSQL database, then run `npm run migrate`.
4. Start CRIB with `npm start`; open `http://localhost:3000`.
5. Run the API and helper tests with `npm test`.

The migration command is safe to run more than once on an existing CRIB PostgreSQL schema and adds the message reply reference used by chat replies. `DATABASE_SSL=true` enables PostgreSQL TLS; leave it `false` for local PostgreSQL. For local photo and video testing, set `STORAGE=local`; uploaded media is served from `/uploads/`. Local storage is for development only because most hosting platforms remove local files during redeploys. Use Cloudinary or persistent S3-compatible storage in production.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Set to `production` for production security headers and secure cookies. |
| `PORT` | HTTP port; defaults to `3000`. |
| `JWT_SECRET` | Session signing key; production requires at least 32 characters. |
| `DATABASE_URL` | PostgreSQL connection string. |
| `DATABASE_SSL` | Set to `true` to enable TLS for PostgreSQL. |
| `CURRENCY` | Display currency; defaults to `NGN`. |
| `CLOUDINARY_URL` | Cloudinary connection string for listing photos, walkthrough videos, and private verification files. |
| `STORAGE` | Set to `local` to store listing photos and walkthrough videos in `uploads/`; otherwise Cloudinary is tried first and local storage is used if Cloudinary is unset, fails, or times out. |
| `RESEND_API_KEY` | Resend API key for password reset and conversation email. |
| `EMAIL_FROM` | Verified sender address used by Resend. |
| `PUBLIC_URL` | Public CRIB origin used to build password reset links. |
| `SENTRY_DSN` | Optional Sentry project DSN. Error reporting is disabled when unset. |
| `AGENT_FEE_RATE` | Illustrative agent fee rate shown in landlord metrics; defaults to `0.10`. |
| `LISTING_FEE` | Listing fee displayed in landlord metrics; defaults to `0`. |
| `ALERT_WEBHOOK_URL` | Optional delivery endpoint for saved-search match alerts. |
| `ALERT_WEBHOOK_SECRET` | Optional shared secret sent with saved-search webhook requests. |

Never commit `.env` or paste credentials into issue reports. Configure Cloudinary with an account URL, Resend with a verified sender, and Sentry only if error monitoring is wanted. Local media files are excluded from Git and Docker build contexts.

## Database migrations and admin access

Run `npm run migrate` after configuring `DATABASE_URL` and before starting a new deployment. The schema includes tenants, landlords, listings, favorites, conversations, reviews, viewing schedules, confirmed tenancies, rent records, saved searches, roommate posts, verification submissions, password reset tokens, email throttles, and reports.

Public signup accepts tenant and landlord roles only. After registering the intended admin account, promote it with:

```sh
npm run make-admin -- admin@example.com
```

That account can then sign in normally and open `#/admin`. Verification documents are uploaded to Cloudinary as authenticated assets; admins receive short-lived signed links when reviewing them.

## Deployment

All hosts need a PostgreSQL database and these secrets/configuration values: `DATABASE_URL`, `JWT_SECRET`, and `NODE_ENV=production`. Add `DATABASE_SSL=true` when the database provider requires TLS. Set `STORAGE=cloudinary` and configure `CLOUDINARY_URL` for durable listing photos, walkthrough videos, and proof uploads; add `RESEND_API_KEY`, `EMAIL_FROM`, and `PUBLIC_URL` to enable password-reset and conversation emails. Do not use local photo storage in production because redeploys may erase uploaded files. S3-compatible storage is also suitable for production when an S3 adapter is configured.

### Render

Create a Node web service from the repository, set the environment variables above, and use `npm install` as the build command and `npm start` as the start command. Run `npm run migrate` once against the production database before serving traffic (or as the platform's pre-deploy command when available). Set the service's public URL in `PUBLIC_URL`.

### Railway

Create a PostgreSQL service and a Node service from the repository. Set `DATABASE_URL` on the app service using the database reference variable, add the remaining secrets, run `npm run migrate` in the app service, and deploy with `npm start`.

### Fly.io

Build from the included Dockerfile, provision PostgreSQL, and set secrets with `fly secrets set` (including `DATABASE_URL`, `JWT_SECRET`, and provider credentials). Run the migration as a one-off app command before scaling web instances, then deploy the app. Configure the app's internal HTTP port to match `PORT`.

### VPS with Caddy

Install Node.js 20 and Caddy, clone the repository, configure `.env`, install dependencies, and run `npm run migrate`. Run CRIB under a process manager such as systemd with `npm start`, bound to localhost. Point DNS to the VPS and configure Caddy to reverse proxy the domain:

```caddyfile
crib.example.com {
    encode gzip zstd
    reverse_proxy 127.0.0.1:3000
}
```

Caddy provisions HTTPS when DNS and firewall settings allow it. Back up PostgreSQL and set a retention policy for verification documents before inviting real users.

## Existing local SQLite data

New deployments use PostgreSQL. The old local `crib.db` is not modified by the app or migration command. Existing listing image URLs that point to local `/uploads/` files need to remain on the same persistent storage or be migrated to Cloudinary and updated as part of that transfer.

## Security and operational notes

- API writes require a same-origin request and the `X-Requested-With: XMLHttpRequest` header. The browser app supplies it for state-changing requests.
- Login, registration, reset-password, and other API routes have rate limits; rate-limit memory is per process, so use a shared store when running multiple instances.
- `GET /health` returns `ok` for health checks.
- Landlord verification is a manual document review signal and does not independently prove ownership. CRIB does not process rent or escrow payments.
- Terms of Service and Privacy Policy routes are clearly marked as placeholders for lawyer review.
