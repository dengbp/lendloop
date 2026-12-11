# LendLoop

> **Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board built with **Next.js (App Router)**, **TypeScript**, **Clerk**, **Convex**, and self-hosted **n8n** workflow automation—designed with server-enforced RBAC, strict data minimization, bidirectional HMAC-SHA256 webhook verification, and idempotent automation write-backs.

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                       Next.js App Router (Frontend)                     │
│  Public Board (name & category only)  |  Authenticated Views + Admin UI │
│                         Clerk Auth (JWT Session)                        │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ Clerk JWT (validated on every call)
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                            Convex Backend                               │
│  • Server-enforced RBAC (convex/lib/rbac.ts)                            │
│  • Data-minimized public query (listPublicAvailableTools)               │
│  • Loan lifecycle mutations (create, approve/decline, mark returned)    │
│  • Signed outbound webhook action (dispatchRequestWebhook)              │
│  • Signed HTTP routes (/api/overdue-loans, /api/automation/reminder-ack,│
│    /api/automation/failure) with idempotencyKey deduplication           │
└──────────────┬───────────────────────────────────────▲──────────────────┘
               │ POST + HMAC-SHA256 + Timestamp        │ GET/POST + HMAC-SHA256
               ▼                                       │
┌─────────────────────────────────────────────────────────────────────────┐
│                      n8n (Self-Hosted via Docker)                       │
│  1. request-notification.json — verifies HMAC, notifies, writes ack     │
│  2. overdue-reminders.json    — daily cron, fetches overdue, writes ack │
│  3. error-handler.json        — catches workflow failures → Convex log  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Quick Start (Local Setup)

### 1. Prerequisites
- Node.js 18.18+ (or 20+)
- Docker & Docker Compose (for self-hosted n8n)
- A Clerk application (with a `convex` JWT template configured)
- A Convex project (`npx convex dev`)

### 2. Configure Environment Variables
Copy `.env.example` to `.env.local` and fill in your values:

```bash
cp .env.example .env.local
# Generate a strong 32-byte shared HMAC secret:
openssl rand -hex 32
```

Set the backend secrets in Convex (never commit `.env.local` or secrets):
```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN "https://your-clerk-domain.clerk.accounts.dev"
npx convex env set LENDLOOP_WEBHOOK_SECRET "<same-64-hex-secret>"
npx convex env set N8N_REQUEST_WEBHOOK_URL "http://localhost:5678/webhook/lendloop-request-event"
```

### 3. Start Self-Hosted n8n
```bash
docker compose --env-file .env.local up -d
```
1. Open n8n at `http://localhost:5678`.
2. Import the three exported workflows from `n8n/workflows/`:
   - `n8n/workflows/error-handler.json` (import first, then assign as the Error Workflow for the other two)
   - `n8n/workflows/request-notification.json`
   - `n8n/workflows/overdue-reminders.json`
3. Activate both workflows. Notice that **zero secrets or credentials appear in any exported JSON**—all signing keys and base URLs are read from Docker environment variables (`$env.LENDLOOP_WEBHOOK_SECRET`, `$env.CONVEX_SITE_URL`).

### 4. Run Convex & Next.js
```bash
npm install
npx convex dev      # terminal 1: sync schema & HTTP actions
npm run dev         # terminal 2: start Next.js on http://localhost:3000
```

### 5. Run Verification Tests & Typecheck
```bash
npm test            # runs HMAC signature, replay protection, and RBAC matrix unit tests
npm run typecheck   # strict TypeScript verification
npm run build       # verifies production Next.js bundle
```

---

## Security & Data-Minimization Decisions

1. **Server-Side RBAC in Convex (Never UI-Only):**
   - Every protected query and mutation validates the Clerk JWT via `ctx.auth.getUserIdentity()` inside `requireAuthenticatedUser()` (`convex/lib/rbac.ts`).
   - Role assignment (`user` vs `admin`) is strictly server-controlled (`convex/users.ts`)—clients cannot pass a `role` field to self-escalate.
   - Regular users can only edit/delete their own listings (`tool.ownerId === actor._id`), approve/decline requests on tools they own (`loan.ownerId === actor._id`), and mark active loans returned only if they are the lender or borrower.
   - Admin-only endpoints (`listAllLoansForAdmin`, `listUsersForAdmin`, `setTrustedLender`, and moderating any tool listing) explicitly enforce `actor.role === "admin"`.

2. **Strict Data Minimization:**
   - The unauthenticated `listPublicAvailableTools` query projects **only `{ _id, name, category }`** at the database boundary—owner IDs, display names, emails, and descriptions never cross the wire to signed-out visitors.
   - Outbound n8n webhook payloads include only `{ idempotencyKey, eventType, loanId, toolName, status, startDate, endDate, recipientAlias, recipientRole }`—no raw user emails, Clerk tokens, or unnecessary account fields.

3. **Bidirectional HMAC-SHA256 & Replay Protection:**
   - Both directions (`Convex → n8n` and `n8n → Convex`) compute `HMAC-SHA256(secret, "${unixTimestamp}.${rawBody}")` and attach `x-lendloop-signature` + `x-lendloop-timestamp`.
   - Constant-time comparison (`timingSafeEqualHex` in Convex, `crypto.timingSafeEqual` in n8n) prevents timing side-channels.
   - Requests outside a **±5 minute timestamp window** are rejected with `401 Unauthorized`, blocking replay attacks.

4. **Idempotent Write-Backs & Visible Failure Handling:**
   - Every automation write-back carries a deterministic `idempotencyKey` (e.g., `overdue:<loanId>:<YYYY-MM-DD>`), enforced via the `by_idempotency_key` index on `automationEvents`. Retries from network timeouts or n8n restarts return `{ deduplicated: true }` and never send duplicate reminders or create duplicate logs.
   - Both workflows configure `retryOnFail: true` (`maxTries: 3`) and wire into `error-handler.json`, which signs and posts failures back to `POST /api/automation/failure` so failed runs surface in Convex instead of failing silently.
   - Recent automation activity (e.g., `"Overdue reminder sent · 2 days ago"`) is surfaced directly on loan cards in the app.

---

## What I Would Change for Production

1. **Secrets Management & Key Rotation:** Store `LENDLOOP_WEBHOOK_SECRET` in AWS Secrets Manager / Doppler with dual-key verification (`CURRENT_SECRET` + `PREVIOUS_SECRET`) so secrets rotate cleanly with zero downtime.
2. **n8n Queue Mode & High Availability:** Run n8n in Queue Mode backed by PostgreSQL + Redis workers behind TLS/reverse proxy (e.g., Caddy or AWS ALB with WAF/IP allowlisting) rather than a single SQLite container.
3. **Transactional Outbox & Dead-Letter Replay:** Persist outbound automation jobs in a dedicated `outbox` table with exponential backoff and an admin dead-letter replay button, guaranteeing zero lost notifications even during extended n8n maintenance.
4. **Rate Limiting & Audit Logging:** Add per-user mutation rate limits (e.g., borrow request throttling) and immutable audit logs capturing actor ID, timestamp, and before/after state for all admin actions (`deleteTool`, `setTrustedLender`).
5. **Observability & Alerting:** Ship structured logs and metrics to Datadog/Sentry, wire `error-handler.json` to PagerDuty/Slack alerts, and enforce Clerk custom session claims + MFA for admin accounts.
6. **Notification Channel Abstraction & Consent:** Store verified opt-in notification preferences (email/SMS/push) in a separate PII-isolated table with encryption at rest and unsubscribe links, keeping operational tables free of raw contact details.
