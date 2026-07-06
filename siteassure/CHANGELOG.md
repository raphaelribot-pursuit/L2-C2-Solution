# Changelog

All notable changes to SiteAssure. Format based on [Keep a Changelog](https://keepachangelog.com).
Stable releases are tagged `siteassure-v*`; ongoing work ships to the rolling `siteassure-nightly` pre-release.

## [Unreleased] — nightly (`siteassure-nightly`)

Tracked in [`docs/FIXES_ROADMAP.md`](./docs/FIXES_ROADMAP.md). Post-demo code-review fixes land here first.

### Fixed
- **Audit head-anchor now mandatory** for a non-empty chain — deleting the `audit_head` row can no
  longer hide a tail truncation from `verify_db` (task #19).
- **DB writes are transactional** — `save_record` / `amend_record` / `resolve_flag` / `void_record`
  wrap their record + audit writes in one transaction, so a crash mid-write can't desync
  `audit_head.count` and produce a false "tampering detected" (task #22).
- **Records list shows open-flag counts** — `list_records` now returns `openFlagCount` (open flags on
  the current version), so the "N flags" badges render on Home + Records (task #20).
- **Dashboard shows real numbers** — dropped the fabricated "142 records"; shows the real on-device
  count and surfaces a load-error banner instead of silently zeroing (task #21).
- **Empty capture is blocked** — a silent recording (no transcript) no longer advances to save a
  contentless record; the user is prompted to record again (task #26).
- **Audio paths are restricted** — `transcribe` and `read_audio_file` now only accept a real `.wav`
  inside the app's own `app_data/audio` dir (canonicalized), so an injected path can't become an
  arbitrary local file read. `read_audio_file` gained the `AppHandle` needed to know that dir (task #23).
- **WAV hash read is capped** — `save_record` rejects an audio file over 500 MB before reading it to
  hash, so a pathological path can't OOM the process (task #24).
- **Amend diff baseline fixed** — the Before/after preview now diffs against the current (latest)
  version, matching what the backend carries forward; previously it used two versions back and
  mismatched once a record had been re-amended (task #25).
- **Polish (NIT sweep)** — Confirm surfaces an audio-playback error instead of failing silently;
  Dashboard shows real audit integrity (chain-verified) + entry count instead of a hardcoded
  "100%" / "1m 48s", and the "most repeats" callout no longer overclaims "any trade"; corrected
  stale comments that claimed the audit commands weren't wired up (task #27).

All fixes-roadmap items (#19–27) are complete.

## [0.1.4] — 2026-07-05

### Fixed
- **macOS crash on launch** — `dyld: Library not loaded: liblzma.5.dylib`. Statically link liblzma
  (`xz2 = { features = ["static"] }`) so the app carries no external liblzma dependency. Runs on any
  Mac with no Homebrew step.

### Added
- **Labeled multi-installer release** — `Windows-CPU`, `Windows-NVIDIA-CUDA`, `Windows-Vulkan`, `macOS-AppleSilicon`.
- **CI release channels** — reusable builder (`_build-installers.yml`); **stable** on `siteassure-v*` tags,
  **nightly** daily + on-demand (`siteassure-nightly`).
- **Windows Vulkan installer** built in CI via the `ggml-vulkan` CMake patch + space-free ExternalProject root.
- **Windows CUDA installer** built in CI (CUDA 13.2 full toolkit — VS 2026 integration + `crt` headers).

## [0.1.3] — 2026-07-05

### Fixed
- Record view audio playback (original WAV via hex → blob URL); record `kindLabel` mapping.

## [0.1.2] — 2026-07-05

### Fixed
- Audio playback wired in Confirm (`read_audio_file` hex → blob URL; was a dead placeholder).
- CI: ignore `RUSTSEC-2026-0195` (quick-xml, Tauri build-dep — no runtime surface).

## [0.1.1] — 2026-07-05

### Fixed
- Setup hang — `setup_status` checked the Base tier while download fetches Large-v3-Turbo; now keys off
  `!installed.is_empty()`.
- Windows console popup on launch — `#![windows_subsystem = "windows"]`.

## [0.1.0] — 2026-07-04

Initial demo release: offline voice capture → on-device transcription (whisper.cpp) → structure →
OSHA safety flags → amendable, hash-chained audited records. Windows + macOS installers.
Full v2.2 feature set (flags v2.2, resolve-with-proof, per-site open-flags, trade-aware prompting,
WAV retention).
