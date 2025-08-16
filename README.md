
# Reelality — merged v10

## Quickstart
1. `docker compose -f infra/docker-compose.yml up -d`
2. `npm i`
3. `npm run db:push && npm run db:seed`
4. Backend:
   - `cp apps/backend/.env.example apps/backend/.env` and fill Cloudflare + Stripe + IAP vars
   - `npm run dev:backend` (API on http://localhost:4000)
5. Admin: `cd apps/admin && cp .env.example .env.local && npm i && npm run dev` (http://localhost:3000)
6. Creator: `cd ../creator && cp .env.example .env.local && npm i && npm run dev` (http://localhost:3001)
7. Mobile: `cd ../mobile && cp .env.example .env && npm i && npx expo prebuild --clean && npm run start`

Seeded users:
- Admin: `info@healthytouch.org` / **P455ward**
- Test viewer: `test@example.com` / **test123**
