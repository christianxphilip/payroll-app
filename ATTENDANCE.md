# Espro attendance

Production uses the native espro-clock Worker on the Espro Cloudflare account. One SQLite-backed Durable Object reuses MongoDB connections. Login, verification, clock status, today's schedule, employee punches and admin network settings go through this Worker. Payroll, password resets, schedule editing and approval requests remain on Render. Only login and verification can retry on Render after transport or server errors. Punches never replay automatically.

## Beta and payroll settings

1. On café Wi-Fi, turn off VPN and cellular fallback. Open Settings → Attendance Wi-Fi as an admin. Verify the public address, select Add current IP, then Save networks. The clock records attendance immediately on approved networks. Clearing all networks blocks check-in and checkout.
2. Keep Use Espro for payroll off during beta. Everyone must continue using Odoo for pay. Espro checks the source at check-in and stores payrollEligible=false on each test punch. Test punches remain excluded from payroll, corrections and overtime even after a switch.
3. When ready, turn on Use Espro for payroll. Confirm the displayed effective date. The source changes just after 05:00 Manila time. Close outstanding shifts before then. Toggle again before the boundary to cancel. Switching back to Odoo uses the same process.
4. Use Fetch attendance on draft timesheets. Source changes apply by operating day, preserving past payroll dates. Verify the first completed shift and the Odoo portion of any mixed cutoff.

The IP check identifies internet egress. Shared public IPs and VPNs can allow remote access. Changing IPs and per-device IPv6 may require updates. Prefer dedicated static egress. Reminders require an open portal and browser permission for desktop notifications. The first late minute triggers a badge. Checkout reminders start ten minutes before scheduled end.

## Operations

The Worker and Render use the same MongoDB replica set, JWT_SECRET and AUTH_PASSWORD. Store the database URI as MONGODB_URI. Keep secrets out of Git and Vite. Rotate them together on both providers. Rotating JWT_SECRET ends existing sessions. The dated source history lives in payroll_app_clock_network under the cafe document. Production accepts clock writes only on the Worker. Every check-in and checkout must match an exact address in the current allowlist. An empty list blocks both actions. Authenticated employees can still read schedules and history off-site. Leave ATTENDANCE_START_DATE unset in production. Local tests may set ATTENDANCE_START_DATE.

From backend run npm ci and npm ci --prefix edge. Select the Espro Cloudflare account via CLOUDFLARE_ACCOUNT_ID. Run edge/node_modules/.bin/wrangler deploy --dry-run before edge/node_modules/.bin/wrangler deploy. Existing secret bindings persist. Deploy Worker code separately from Git pushes. Render and Vercel track main. Keep allowed browser origins in edge/worker.js aligned with the frontend domains. Use VITE_CLOCK_API_URL for an alternate Worker endpoint including /api.

Run node --test test/*.test.js from backend. For integration coverage set CLOCK_TEST_URI to a disposable MongoDB on 127.0.0.1 with explicit port and trailing slash. It creates and drops an isolated test database. Run npm run build from frontend. Verify CORS, login, Render token verification, the clock-network endpoint and schedule display before activating.
