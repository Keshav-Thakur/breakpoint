# Cloud sync

Cloud sync is available to signed-in learners when the deployment is configured.
Browser-local IndexedDB remains the working copy. Upload and download are
explicit actions, not background synchronization; download can replace the
local draft after confirmation. The URL-shortener lab includes its shared
interview notes, while the playground is a separate workspace. Simulation
history and scorecards are not synced.

The server validates documents and authorizes every operation against the
session and its stable learner identity inside a database transaction. Cloud
revisions implement optimistic concurrency: a stale upload is rejected rather
than silently overwriting newer work. Browser-side guards detect local edits
and coordinate app-controlled account switches across tabs. Key replacement
retains workspaces and invalidates earlier sessions.

The PostgreSQL runtime role is limited to the required private functions. The
server uses TLS certificate verification, a single connection per instance and
transaction-scoped database timeouts; the Supabase transaction pooler was
verified with a local production build. Deployment variables and Vercel-specific
checks are documented in the [README](../README.md#deploy-to-vercel). Vercel
itself has not yet been tested. Private database backups need their own secure
retention and disaster-recovery process; the existing backup has not undergone
a full-project restore.
