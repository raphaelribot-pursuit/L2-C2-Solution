# SiteAssure

Offline, voice-first field documentation with a tamper-evident audit trail, for the skilled
trades & construction. **Speak it. Flag it. Prove it.**

A foreman speaks the daily log / JHA / inspection / incident note; the app transcribes it
**on-device** (whisper.cpp, no cloud STT), structures it, flags likely safety gaps against real
OSHA enforcement patterns, and stores it as an amendable, fully audited record — **no signal
required**. Validated running end-to-end in airplane mode on Windows + macOS.

**Repo:** [L2-C2-Solution](https://github.com/raphaelribot-pursuit/L2-C2-Solution) ·
**Built by** Aisling Leiva-Davila ([@aislingld-pursuit](https://github.com/aislingld-pursuit)) ·
Raphael Ribot ([@raphaelribot-pursuit](https://github.com/raphaelribot-pursuit)).

## Install

Download from **[Releases](https://github.com/raphaelribot-pursuit/L2-C2-Solution/releases)**. Pick by hardware:

| Your machine | Download |
|---|---|
| **Windows + NVIDIA GPU** (fastest) | `SiteAssure-Windows-NVIDIA-CUDA-x64-setup.exe` |
| **Windows + AMD/Intel GPU** | `SiteAssure-Windows-Vulkan-x64-setup.exe` |
| **Windows, no GPU / fallback** | `SiteAssure-Windows-CPU-x64-setup.exe` |
| **Mac (Apple Silicon)** | `SiteAssure-macOS-AppleSilicon.dmg` (Metal) |

- **Stable** releases are tagged `siteassure-v*` and marked *Latest*. **Nightly** builds from `master`
  land in the rolling `siteassure-nightly` pre-release.
- **First launch** downloads the voice model (~1.6 GB) + audio tools — needs internet **once**, then
  runs fully offline.
- Unsigned build: on Windows, SmartScreen → *More info → Run anyway*; on macOS, right-click → *Open*
  (or `xattr -cr /Applications/SiteAssure.app`).

## Build from source

```bash
npm install
npm run tauri dev                          # desktop dev
npm run tauri -- build                     # CPU installer (universal)
npm run tauri -- build -- --features gpu-cuda    # NVIDIA (needs CUDA 13.x toolkit)
npm run tauri -- build -- --features gpu-vulkan  # AMD/Intel (needs Vulkan SDK)
```

macOS auto-enables Metal (no feature flag). Prereqs: CMake; Windows needs a GPU SDK only for the
matching GPU feature; macOS needs Xcode CLT. Installers land in `target/release/bundle/{nsis,dmg}/`.

## Architecture — the merge seam

- **Rust / Tauri** owns on-device transcription (whisper.cpp), SQLite, and the append-only
  **hash-chained audit log** (integrity lives here) — `src-tauri/src/` (`main.rs · commands.rs ·
  audit.rs · db.rs · flags.rs · retention.rs`).
- **React + TS + MUI** owns the capture screens + records + dashboard — `src/`.
- The contract between them is `src-tauri/src/commands.rs` ⇄ `src/lib/api.ts` (kept in sync).

```
siteassure/
├─ db/schema.sql        # records + record_versions + hash-chained audit_log
├─ src-tauri/src/       # Rust core (Tauri shell from wisper)
├─ src/                 # React front end (Home · Capture · Confirm · Flags · Record · Dashboard)
├─ scripts/             # patch-vulkan-cmake.ps1 (Windows Vulkan build fix)
├─ data/               # OSHA data spine — pipeline + generated stats
└─ docs/               # PRD, build plan, OSHA methodology
```

## Locked build decisions

- **Reviewer/approver roles → v2** (schema carries nullable `status`/`role` hooks; no workflow built).
- **STT:** Whisper Large V3 Turbo primary + `base.en` fallback; GPU-first → CPU.
- **AI cleanup is deterministic + offline** (`src/lib/cleanup.ts`) — no LLM in the core loop; the raw
  transcript is immutable, the Cleaned view sits alongside it.
- **Reuse:** wisper's Tauri/Rust shell + GPU matrix taken wholesale; MeridianEHR's amend UX shape as
  reference only (its mutable store + cloud summary are not ported — the hash chain is SiteAssure's own).

## CI / releases

Every PR runs GitHub Actions (`.github/workflows/`): build · lint · test · smoke · security must be
green. Installers are built by the reusable `_build-installers.yml` (Windows CPU/Vulkan/CUDA + macOS),
published on tag (stable) or nightly.
