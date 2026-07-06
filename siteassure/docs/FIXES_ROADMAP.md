# SiteAssure — Fixes Roadmap (post-demo)

> **✅ COMPLETE (2026-07-06)** — all items below (#19–27) fixed on nightly across PRs #27–30.
> See [`CHANGELOG.md`](../CHANGELOG.md) Unreleased.

Source: code review 2026-07-05 (full Rust core + priority React screens). No demo-blocking bug found;
the items below are real bugs + risks surfaced after the app went offline-validated on both machines.

## Release policy (from here on)

- **Stable is frozen at `siteassure-v0.1.4`** — the validated demo build. No new stable tag until a
  batch of fixes is reviewed + validated.
- **All changes land on `master` → the rolling `siteassure-nightly` pre-release** (auto-built:
  Windows CPU / Vulkan / CUDA + macOS). Nightly is where fixes are exercised.
- Cut the next stable (`v0.1.5`) only when this roadmap's P1/P2 set is green on nightly.

## Priorities

Severity: **P1** real bug w/ integrity or security impact · **P2** real bug, should fix · **NIT** polish.

| # | Sev | Area | Item | File | Task |
|---|-----|------|------|------|------|
| 1 | P1 | Audit | Head-anchor check skippable — delete `audit_head` + truncate tail passes `verify_db` | `src-tauri/src/audit.rs:123` | #19 |
| 2 | P2 | Feature | `list_records` omits `openFlagCount` → "N flags" chips never render | `src-tauri/src/db.rs:124` | #20 |
| 3 | P2 | Demo | Dashboard shows fake "142" on empty device; load errors swallowed | `src/screens/DashboardScreen.tsx:45,80` | #21 |
| 4 | P2 | Integrity | Multi-statement writes not transactional → crash mid-write = false "Tampering detected" | `src-tauri/src/audit.rs`, `db.rs` | #22 |
| 5 | P2 | Security | `read_audio_file`/`transcribe` accept arbitrary absolute paths (webview file-read) | `src-tauri/src/commands.rs:72,160` | #23 |
| 6 | P2 | Security | `save_record` hashes WAV with unbounded `fs::read` → OOM | `src-tauri/src/db.rs:74` | #24 |
| 7 | P2 | Correctness | Amend diff uses wrong baseline on already-amended records | `src/screens/RecordScreen.tsx:64` | #25 |
| 8 | P2 | Edge | Empty/silent capture saves a contentless record | `src/screens/CaptureScreen.tsx:60` | #26 |
| 9 | NIT | Polish | Silent audio-play error; hardcoded/misleading Dashboard stats; stale comments | `ConfirmScreen`, `DashboardScreen`, `types.ts`, `AuditScreen` | #27 |

## Confirmed clean (no action)

- **No SQL injection** — every query uses bound params (`?N` / `params![]`).
- **`cleanup.ts` measurement-safe** — fillers are word-boundary anchored; "mm"/"cm"/"ft"/"aluminum" never stripped (covered by `cleanup.test.ts`).
- **Hash chain core sound** — first-row `prev=""`, empty-chain verify, mid-chain edit/removal detection all correct (tests pass). Single `Mutex<Connection>` serializes writers.

## Suggested batch order

1. **#19** (P1, one-line, protects the headline claim) + **#22** (transactions — same files, integrity).
2. **#20, #21, #26** — demo-facing UI truthfulness (flag chips, real numbers, no junk records).
3. **#23, #24** — cheap security hardening.
4. **#25** — amend diff correctness.
5. **#27** — NIT sweep (docs + labels).

Each lands via PR → CI green → nightly. Tick the task (#19–27) as done.
