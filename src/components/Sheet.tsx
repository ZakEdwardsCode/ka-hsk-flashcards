"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";

type SheetProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** id of the heading inside the sheet, for screen readers */
  labelledBy?: string;
  /** Optional class for the panel (padding, sizing). */
  panelClassName?: string;
};

/**
 * Bottom sheet that lives inside the app frame (not the whole viewport), so it
 * covers the dock on desktop and mobile alike. Uses shared global classes.
 */
export function Sheet({ open, onClose, children, labelledBy, panelClassName }: SheetProps) {
  const [mounted, setMounted] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setMounted(true);
    setHost(document.getElementById("ka-frame") ?? document.body);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="sheet-backdrop"
          className="sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.section
            className={`sheet-panel${panelClassName ? ` ${panelClassName}` : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            initial={{ y: "104%" }}
            animate={{ y: 0 }}
            exit={{ y: "104%" }}
            transition={{ type: "spring", stiffness: 380, damping: 36, mass: 0.9 }}
          >
            <div className="sheet-grip" aria-hidden="true" />
            {children}
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    host ?? document.body,
  );
}
