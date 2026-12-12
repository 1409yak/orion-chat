# Orion Chat - Workspace Instructions

Before executing any deployment, release, or update publication, always refer to and execute the standard operating procedure defined in `AI_UPDATE_SOP.md`.

### Updates Channel Policy
- **User-Facing Only (`postToUpdates`):** NEVER post backend changes, file sorting/modularization, CSS merges, Worker/Firebase security hardening, or internal refactors to the user-facing Updates channel (`channel_orion_updates`). Only post updates that directly change what users see or can do in Orion, and require `"postToUpdates": true` in `version.json` before announcing.

### Deployment Trigger Handling
Whenever the user requests to "deploy", "release", or "publish an update", automatically follow the three phases in order:
- **Phase 1: Web Version Deployment (Cloudflare Pages)**: Sync assets to `OrionWeb` and push to GitHub `orion-web`.
- **Phase 2: Mobile OTA Deployment (Capgo & GitHub Releases)**: Package `bundle.zip`, compute SHA-256 hash, release on `orion-chat`, update `version.json` with worker URL (`"postToUpdates": true` only for user-facing releases, otherwise `false`), and push to `main`.
- **Phase 3: In-App Announcement (Orion Updates Channel)**: ONLY if `"postToUpdates": true` (user-facing changes), post announcement message in `channel_orion_updates`; silently skip for backend/internal/refactor releases.
