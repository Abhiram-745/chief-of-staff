# Chief of Staff security checks

Latest review **2026-12-13**. Baseline evidence covers `d089415` and the defensive workflow. The new session, dashboard validation and member access migrations were tested locally with synthetic identities. This checklist uses selected [OWASP ASVS 5.0.0 requirements](https://github.com/OWASP/ASVS/releases/download/latest/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv). A checked item records the specific tested behavior only. Unlisted requirements remain unassessed.

## Scoped evidence from 2026-12-13

- [x] **V7, V8 — session and tenant boundaries.** A locally served release build used a real London Auth session for one isolated fictional owner. The browser read its empty Today, owner activity, pending connection and notification preferences on desktop and mobile. Reload, sign-out and rejection of the ended session passed. This used a test session supplied through the Auth API. It does not cover password entry, email or MFA recovery on the new host.
- [x] **V8, V10 — delivery authorization.** In local PostgreSQL two overlapping workers delivered one manager notification, retry delivered zero and a concurrent suspension prevented delivery. Tests cover a different tenant, the wrong manager, stale sources, revoked access, quiet hours, pausing, completion, cancellation and expired claims. Intercepted Slack installation, signed pairing and actions use fictional identities. Repeated dispatch produced one simulated private card. Uncertain delivery requires review. Staff sending is off.
- [x] **V3, V14 — browser isolation.** The release sample at `/sample` was exercised with external traffic denied at 320, 360, 768 and 1280 pixels. Local browser checks cover route reload, CSP, no persistence of edits, focus and absence of server credential markers. Quick checks for markers cannot prove the absence of all sensitive content.
- [x] **V13, V15 — configuration.** London had 20 matching migration names and versions. Edge v13 matched the 12-file source snapshot at `fe6b503`. Activation flags reported disabled. The transport preflight fails without a restricted transport. The in-app timer and optional App Home schedule have distinct names. The latter was exercised only in a private local cluster with HTTP replaced. Keep the [operator gates](PILOT.md) in place.
- [ ] Verify the exact protected deployment SHA, response headers, access challenge and Auth redirects on Vercel. Incoming Slack and model responses are fixtures. Hosted provider consent, revocation, real worker transport, actual model quality and spend remain unverified. No client or employee data was used.

## Evidence from 2026-12-12

- [x] **V8.2.1, V8.2.2, V8.4.1 — roles and tenant isolation.** `tests/workspaces.test.js` runs the migrations under emulated Auth identities in PGlite. Another company cannot read a dashboard or use its link code. Two managers in one company see only their own snapshots, including the owner. Non-owners get no activity rows, anonymous callers cannot execute the RPC, and direct private-table reads fail. Hosted role grants and the new migration still need staging verification.
- [x] **V8.2.3, V14.2.3 — field selection.** `tests/workflow.test.js` rejects unknown share fields by omission. `scripts/smoke.mjs` verifies an empty initial selection and the exact action and owner copied through a stubbed clipboard. The original DM, notes, brief, date and IDs are absent from that copy. Users can still include sensitive text in the action itself. Review the preview before copying.
- [x] **V10.2.1, V10.2.3 — Slack authorization.** OAuth, workspace and release tests check one-use state, expiry, wrong actor and tenant, constrained scopes, invalid grants and duplicate mappings. Signed fixtures cover altered and expired requests, retry suppression and disabled routing. No live consent or distribution test was run.
- [x] **V11.3.3 — bot token integrity.** `tests/oauth.test.js` exercises AES-GCM and rejects decryption with a different tenant or team. This check concerns bot tokens only.
- [x] **V3.4.2 — admin origin.** The OAuth fixture rejects an unrelated origin. The browser smoke applies the configured Vercel headers to a local Vite bundle. Production response headers and cross-origin behavior still need validation.
- [x] **V2.2.1 — follow-up input.** Unit tests reject blank actions, unknown owners, invalid calendar dates and attempts to carry a completed task or move backwards. The Chromium test checks a manual command without the save prefix cannot proceed.
- [x] **V16.2.5 — activity data minimization.** Database triggers record company ID, event kind and database timestamp for Slack connection, disconnect request, disconnection, invitations, cancellations, suspension and restoration. The owner RPC returns only kind and timestamp for the last 15 events. The UI activity limit does not delete older events. No email, code, token, message, notes, or manager link history enters these rows.
- [x] **V13.3.2, V15.1.2 — repository checks.** Gitleaks 8.24.3 scanned the available Git history and staged snapshot with full redaction. OSV-Scanner 2.2.2 found no reported issues in 82 packages from the npm lock using the locally downloaded npm advisory database. These checks cover known signatures and indexed advisories only.

### Additional local evidence from 2026-12-12

- [x] **V2.2.2** Chromium writes run through the migrated `save_dashboard` function and SQL trigger in PGlite. Negative tests reject invalid owners, dates, indices, unknown fields and unsupported routine settings.
- [x] **V6, V7** Synthetic Auth tests gate workspace reads until the second factor is verified. SQL tests cover expired and removed sessions and an enrolled user with insufficient assurance. No hosted enrollment, device recovery or session revocation was attempted.
- [x] **V8.2, V8.4** Only the company owner can list and suspend other members. Tests cover cross-tenant denial, stale invitations, no self-suspension, hidden data, failed suspended writes, removed Slack links and restoration of the original private snapshot.

## Open items

- [ ] **V2.2.2** Verify the validation trigger against supported existing snapshots before hosted rollout. Local SQL tests cover nested fields, types, dates, reference integrity and allowlists. Carry-forward timing is an app workflow rule. An explicit date edit can still move a task earlier.
- [ ] **V3.4.3, V6, V7** Exercise production CSP, sign-in, email confirmation, recovery, session expiry and logout on the approved host. Review MFA, rate limits and email redirects. Browser smoke intercepts Auth and API calls.
- [ ] **V13.3.1, V13.3.4** Review hosted secret access, key backup and rotation. Rehearse recovery before installing customer workspaces.
- [ ] **V15.1.1, V15.2.1** Assign owners and remediation windows. Verify hosted CI, require passing checks and review scanner pins. Add coverage when introducing another dependency ecosystem.
- [ ] **V16.2.1, V16.3.2, V16.3.3** Review requirements for actor attribution, denied operations, protected export, deletion, alerts and infrastructure log redaction. The company activity list records successful transitions only. It is not a comprehensive audit trail.

## Repeat locally

Use Linux x86-64, Node 24, Git, curl, tar, sha256sum and Chromium. Run from the repository root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run smoke
npm run smoke:pilot
npm run smoke:work
npm run smoke:sample
bash scripts/security.sh secrets
bash scripts/security.sh dependencies
```

Use `CHROME_PATH` to override `/usr/bin/chromium`. The smoke test builds with fixture settings, simulates signed Slack requests, intercepts browser traffic, and stubs clipboard writes. It exercises owner and manager views at 1280 and 360 pixels. Both smoke and SQL tests apply migrations in memory. Slack, Supabase Auth and browser administration responses use fixtures. Neither needs live account credentials.

The secret check scans all locally available Git refs and a copy of the Git index. Stage intended changes first. Untracked files and unstaged edits are outside that snapshot. The wrapper suppresses all scanner output on secret failures. Investigate privately with the pinned CLI and `--redact=100`. Never paste findings into CI or issues. Treat confirmed exposures as requiring revocation and replacement.

The dependency check verifies the pinned binary digest and downloads the public npm advisory database in a temporary directory using a synthetic lock. Only then does it process the actual lockfile with `--offline`. The install step checks package.json and lockfile consistency. Review affected versions locally, update the lock and rerun checks. Database download or scanner errors block the job.

[Defensive CI](.github/workflows/defensive-checks.yml) runs on pull requests, main pushes, weekly and by manual dispatch. It uses read-only contents access, SHA-pinned actions and no persisted checkout credentials, repository secrets, external scan uploads or report artifacts. Run the workflow on an approved repository push before treating hosted execution as verified.
