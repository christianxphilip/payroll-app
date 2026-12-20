# Espro attendance

Production uses the native espro-clock Worker on the Espro Cloudflare account. One SQLite-backed Durable Object reuses MongoDB connections. Login, verification, clock status, today's schedule, employee punches and admin network settings go through this Worker. Payroll, password resets, schedule editing and approval requests remain on Render. Only login and verification can retry on Render after transport or server errors. Punches never replay automatically.

## Activate from the café

1. Connect to café Wi-Fi with VPN and cellular fallback off. In payroll.espro.site open admin Settings → Attendance Wi-Fi. Verify the public IP, choose Add current IP, then Save networks. Register any additional approved egress IPs. Saving does not activate attendance.
2. Confirm employees can see today's schedule. Ensure all Odoo employee links are in place for the current cutoff. Close every Odoo shift before the switch.
3. On a saved network choose Activate at next 5 AM and confirm. Check the displayed Manila start date. Odoo remains the source through 05:00 that morning. After that, record new punches only in Espro. Use Fetch attendance to import into draft timesheets. Verify the first completed shift and the historical portion of the cutoff.
4. An empty allowlist blocks all punches without changing the payroll history boundary. If there is a problem, clear the list and record exceptions manually. Do not change the switch date after punches have been made.

The IP check identifies internet egress. Shared public IPs and VPNs can allow remote access. Changing IPs and per-device IPv6 may require updates. Prefer dedicated static egress. Reminders require an open portal and browser permission for desktop notifications. The first late minute triggers a badge. Checkout reminders start ten minutes before scheduled end.

## Operations

The Worker and Render use the same MongoDB replica set, JWT_SECRET and AUTH_PASSWORD. Store the database URI as MONGODB_URI. Keep secrets out of Git and Vite. Rotate them together on both providers. Rotating JWT_SECRET ends existing sessions. The switch date lives in payroll_app_clock_network under the cafe document. Leave ATTENDANCE_START_DATE and ENABLE_LOCAL_CLOCK unset in production. Local tests may set ATTENDANCE_START_DATE.

From backend run npm ci and npm ci --prefix edge. Select the Espro Cloudflare account via CLOUDFLARE_ACCOUNT_ID. Run edge/node_modules/.bin/wrangler deploy --dry-run before edge/node_modules/.bin/wrangler deploy. Existing secret bindings persist. Deploy Worker code separately from Git pushes. Render and Vercel track main. Keep allowed browser origins in edge/worker.js aligned with the frontend domains. Use VITE_CLOCK_API_URL for an alternate Worker endpoint including /api.

Run node --test test/*.test.js from backend. For integration coverage set CLOCK_TEST_URI to a disposable MongoDB on 127.0.0.1 with explicit port and trailing slash. It creates and drops an isolated test database. Run npm run build from frontend. Verify CORS, login, Render token verification, the clock-network endpoint and schedule display before activating.
