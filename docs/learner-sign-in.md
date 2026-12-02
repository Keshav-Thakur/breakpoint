# Learner access

Learner access is disabled unless the server-only runtime variables are
configured. See the [Vercel instructions](../README.md#deploy-to-vercel).
The local trial remains available without sign-in.

Administrators issue a name and a high-entropy key from `/admin`. The key is
shown once; its digest, not the secret, is stored. Learners use both fields at
`/sign-in`. Sessions use independent random tokens in HttpOnly cookies, expire
after seven days, and are limited to ten active sessions per learner. Expired
or revoked keys and sessions are rejected. Replacing a key preserves the stable
learner identity and cloud work, and revokes prior sessions.

Login limits are shared in PostgreSQL: ten attempts per IP per minute and
10,000 globally per minute. IPs are HMACed before storage. On Vercel the server
uses `x-vercel-forwarded-for` and requires the `VERCEL=1` system marker; requests
fail closed when the boundary or database is unavailable. State-changing
requests require the exact configured origin. Custom proxy arrangements need
their own security review.

The application uses a restricted database role, not the database owner or
Supabase service-role key. The learner schema migrations were applied to the
configured Supabase project after a backup and isolated dry run. Test data used
for integration verification was removed. Actual Vercel networking, origin,
headers and deployed behavior still require verification before inviting users.
Rotate credentials exposed in chat before launch.
