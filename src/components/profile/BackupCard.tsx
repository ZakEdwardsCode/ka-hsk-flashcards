"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  CircleCheck,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  KeyRound,
  LoaderCircle,
  X,
} from "lucide-react";

import { useKa } from "@/components/providers/KaProvider";
import { Sheet } from "@/components/Sheet";
import { cn } from "@/lib/cn";
import { vibrate } from "@/lib/haptics";
import type { BackupRestoreError, BackupStatus } from "@/lib/types";

import styles from "./BackupCard.module.css";

type BackupCardProps = {
  /** Current time (updated each minute by the You tab). */
  now: number;
};

const ERROR_TEXT: Record<BackupRestoreError, string> = {
  invalid_code: "That code is not valid. Check the letters and numbers.",
  not_found: "No backup was found for that code.",
  not_configured: "Backup is not available on this copy of the app.",
  failed: "Could not reach the backup. Check your connection and try again.",
};

function statusLabel(status: BackupStatus, lastBackedUpAt: number | null, now: number): string {
  if (status === "saving") return "Saving…";
  if (status === "error") return "Not saved yet — will retry";
  if (status === "saved") {
    if (!lastBackedUpAt) return "Saved to cloud";
    const diff = Math.max(0, now - lastBackedUpAt);
    if (diff < 60_000) return "Saved just now";
    const minutes = Math.floor(diff / 60_000);
    if (minutes < 60) return `Saved ${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `Saved ${hours} h ago`;
    return `Saved ${Math.floor(hours / 24)} d ago`;
  }
  return "Backup is on";
}

function statusIcon(status: BackupStatus) {
  if (status === "saving") {
    return <LoaderCircle size={14} strokeWidth={2.2} className={styles.spin} aria-hidden="true" />;
  }
  if (status === "error") {
    return <CloudOff size={14} strokeWidth={2.2} aria-hidden="true" />;
  }
  if (status === "saved") {
    return <CircleCheck size={14} strokeWidth={2.4} aria-hidden="true" />;
  }
  return <Cloud size={14} strokeWidth={2.2} aria-hidden="true" />;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* Fall through to the older copy path. */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Cloud backup card for the You tab: shows the recovery code, the automatic
 * save status and a restore sheet for moving progress to a new icon or phone.
 */
export function BackupCard({ now }: BackupCardProps) {
  const { state, backup, restoreBackup } = useKa();
  const hapticsOn = state.settings.haptics;

  const [copied, setCopied] = useState(false);
  const [copyHint, setCopyHint] = useState(false);
  const [restored, setRestored] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const restoredTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (restoredTimerRef.current !== null) window.clearTimeout(restoredTimerRef.current);
    };
  }, []);

  const closeSheet = useCallback(() => {
    if (pending) return;
    setSheetOpen(false);
    setSheetError(null);
    setCodeInput("");
  }, [pending]);

  if (backup.status === "unavailable" || !backup.code) return null;

  const code = backup.code;
  const label = statusLabel(backup.status, backup.lastBackedUpAt, now);

  async function handleCopy() {
    if (hapticsOn) vibrate("tap", true);
    const ok = await copyText(code);
    setCopyHint(!ok);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1800);
    }
  }

  function openSheet() {
    if (hapticsOn) vibrate("tap", true);
    setSheetError(null);
    setCodeInput("");
    setSheetOpen(true);
  }

  async function handleRestore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (hapticsOn) vibrate("tap", true);
    setPending(true);
    setSheetError(null);
    try {
      const result = await restoreBackup(codeInput);
      if (!result.ok) {
        if (hapticsOn) vibrate("retry", true);
        setSheetError(ERROR_TEXT[result.error]);
        return;
      }
      setSheetOpen(false);
      setCodeInput("");
      setRestored(true);
      if (restoredTimerRef.current !== null) window.clearTimeout(restoredTimerRef.current);
      restoredTimerRef.current = window.setTimeout(() => {
        restoredTimerRef.current = null;
        setRestored(false);
      }, 4500);
    } catch {
      setSheetError(ERROR_TEXT.failed);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <section className={styles.card} aria-labelledby="backup-title">
        <div className={styles.top}>
          <span className={styles.icon} aria-hidden="true">
            <CloudUpload size={18} strokeWidth={2.2} />
          </span>
          <div className={styles.headText}>
            <p className={styles.kicker}>Cloud backup</p>
            <h2 id="backup-title" className={styles.title}>
              Never lose your progress
            </h2>
          </div>
        </div>

        <div className={styles.codeRow}>
          <code className={styles.code} aria-label={`Backup code ${code}`}>
            {code}
          </code>
          <button
            type="button"
            className={cn(styles.copyBtn, copied && styles.copyBtnDone)}
            onClick={() => void handleCopy()}
            aria-label="Copy backup code"
          >
            {copied ? (
              <Check size={14} strokeWidth={2.6} aria-hidden="true" />
            ) : (
              <Copy size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>

        <p className={styles.help}>
          Keep this code somewhere safe. On a new icon or phone, tap Restore progress and
          enter it to get your cards, streak and stats back.
          {copyHint ? " Press and hold the code to copy it." : ""}
        </p>

        {restored ? (
          <p className={styles.restored} role="status">
            Progress restored.
          </p>
        ) : null}

        <div className={styles.foot}>
          <span
            className={cn(
              styles.status,
              backup.status === "saving" && styles.statusMuted,
              backup.status === "idle" && styles.statusMuted,
              backup.status === "error" && styles.statusError,
            )}
            role="status"
            aria-live="polite"
          >
            {statusIcon(backup.status)}
            <span>{label}</span>
          </span>
          <button
            type="button"
            className={styles.restoreBtn}
            onClick={openSheet}
            aria-label="Restore progress from a backup code"
          >
            <KeyRound size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>Restore progress</span>
          </button>
        </div>
      </section>

      <Sheet
        open={sheetOpen}
        onClose={closeSheet}
        labelledBy="restore-title"
        panelClassName={styles.sheet}
      >
        <button
          type="button"
          className={styles.sheetClose}
          onClick={closeSheet}
          aria-label="Close restore dialog"
        >
          <X size={17} strokeWidth={2.3} aria-hidden="true" />
        </button>
        <form className={styles.sheetBody} onSubmit={(event) => void handleRestore(event)}>
          <span className={styles.sheetIcon} aria-hidden="true">
            <KeyRound size={22} strokeWidth={2.1} />
          </span>
          <h2 id="restore-title" className={styles.sheetTitle}>
            Restore progress
          </h2>
          <p className={styles.sheetText}>
            Enter the backup code from your other icon or phone. This replaces the cards,
            streak and stats on this device.
          </p>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>Backup code</span>
            <input
              className={styles.input}
              type="text"
              value={codeInput}
              onChange={(event) => {
                setCodeInput(event.target.value.toUpperCase().slice(0, 20));
                setSheetError(null);
              }}
              placeholder="KA-XXXX-XXXX-XXXX"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              maxLength={20}
              disabled={pending}
              autoFocus
            />
          </label>

          {sheetError ? (
            <p className={styles.formError} role="alert">
              {sheetError}
            </p>
          ) : null}

          <div className={styles.sheetActions}>
            <button
              type="submit"
              className={cn("btn-primary", styles.sheetPrimary)}
              disabled={pending}
              aria-busy={pending}
            >
              {pending ? (
                <LoaderCircle size={16} className={styles.spin} aria-hidden="true" />
              ) : null}
              <span>{pending ? "Restoring…" : "Restore progress"}</span>
            </button>
            <button
              type="button"
              className={styles.sheetCancel}
              onClick={closeSheet}
              disabled={pending}
            >
              Cancel
            </button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
