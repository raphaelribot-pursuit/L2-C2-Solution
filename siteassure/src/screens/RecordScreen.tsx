// 05 Record & audit history — audit verified banner, version timeline, before/after diff,
// amend with required reason. No imports from theme.ts (safe against old/new theme mismatch).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogContentText, DialogTitle, Divider, Paper, Stack, TextField, Typography,
} from "@mui/material";
import VerifiedIcon from "@mui/icons-material/Verified";
import GppMaybeIcon from "@mui/icons-material/GppMaybe";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import BlockRoundedIcon from "@mui/icons-material/BlockRounded";
import FiberManualRecordRoundedIcon from "@mui/icons-material/FiberManualRecordRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import ScreenShell, { type NavTab } from "../components/ScreenShell";
import { getRecord, amendRecord, voidRecord, resolveFlag, startRecording, stopRecording, transcribe, readAudioHex } from "../lib/api";
import { diffText } from "../lib/diff";
import type { RecordWithHistory, SafetyFlag } from "../lib/types";

// Inline so this file works with either the old or new theme.ts
const MONO = "'IBM Plex Mono', 'Roboto Mono', ui-monospace, monospace";
const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>);

export default function RecordScreen({ id, onHome, onNav }: { id: string; onHome: () => void; onNav: (tab: NavTab) => void }) {
  const [rec, setRec]         = useState<RecordWithHistory | undefined>(undefined);
  const [err, setErr]         = useState<string | undefined>(undefined);
  const [reason, setReason]   = useState("");
  const [narrative, setNarrative] = useState("");
  const [amending, setAmending]   = useState(false);

  // Void (soft-delete) flow — confirmation dialog with a required reason. Nothing is
  // ever hard-deleted; the record stays in the audit chain and is just hidden from
  // Home/Dashboard views.
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason]         = useState("");
  const [voiding, setVoiding]               = useState(false);
  const [voidErr, setVoidErr]               = useState<string | undefined>(undefined);

  // Resolve-with-proof flow — pick a flag, add a note (typed or voice), append it to the chain.
  const [resolveTarget, setResolveTarget] = useState<SafetyFlag | null>(null);
  const [resolveNote, setResolveNote]     = useState("");
  const [resolving, setResolving]         = useState(false);
  const [resolveErr, setResolveErr]       = useState<string | undefined>(undefined);
  const [recordingNote, setRecordingNote] = useState(false);

  const load = () => {
    if (!id) return;
    getRecord(id)
      .then((r) => {
        setRec(r);
        const last = r.versions[r.versions.length - 1];
        setNarrative(last?.narrative ?? "");
      })
      .catch((e) => setErr(String(e)));
  };

  useEffect(() => {
    setRec(undefined);
    setErr(undefined);
    load();
  }, [id]);

  const current = rec?.versions[rec.versions.length - 1];

  // Diff the live edit against the CURRENT (latest) version — that's the baseline the backend
  // carries forward from on amend. (Was versions[len-2], which mismatched once re-amended.)
  const diff = useMemo(() => {
    if (!current) return [];
    return diffText(current.narrative ?? "", narrative);
  }, [current?.narrative, narrative]);

  const amend = async () => {
    if (!reason.trim()) { setErr("A reason is required to amend."); return; }
    setAmending(true);
    setErr(undefined);
    try {
      await amendRecord(id, { narrative }, reason);
      setReason("");
      load();
    } catch (e) {
      setErr(String(e));
    } finally {
      setAmending(false);
    }
  };

  const handleVoid = async () => {
    if (!voidReason.trim()) { setVoidErr("A reason is required to delete a record."); return; }
    setVoiding(true);
    setVoidErr(undefined);
    try {
      await voidRecord(id, voidReason);
      setVoidDialogOpen(false);
      setVoidReason("");
      load(); // re-fetch so the voided banner shows immediately
    } catch (e) {
      setVoidErr(String(e));
    } finally {
      setVoiding(false);
    }
  };

  // Flags on the current version (stored as a plain JSON string in flagsJson).
  const flags: SafetyFlag[] = useMemo(() => {
    const raw = (current as unknown as { flagsJson?: string })?.flagsJson;
    if (!raw) return [];
    try { return JSON.parse(raw) as SafetyFlag[]; } catch { return []; }
  }, [current]);

  // Original recording — playback of the retained WAV (from v1). readAudioHex -> blob URL (CSP-safe).
  const originalAudioPath = rec?.versions.find((v) => v.audioPath)?.audioPath;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useRef<string | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const [audioErr, setAudioErr] = useState(false);
  useEffect(() => () => { if (audioUrl.current) URL.revokeObjectURL(audioUrl.current); }, []);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!originalAudioPath || !el) return;
    setAudioErr(false);
    try {
      if (!audioUrl.current) {
        const hexStr = await readAudioHex(originalAudioPath);
        const bytes = new Uint8Array(hexStr.length / 2);
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
        audioUrl.current = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        el.src = audioUrl.current;
      }
      if (playing) { el.pause(); setPlaying(false); }
      else { await el.play(); setPlaying(true); }
    } catch {
      setPlaying(false);
      setAudioErr(true); // e.g. purged by the retention window
    }
  };

  const doResolve = async () => {
    if (!resolveTarget) return;
    if (!resolveNote.trim()) { setResolveErr("A note is required to resolve a flag."); return; }
    setResolving(true);
    setResolveErr(undefined);
    try {
      await resolveFlag(id, resolveTarget.code, resolveNote);
      setResolveTarget(null);
      setResolveNote("");
      load(); // re-fetch so the resolved flag + new version show immediately
    } catch (e) {
      setResolveErr(String(e));
    } finally {
      setResolving(false);
    }
  };

  // Optional: dictate the resolution note. Reuses the same mic + on-device transcribe pipeline.
  const toggleVoiceNote = async () => {
    setResolveErr(undefined);
    try {
      if (!recordingNote) {
        await startRecording();
        setRecordingNote(true);
      } else {
        const wav = await stopRecording();
        setRecordingNote(false);
        const t = await transcribe(wav);
        setResolveNote((n) => (n ? `${n} ${t.text}` : t.text));
      }
    } catch (e) {
      setRecordingNote(false);
      setResolveErr(String(e));
    }
  };

  const homeBtn = (
    <Button
      variant="outlined"
      onClick={onHome}
      sx={{ color: "common.white", borderColor: "rgba(255,255,255,0.2)" }}
    >
      Home
    </Button>
  );

  // ── Loading / error state ──────────────────────────────────────────────────
  if (!rec) {
    return (
      <ScreenShell
        title="Record"
        subtitle="Loading the latest audit trail."
        eyebrow="Audit review"
        action={homeBtn}
        active="records"
        onNav={onNav}
      >
        <Stack alignItems="center" justifyContent="center" spacing={2} sx={{ py: 8 }}>
          {err ? (
            <>
              <GppMaybeIcon color="error" sx={{ fontSize: 40 }} />
              <Typography color="error">{err}</Typography>
              <Button variant="outlined" onClick={onHome}>Go home</Button>
            </>
          ) : (
            <>
              <CircularProgress color="secondary" />
              <Typography color="text.secondary" variant="body2">
                Loading record…
              </Typography>
            </>
          )}
        </Stack>
      </ScreenShell>
    );
  }

  // ── Record loaded ──────────────────────────────────────────────────────────
  // Guard: kind may be missing from the top-level object if the Rust db layer
  // returns it only inside versions[]. Fall back through versions[0] or 'record'.
  const kind: string =
    rec.kind ??
    (rec.versions[0] as any)?.kind ??
    (rec.versions[0] as any)?.fields?.kind ??
    'record';
  // Human label for the record kind — capitalized, "JHA" kept upper (was rendering "daily log").
  const KIND_LABEL: Record<string, string> = { daily_log: "Daily log", jha: "JHA", inspection: "Inspection", incident: "Incident" };
  const kindLabel = KIND_LABEL[kind] ?? kind.replace(/_/g, " ");
  const amended = (rec.versions?.length ?? 0) > 1;

  return (
    <ScreenShell
      title={kindLabel}
      subtitle="Evidence trail, version history, and amendment workflow."
      eyebrow="Audit review"
      action={homeBtn}
      active="records"
      onNav={onNav}
    >
      <Stack spacing={3} sx={{ pb: 2 }}>

        {/* ── Header: kind + amended chip + audit-verified banner ── */}
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, borderColor: "divider" }}>
          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ xs: "flex-start", sm: "center" }} spacing={1.5}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="h5">{kindLabel}</Typography>
                {amended && (
                  <Chip
                    size="small"
                    label="Amended"
                    sx={{ bgcolor: "rgba(92,141,178,0.18)", color: "primary.main", fontWeight: 700 }}
                  />
                )}
                {rec.voided && (
                  <Chip
                    size="small"
                    icon={<BlockRoundedIcon sx={{ fontSize: "14px !important" }} />}
                    label="Deleted"
                    sx={{ bgcolor: "rgba(224,89,74,0.18)", color: "error.main", fontWeight: 700 }}
                  />
                )}
              </Stack>
              <Typography
                variant="caption"
                sx={{ fontFamily: MONO, color: "text.secondary", mt: 0.5, display: "block" }}
              >
                Filed {new Date(rec.versions[0]?.createdAt ?? Date.now()).toLocaleString()}
                {rec.versions[0]?.author ? ` · ${rec.versions[0].author}` : ""}
              </Typography>
            </Box>
          </Stack>

          <Paper
            variant="outlined"
            sx={{
              mt: 2, p: 1.5, borderRadius: 2,
              bgcolor: rec.auditVerified ? "rgba(45,170,90,0.10)" : "rgba(224,89,74,0.10)",
              borderColor: rec.auditVerified ? "rgba(45,170,90,0.4)" : "rgba(224,89,74,0.4)",
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              {rec.auditVerified
                ? <VerifiedIcon color="success" fontSize="small" />
                : <GppMaybeIcon color="error" fontSize="small" />}
              <Typography
                variant="body2"
                sx={{ fontWeight: 700, color: rec.auditVerified ? "success.main" : "error.main" }}
              >
                {rec.auditVerified
                  ? "Audit verified — no tampering detected"
                  : "Tampering detected"}
              </Typography>
            </Stack>
          </Paper>

          {/* Original recording — playback of the retained WAV (the tamper-proof backup). */}
          {originalAudioPath && (
            <Stack direction="row" alignItems="center" spacing={0.75} onClick={togglePlay} sx={{ mt: 1.5, cursor: "pointer", color: audioErr ? "text.secondary" : "primary.main" }}>
              {playing ? <PauseRoundedIcon fontSize="small" /> : <PlayArrowRoundedIcon fontSize="small" />}
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {audioErr ? "Original audio no longer retained" : playing ? "Playing… tap to pause" : "Listen to original audio"}
              </Typography>
              <audio ref={audioRef} onEnded={() => setPlaying(false)} style={{ display: "none" }} />
            </Stack>
          )}
        </Paper>

        {/* ── Version timeline ── */}
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, borderColor: "divider" }}>
          <Typography variant="overline" color="text.secondary">Version history</Typography>
          <Stack sx={{ mt: 2 }}>
            {[...rec.versions].reverse().map((v, idx, arr) => (
              <Stack key={v.version} direction="row" spacing={2}>
                <Stack alignItems="center" sx={{ width: 20 }}>
                  <FiberManualRecordRoundedIcon
                    sx={{ fontSize: 14, color: idx === 0 ? "secondary.main" : "primary.main", mt: 0.4 }}
                  />
                  {idx < arr.length - 1 && (
                    <Box sx={{ width: 1, flex: 1, bgcolor: "divider", minHeight: 32, my: 0.5 }} />
                  )}
                </Stack>
                <Box sx={{ pb: 2.5, flex: 1 }}>
                  <Typography variant="body2" sx={{ fontFamily: MONO, color: "text.secondary" }}>
                    v{v.version} · {new Date(v.createdAt).toLocaleString()}
                    {v.author ? ` · ${v.author}` : ""}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {v.reason
                      ? v.reason
                      : v.version === 1
                      ? "Original record created"
                      : v.narrative}
                  </Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        </Paper>

        {/* ── Safety flags + resolve-with-proof ── */}
        {flags.length > 0 && (
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, borderColor: "divider" }}>
          <Typography variant="overline" color="text.secondary">Safety flags</Typography>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {flags.map((f) => {
              const resolved = f.status === "resolved";
              return (
                <Paper key={f.code} variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: "divider" }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ flex: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="subtitle2">{f.title}</Typography>
                        <Chip
                          size="small"
                          label={f.status}
                          sx={{
                            fontWeight: 700, textTransform: "capitalize",
                            bgcolor: resolved ? "rgba(45,170,90,0.18)" : "rgba(244,164,30,0.18)",
                            color: resolved ? "success.main" : "secondary.main",
                          }}
                        />
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{f.rationale}</Typography>
                      {f.oshaContext && (
                        <Typography variant="caption" sx={{ fontFamily: MONO, color: "text.secondary", display: "block", mt: 0.5 }}>
                          {f.oshaContext}
                        </Typography>
                      )}
                      {resolved && f.resolutionNote && (
                        <Typography variant="body2" sx={{ mt: 1, color: "success.main" }}>
                          ✓ {f.resolutionNote}{f.resolvedAt ? ` · ${new Date(f.resolvedAt).toLocaleString()}` : ""}
                        </Typography>
                      )}
                    </Box>
                    {!rec.voided && !resolved && (
                      <Button
                        size="small"
                        variant="outlined"
                        color="secondary"
                        onClick={() => { setResolveTarget(f); setResolveNote(""); setResolveErr(undefined); }}
                      >
                        Resolve
                      </Button>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        </Paper>
        )}

        {/* ── Voided notice (record is soft-deleted) ── */}
        {rec.voided && (
          <Paper
            variant="outlined"
            sx={{
              p: { xs: 2, md: 2.5 }, borderRadius: 3,
              bgcolor: "rgba(224,89,74,0.08)", borderColor: "rgba(224,89,74,0.35)",
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              <BlockRoundedIcon color="error" fontSize="small" />
              <Typography variant="subtitle2" sx={{ color: "error.main", fontWeight: 700 }}>
                This record was deleted
              </Typography>
            </Stack>
            <Typography variant="body2" sx={{ mt: 1 }}>
              {rec.voidedReason ?? "No reason recorded."}
            </Typography>
            <Typography
              variant="caption"
              sx={{ fontFamily: MONO, color: "text.secondary", mt: 0.5, display: "block" }}
            >
              {rec.voidedAt ? new Date(rec.voidedAt).toLocaleString() : ""}
              {rec.voidedBy ? ` · ${rec.voidedBy}` : ""}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
              It's excluded from Home and the dashboard, but stays in the audit trail — nothing is
              ever permanently removed.
            </Typography>
          </Paper>
        )}

        {/* ── Amend panel — hidden once a record is voided ── */}
        {!rec.voided && (
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, borderColor: "divider" }}>
          <Typography variant="h6">Amend record</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Edit the narrative below, then provide a reason before saving.
          </Typography>
          <Divider sx={{ my: 2 }} />

          {diff.length > 0 && (
            <>
              <Typography variant="subtitle2" gutterBottom>Before / after diff</Typography>
              <Typography
                component="div"
                sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word", mt: 1, mb: 2 }}
              >
                {diff.map((seg, i) => (
                  <Box
                    component="span"
                    key={i}
                    sx={{
                      color:
                        seg.type === "removed" ? "error.main"
                        : seg.type === "added"   ? "success.main"
                        : "text.primary",
                      backgroundColor:
                        seg.type === "removed" ? "rgba(224,89,74,0.14)"
                        : seg.type === "added"   ? "rgba(45,170,90,0.16)"
                        : "transparent",
                      px: seg.type === "same" ? 0 : 0.4,
                      borderRadius: 0.5,
                    }}
                  >
                    {seg.text}
                  </Box>
                ))}
              </Typography>
            </>
          )}

          <TextField
            label="Narrative"
            multiline
            minRows={3}
            fullWidth
            value={narrative}
            onChange={(e) => setNarrative(e.target.value)}
            sx={{ mb: 2 }}
          />
          <TextField
            label="Reason (required)"
            fullWidth
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {err && (
            <Typography color="error" variant="body2" sx={{ mt: 1 }}>
              {err}
            </Typography>
          )}
          <Button
            variant="contained"
            color="secondary"
            disabled={amending}
            onClick={amend}
            sx={{ mt: 2 }}
          >
            {amending ? "Amending…" : "Save amendment"}
          </Button>
        </Paper>
        )}

        {/* ── Danger zone — delete (soft-delete / void) ── */}
        {!rec.voided && (
        <Paper
          variant="outlined"
          sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3, borderColor: "rgba(224,89,74,0.35)" }}
        >
          <Typography variant="h6" sx={{ color: "error.main" }}>Delete record</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Made this in error? Deleting removes it from your record list and the dashboard, but
            it stays in the audit trail with your reason attached — nothing is ever permanently
            erased.
          </Typography>
          <Button
            variant="outlined"
            color="error"
            startIcon={<DeleteOutlineIcon />}
            onClick={() => setVoidDialogOpen(true)}
            sx={{ mt: 2 }}
          >
            Delete this record
          </Button>
        </Paper>
        )}

        {/* ── Delete confirmation dialog ── */}
        <Dialog open={voidDialogOpen} onClose={() => (!voiding && setVoidDialogOpen(false))} maxWidth="sm" fullWidth>
          <DialogTitle>Delete this record?</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              This record will be removed from Home and the dashboard. It is not permanently
              erased — it stays in the audit trail so there's a record of what happened and why.
              A reason is required.
            </DialogContentText>
            <TextField
              label="Reason (required)"
              fullWidth
              autoFocus
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Duplicate entry, wrong site selected, test recording"
            />
            {voidErr && (
              <Typography color="error" variant="body2" sx={{ mt: 1 }}>
                {voidErr}
              </Typography>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setVoidDialogOpen(false)} disabled={voiding}>
              Cancel
            </Button>
            <Button variant="contained" color="error" onClick={handleVoid} disabled={voiding}>
              {voiding ? "Deleting…" : "Delete record"}
            </Button>
          </DialogActions>
        </Dialog>

        {/* ── Resolve-with-proof dialog ── */}
        <Dialog open={!!resolveTarget} onClose={() => (!resolving && setResolveTarget(null))} maxWidth="sm" fullWidth>
          <DialogTitle>Resolve: {resolveTarget?.title}</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              Record how this hazard was addressed. Your note and a timestamp are appended to the
              audit chain as a new version — the original open flag stays on record, so the
              remediation is provable.
            </DialogContentText>
            <TextField
              label="Resolution note (required)"
              fullWidth
              autoFocus
              multiline
              minRows={2}
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="e.g. Installed guardrail on the north edge; harness inspected."
            />
            {inTauri && (
              <Button size="small" onClick={toggleVoiceNote} color={recordingNote ? "error" : "primary"} sx={{ mt: 1 }}>
                {recordingNote ? "Stop & transcribe" : "🎤 Record voice note"}
              </Button>
            )}
            {resolveErr && (
              <Typography color="error" variant="body2" sx={{ mt: 1 }}>{resolveErr}</Typography>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setResolveTarget(null)} disabled={resolving}>Cancel</Button>
            <Button variant="contained" color="secondary" onClick={doResolve} disabled={resolving || recordingNote}>
              {resolving ? "Resolving…" : "Resolve with proof"}
            </Button>
          </DialogActions>
        </Dialog>

      </Stack>
    </ScreenShell>
  );
}
