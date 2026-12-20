# Café attendance rollout

Use the same MongoDB replica set for payroll and the clock. Local approvals use transactions. The clock stores server timestamps in payroll_app_punches and the admin-managed IP list in payroll_app_clock_network. One partial unique index allows only one open punch per employee. New payroll imports use source CAFE and retain numeric IDs in the existing odooAttendanceId field for compatibility.

## Before switching

1. Choose a future ATTENDANCE_START_DATE in YYYY-MM-DD format, preferably the first day of a payroll cutoff. Both services must use the same value. Close outstanding Odoo punches before the switch. The operating day changes just after 05:00 Manila time. Without the setting payroll reads Odoo and native punches stay disabled. Keep historical Odoo access and existing employee links for past dates and any mixed cutoff.
2. Deploy the updated payroll backend on Render with the switch date. Leave ENABLE_LOCAL_CLOCK unset on Render. Keep its existing JWT_SECRET, ADMIN_PASSWORD and database unchanged. Verify payroll access to the new collections and transactions in staging.
3. From backend run npm ci --prefix edge. Use a Cloudflare account with Containers enabled and a running Docker engine. Run edge/node_modules/.bin/wrangler login and check the selected account. Use a separate staging environment and test database first.
4. Configure Worker secrets MONGODB_URI, JWT_SECRET, ADMIN_PASSWORD and ATTENDANCE_START_DATE with Wrangler secret bulk from a secure file outside the repo. Match payroll credentials and use a least-privilege clock database user. Ensure the container can reach MongoDB over TLS without opening unrestricted database access. Check the image build and deploy with edge/node_modules/.bin/wrangler deploy. The single container receives a health request every five minutes and sleeps after fifteen idle minutes. This consumes paid resources even without punches. Restarts, deployments and network delays can still cause latency.
5. Keep VITE_API_URL pointing at the Render API. Set VITE_CLOCK_API_URL to the HTTPS Worker URL ending in /api and rebuild the frontend. Only login, session verification, today's clock including shifts, and network configuration go to Cloudflare. Never put secrets in Vite variables.
6. On café Wi-Fi, disable cellular fallback and VPN. In admin Settings → Attendance Wi-Fi check the detected public IP, choose Add current IP and Save networks. Repeat for other approved public addresses. Empty blocks all punches. Test off-site and on-site with a staging employee. Verify concurrent check-ins, checkout, corrected times, approval, timesheet import and a closed payroll period before switching.

The IP check identifies internet egress, not physical presence or Wi-Fi name. Shared carrier IPs and VPNs can allow remote access. Dynamic IPs and per-device IPv6 addresses may require updates. Prefer a dedicated static egress address. The Worker overwrites X-Clock-IP. Never expose the container server directly. For local Node development use the normal API without VITE_CLOCK_API_URL and register the loopback address in a test database. Only set TRUSTED_PROXY_CIDRS to actual trusted ingress networks.

## Employee experience

Attendance opens after employee login. Multiple shifts and overnight end times are supported. The first recorded arrival in a shift is compared by Manila clock minute. One minute after the scheduled minute shows late. Employees may still punch without a schedule. The portal shows an upcoming shift and reminds checked-in employees ten minutes before the end. Browser notifications require permission and an open portal. Background tab throttling can delay them. There is no closed-app push.

## Validation and recovery

Run npm run build in frontend. Run node --test test/*.test.js in backend with CLOCK_TEST_URI pointing to an isolated temporary MongoDB at mongodb://127.0.0.1:PORT/ to include the integration test. It creates and drops a temporary test database. Without the URI that test skips.

Before the switch, rollback by restoring the previous frontend and removing the switch date. After punches exist, retain the switch date and database. If necessary clear the network list to stop new punches, record exceptions manually, and reconcile them before resuming. Do not silently change the cutoff or send duplicate punches to Odoo.
