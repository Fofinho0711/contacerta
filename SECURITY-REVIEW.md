# Security and functionality audit

**Date:** 2026-12-17
**Scope:** Static review of the billing app, Supabase schema/policies, Vercel configuration, and legacy-to-new-app behavior.

## Findings

| # | Severity | File | Lines | Finding | Confidence |
|---|----------|------|-------|---------|------------|
| 1 | Medium | `secure-app.js`, `supabase/schema.sql` | 477–482; 152–174 | Invite acceptance relies on Supabase Auth configuration. If public signups are enabled and email confirmation is disabled, an account registered with an invited address may receive workspace access. The invite RPC does not independently verify that the email is confirmed. | 8/10 |
| 2 | Low | `app.js`, `secure-app.js` | 2, 18–21, 36–39; 30, 230–245 | Existing browser-local charges are not migrated to Supabase. They remain in that browser's local storage but are absent from the new shared app. | 9/10 |
| 3 | Low | `supabase/schema.sql` | 198–201 | The bootstrap SQL contains `owner@example.com`; replace it with the owner's email before running the SQL. | 10/10 |

## Recommended corrections

1. In Supabase Auth, disable public signups and require verified email addresses. Also enforce verified-email status in the invite-acceptance database function rather than relying only on dashboard settings.
2. Before switching users to the shared version, provide a controlled export/import or migration for charges stored by the legacy browser app. Keep the existing browser data intact until the import is confirmed.
3. Replace the bootstrap email placeholder before applying the schema.

## Controls observed

- The schema enables row-level security, removes `anon` access to the application tables, and scopes authenticated access to workspace membership.
- Invitation management is owner-gated. The reviewed SQL contains no clear row-level-policy bypass.
- No Supabase service-role key or other real credential was present in the inspected files. The browser-side publishable/anon key is expected to be public; it must never be replaced with a service-role key.
- The Vercel configuration includes a restrictive Content Security Policy and standard security headers.
- The new UI retains charge create/edit/delete, paid/unpaid toggling, search, filters, status colors, reminders, and browser notifications. Notifications still require the app to be open and browser permission.

## Audit limitations

This was a static review. Dependencies were not installed, the app was not built, and no Supabase or Vercel project was contacted. The deployed Auth settings, redirect allowlist, environment variables, and HTTP headers could not be verified. No application files were changed and no database statements were executed as part of the audit.
