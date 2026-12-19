# Changelog

## 0.2.0 — 2026-12-19

- Built-in **Dotmail panel** in the DSH sidebar: overview counters, compose with recipient parsing, full-draft review gate before approval, campaign detail, inbox with reply drafting, and a mailbox setup wizard with connection test.
- Authenticated HTTP API at `/api/dotmail` (`auth: required`) with same-origin + JSON-only checks; no password or credential reference is ever returned to the browser.
- Accounts can be created and tested from the panel; the password is written only to the host credential store under a deterministic reference, and the non-secret definition stays in local state.
- `dotmail_accounts` now also lists panel-created accounts; account removal is refused while unpaid or uncertain mail exists.
- Tests: module-loader/panel registration, jsdom approval-gate interaction, HTTP authz/CSRF/whitelisting, and account-save boundaries (35 total).

## 0.1.0 — 2026-12-19

- Initial authorized outbound-email plugin for DeepSeek Harness `0.3.0-rc.4`.
- Campaign templates rendered per recipient with explicit recipient input; missing variables such as a name are rejected rather than silently filled with a blank.
- Per-message default approval, bounded explicit batch approval, digest-bound manifests, human approval only through `ctx.userQuestions`.
- Paced SMTP sending with non-loosenable account-level hard limits (default 20 attempts/UTC day and 30 s minimum spacing), per-campaign per-run cap, limited transient retries, strict envelope-address acceptance and no automatic replay of interrupted sends.
- Read-only incremental IMAP reply matching by thread and sender; untrusted reply content, reply draft proposal with threading, opt-out suppression, optional single approved follow-up.
- Local atomic JSON state and sanitized audit trail; credential references resolved with DSH `credentialRef`.
- Offline tests plus real local SMTP and IMAP protocol fixtures; not yet validated against a live third-party mailbox or a fully running DSH Desktop profile.
- Human approval is bound to sender address/name as well as the full displayed drafts and policy.
- Realistic loopback SMTP/IMAP scenario and a second scenario through registered `dotmail_*` tools: invitations, human approval, threaded multi-round replies, opt-out, auto-reply filtering, retries, follow-ups and restart.
- Preserve numeric SMTP response codes from nodemailer so 4xx replies schedule retries instead of becoming permanent failures; deduplicate same-address/case-variant accepted recipients, treat partial or mixed acceptance as uncertain without automatic resend.
- Read IMAP UIDVALIDITY correctly when returned as BigInt; avoid counting unsubscribe as a matched reply job; approval queue is strict FIFO including reply drafts relative to older waiting drafts.
