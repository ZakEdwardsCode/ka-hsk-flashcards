"use client";

import { useState } from "react";
import { Check, Download, EllipsisVertical, Plus, Share, Smartphone, X } from "lucide-react";

import { Sheet } from "@/components/Sheet";
import { cn } from "@/lib/cn";
import { useInstall } from "@/lib/useInstall";

import styles from "./InstallGuide.module.css";

/**
 * A small "Install" pill for the Today header, plus the home-screen guide it
 * opens. It hides itself once Kǎ is already running as an installed app.
 */
export function InstallGuide() {
  const install = useInstall();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!install.ready || install.standalone || done) return null;

  const startInstall = async () => {
    if (busy) return;
    setBusy(true);
    const accepted = await install.promptInstall();
    setBusy(false);
    if (accepted) {
      setDone(true);
      setOpen(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={cn(styles.pill, "pressable")}
        onClick={() => setOpen(true)}
        aria-label="Add Kǎ to your Home Screen"
        aria-haspopup="dialog"
      >
        <Download size={12} strokeWidth={2.6} aria-hidden="true" />
        <span>Install</span>
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        labelledBy="install-title"
        panelClassName={styles.panel}
      >
        <div className={styles.sheetHead}>
          <div>
            <span className={styles.eyebrow}>Home screen app</span>
            <h2 id="install-title" className={styles.title}>
              Kǎ as an app
            </h2>
          </div>
          <button
            type="button"
            className={styles.close}
            onClick={() => setOpen(false)}
            aria-label="Close install guide"
          >
            <X size={16} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>

        <p className={styles.lede}>
          Add Kǎ to your Home Screen. It opens full screen with its own icon, and returns to
          your next card each time.
        </p>

        {install.ios ? (
          <ol className={styles.steps}>
            <li className={styles.step}>
              <span className={styles.stepIcon} aria-hidden="true">
                <Share size={15} strokeWidth={2.4} />
              </span>
              <span className={styles.stepText}>
                <strong className={styles.stepTitle}>Open this page in Safari, then tap Share</strong>
                <span className={styles.stepSub}>The Share button sits in the toolbar.</span>
              </span>
            </li>
            <li className={styles.step}>
              <span className={styles.stepIcon} aria-hidden="true">
                <Plus size={16} strokeWidth={2.5} />
              </span>
              <span className={styles.stepText}>
                <strong className={styles.stepTitle}>Tap “Add to Home Screen”</strong>
                <span className={styles.stepSub}>Scroll down the share sheet if you do not see it.</span>
              </span>
            </li>
            <li className={styles.step}>
              <span className={styles.stepIcon} aria-hidden="true">
                <Check size={16} strokeWidth={2.7} />
              </span>
              <span className={styles.stepText}>
                <strong className={styles.stepTitle}>Tap “Add”</strong>
                <span className={styles.stepSub}>The Kǎ icon appears on your Home Screen.</span>
              </span>
            </li>
          </ol>
        ) : install.canPrompt ? (
          <>
            <button
              type="button"
              className={cn("btn-primary", styles.installBtn)}
              onClick={() => void startInstall()}
              disabled={busy}
            >
              <Download size={17} strokeWidth={2.5} aria-hidden="true" />
              <span>{busy ? "Opening installer…" : "Install Kǎ"}</span>
            </button>
            <p className={styles.promptHint}>
              Or open your browser menu and choose <strong>Install app</strong>.
            </p>
          </>
        ) : (
          <ol className={styles.steps}>
            <li className={styles.step}>
              <span className={styles.stepIcon} aria-hidden="true">
                <EllipsisVertical size={16} strokeWidth={2.5} />
              </span>
              <span className={styles.stepText}>
                <strong className={styles.stepTitle}>Open your browser menu</strong>
                <span className={styles.stepSub}>
                  In Chrome or Edge, tap the three dots in the toolbar.
                </span>
              </span>
            </li>
            <li className={styles.step}>
              <span className={styles.stepIcon} aria-hidden="true">
                <Plus size={16} strokeWidth={2.5} />
              </span>
              <span className={styles.stepText}>
                <strong className={styles.stepTitle}>Choose “Install app”</strong>
                <span className={styles.stepSub}>
                  It may be called “Add to Home Screen”. On a Mac, Safari uses File → Add to Dock.
                </span>
              </span>
            </li>
          </ol>
        )}

        {install.ios ? (
          <p className={styles.note}>
            <Smartphone size={13} strokeWidth={2.2} aria-hidden="true" />
            <span>
              The Home Screen app keeps its own card progress, separate from Safari. Install
              first, then keep learning in the app.
            </span>
          </p>
        ) : null}
      </Sheet>
    </>
  );
}
