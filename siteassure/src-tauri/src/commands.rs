//! Tauri command surface — the seam between the React/MUI front end and the Rust core.
//! Mirrors src/lib/api.ts. JSON contract is camelCase (serde rename_all).
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::Manager;
use wisper_core::{compiled_gpu_backend, ensure_model_available, transcribe_file, ComputeBackend};

use crate::mic::{MicRecorder, MicRecordingStatus};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub text: String,
    pub segments: Vec<TranscriptSegment>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRecord {
    pub kind: String,
    pub site: Option<String>,
    pub trade_naics: Option<String>,
    pub transcript: String,
    pub narrative: String,
    pub fields_json: String,
    pub flags_json: String,
    pub audio_path: Option<String>, // retained source WAV (hashed into the chain on save)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordWithHistory {
    pub id: String,
    pub kind: String,
    pub created_at: String,
    pub created_by: String,
    pub current_version: i64,
    pub versions: Vec<serde_json::Value>,
    pub audit_verified: bool,
    // Soft-delete: voided records stay in the audit chain but are hidden from Home/Dashboard.
    pub voided: bool,
    pub voided_at: Option<String>,
    pub voided_by: Option<String>,
    pub voided_reason: Option<String>,
}

/// Audit tab: chain-verified flag + head anchor summary (src-tauri/src/audit.rs audit_head).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditStatus {
    pub verified: bool,
    pub count: i64,
    pub last_hash: String,
    pub updated_at: String,
}

/// Models live under the app data dir (staged per machine — see README; gitignored).
fn models_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("models"))
}

/// Retained WAVs live under the app data dir /audio (written by stop_recording).
fn audio_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("audio"))
}

/// Reject any audio path the webview hands us that isn't a real `.wav` inside our own audio dir —
/// stops an injected path from turning transcribe/read_audio_file into an arbitrary local file read.
fn validate_audio_path(app: &tauri::AppHandle, path: &str) -> Result<std::path::PathBuf, String> {
    let p = Path::new(path);
    if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("wav")) != Some(true) {
        return Err("only .wav audio is allowed".into());
    }
    if !p.is_file() {
        return Err(format!("audio file not found: {path}"));
    }
    let dir = audio_dir(app)?;
    std::fs::create_dir_all(&dir).ok();
    let canon_dir = std::fs::canonicalize(&dir).map_err(|e| e.to_string())?;
    let canon = std::fs::canonicalize(p).map_err(|e| e.to_string())?;
    if !canon.starts_with(&canon_dir) {
        return Err("audio path is outside the app audio directory".into());
    }
    Ok(canon)
}

/// 02 Voice capture: whisper.cpp fully on-device (offline). GPU-first → CPU fallback comes from
/// wisper-core's `transcribe_with_engine`. Sync command so the blocking inference runs off the UI thread.
#[tauri::command]
pub fn transcribe(app: tauri::AppHandle, audio_path: String) -> Result<Transcript, String> {
    // SEC-003 + audio-path restriction: only our own .wav files under app_data/audio.
    let path = validate_audio_path(&app, &audio_path)?;

    let model = ensure_model_available(&models_dir(&app)?, None, |_| {})
        .map_err(|e| e.to_string())?;
    // Request GPU when a GPU backend is compiled in; transcribe_with_engine falls back to CPU on error.
    let backend = if compiled_gpu_backend().is_some() {
        ComputeBackend::Gpu
    } else {
        ComputeBackend::Cpu
    };

    let segments = transcribe_file(&model, &path, backend).map_err(|e| e.to_string())?;

    let text = segments
        .iter()
        .map(|s| s.text.trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ");

    Ok(Transcript {
        text,
        segments: segments
            .into_iter()
            .map(|s| TranscriptSegment {
                start_ms: s.start_ms.max(0) as u64,
                end_ms: s.end_ms.max(0) as u64,
                text: s.text,
            })
            .collect(),
    })
}

/// 02 Start mic capture (cpal). Held in app state until stopped.
#[tauri::command]
pub fn start_recording(state: tauri::State<'_, crate::AppState>) -> Result<(), String> {
    let mut slot = state.recorder.lock().map_err(|e| e.to_string())?;
    if slot.is_some() {
        return Err("already recording".into());
    }
    *slot = Some(MicRecorder::start()?);
    Ok(())
}

/// 02 Live capture status (peak / duration / device) for the waveform + timer.
#[tauri::command]
pub fn recording_status(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Option<MicRecordingStatus>, String> {
    Ok(state
        .recorder
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .map(|r| r.status()))
}

/// 02 Stop capture, write the WAV under app data /audio, return its path.
/// The WAV is the retained tamper-proof backup (Phase 3b: hash it into the audit chain).
#[tauri::command]
pub fn stop_recording(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
) -> Result<String, String> {
    let recorder = state
        .recorder
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or_else(|| "not recording".to_string())?;

    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("audio");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let out = dir.join(format!("{}.wav", uuid::Uuid::new_v4()));

    let result = recorder.stop(&out)?;
    Ok(result.path.to_string_lossy().into_owned())
}

/// 02/03 Playback: read a retained WAV as hex so the webview can play it via a blob URL (blob: is
/// already allowed by the CSP, so no asset-protocol config needed). Path must be an existing file;
/// size-capped to keep the IPC payload sane (a demo-length clip is a few MB).
#[tauri::command]
pub fn read_audio_file(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let p = validate_audio_path(&app, &path)?;
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    if bytes.len() > 50 * 1024 * 1024 {
        return Err("audio file too large to play back".into());
    }
    Ok(hex::encode(bytes))
}

// ── Records + audit (Phase 2). amend_record lands in Phase 5. ───────────────────────────────

/// 03 Confirm & save: persist a new record (version 1) + write the 'create' audit entry.
#[tauri::command]
pub fn save_record(db: tauri::State<'_, crate::db::Db>, rec: NewRecord) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    crate::db::save_record(&conn, &db.key, &rec, &now)
}

/// 05 Amend: new version (prior preserved) + 'amend' audit entry. Reason required.
#[tauri::command]
pub fn amend_record(
    db: tauri::State<'_, crate::db::Db>,
    id: String,
    changes: serde_json::Value,
    reason: String,
) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    crate::db::amend_record(&conn, &db.key, &id, &changes, &reason, &now)
}

/// 05 Record view: full record + version history + audit-verify result.
#[tauri::command]
pub fn get_record(db: tauri::State<'_, crate::db::Db>, id: String) -> Result<RecordWithHistory, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::db::get_record(&conn, &db.key, &id)
}

/// 05 Delete (soft): void a record. Nothing is ever hard-deleted — the record and its full
/// version history stay in the database and the audit chain; list_records/get_record just
/// flag it as `voided` so the frontend can hide it from Home/Dashboard. Reason required.
#[tauri::command]
pub fn void_record(db: tauri::State<'_, crate::db::Db>, id: String, reason: String) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    crate::db::void_record(&conn, &id, &reason, &now)
}

/// 04 Resolve a flag with proof: mark one flag resolved with a note + timestamp, appended to the
/// audit chain (action 'flag_resolve') as a new version. The prior version stays open — provable.
#[tauri::command]
pub fn resolve_flag(
    db: tauri::State<'_, crate::db::Db>,
    id: String,
    flag_code: String,
    note: String,
) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    crate::db::resolve_flag(&conn, &id, &flag_code, &note, &now)
}

/// 06 Dashboard readiness: open (unresolved) flag counts grouped by site, most first.
#[tauri::command]
pub fn open_flags_by_site(db: tauri::State<'_, crate::db::Db>) -> Result<Vec<serde_json::Value>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::db::open_flags_by_site(&conn)
}

/// 01 Home / Records list.
#[tauri::command]
pub fn list_records(db: tauri::State<'_, crate::db::Db>) -> Result<Vec<serde_json::Value>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::db::list_records(&conn)
}

/// 04 Safety flags: deterministic, offline scan over the narrative + OSHA trade context.
#[tauri::command]
pub fn scan_flags(narrative: String, trade_naics: Option<String>) -> Vec<crate::flags::Flag> {
    crate::flags::scan(&narrative, trade_naics.as_deref())
}

/// Audit tab: chain-verified status + head anchor summary (count/lastHash/updatedAt).
#[tauri::command]
pub fn audit_status(db: tauri::State<'_, crate::db::Db>) -> Result<AuditStatus, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::db::audit_status(&conn)
}

/// Audit tab: recent chain entries, newest first. `limit` defaults to 50 if not supplied.
#[tauri::command]
pub fn list_audit_log(
    db: tauri::State<'_, crate::db::Db>,
    limit: Option<i64>,
) -> Result<Vec<crate::audit::AuditEntry>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    crate::db::list_audit_log(&conn, limit.unwrap_or(50))
}
