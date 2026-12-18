/**
 * Recovery-code helpers for the automatic cloud backup.
 *
 * Guests get a random code like KA-7F2Q-9XK4-M3PW. The code is the only key
 * to their backup row, so it is stored on the device and shown in the You tab
 * to copy and keep somewhere safe.
 */

export const BACKUP_ENDPOINT = "/api/backup";
export const BACKUP_STORAGE_KEY = "ka:v1:backup:code";

/** No I, L, O, 0 or 1: easy to read aloud and type on a phone. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const BODY_LENGTH = 12;

function formatBody(body: string): string {
  return `KA-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

/** Create a new random backup code: KA-XXXX-XXXX-XXXX. */
export function generateBackupCode(): string {
  const bytes = new Uint8Array(BODY_LENGTH);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let body = "";
  for (let i = 0; i < bytes.length; i += 1) body += ALPHABET[bytes[i] % ALPHABET.length];
  return formatBody(body);
}

/**
 * Accept a backup code in any case or spacing, with or without the dashes
 * and the KA prefix. Returns the canonical code, or null when it is not valid.
 */
export function normalizeBackupCode(input: string): string | null {
  if (typeof input !== "string") return null;
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  let body: string;
  if (raw.length === BODY_LENGTH + 2 && raw.startsWith("KA")) {
    body = raw.slice(2);
  } else if (raw.length === BODY_LENGTH) {
    body = raw;
  } else {
    return null;
  }
  for (const char of body) {
    if (!ALPHABET.includes(char)) return null;
  }
  return formatBody(body);
}

export function readStoredBackupCode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BACKUP_STORAGE_KEY);
    return raw ? normalizeBackupCode(raw) : null;
  } catch {
    return null;
  }
}

export function writeStoredBackupCode(code: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BACKUP_STORAGE_KEY, code);
  } catch {
    /* Storage blocked; the code stays in memory for this session. */
  }
}
