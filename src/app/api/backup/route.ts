import { NextResponse } from "next/server";

import { normalizeBackupCode } from "@/lib/backup";
import { sanitizeState } from "@/lib/progress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Automatic cloud backup for guest progress.
 *
 * Stored in the Freebuff Sites D1 database (binding DB) on this deployment.
 * The row is keyed by a hash of the recovery code, so the database never
 * holds the raw code. No sign-in or extra keys are needed.
 *
 *   POST { code, state }  -> save (newest updatedAt wins)
 *   POST { code }         -> load the saved state
 */

/** Generous ceiling for 5,400 word records with 8-answer history. */
const MAX_STATE_BYTES = 3_000_000;
const MAX_BODY_BYTES = MAX_STATE_BYTES + 16_384;

const TABLE_SQL = `CREATE TABLE IF NOT EXISTS ka_backups (
  code_hash TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
)`;

type D1Prepared = {
  bind(...values: unknown[]): D1Prepared;
  run(): Promise<unknown>;
  first<T>(): Promise<T | null>;
};

type D1Like = {
  prepare(query: string): D1Prepared;
};

const schemaPromises = new WeakMap<object, Promise<unknown>>();

/** OpenNext exposes the Worker bindings on this global symbol. */
function getBackupDb(): D1Like | null {
  const holder = globalThis as typeof globalThis & { [key: symbol]: unknown };
  const context = holder[Symbol.for("__cloudflare-context__")] as
    | { env?: { DB?: unknown } }
    | undefined;
  const db = context?.env?.DB;
  if (db && typeof (db as D1Like).prepare === "function") return db as D1Like;
  return null;
}

function noStoreJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function ensureSchema(db: D1Like): Promise<void> {
  let pending = schemaPromises.get(db);
  if (!pending) {
    pending = db
      .prepare(TABLE_SQL)
      .run()
      .catch((error) => {
        schemaPromises.delete(db);
        throw error;
      });
    schemaPromises.set(db, pending);
  }
  await pending;
}

async function hashCode(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(code);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStoredState(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const db = getBackupDb();
  if (!db) {
    return noStoreJson({ error: "not_configured" }, 503);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return noStoreJson({ error: "payload_too_large" }, 413);
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return noStoreJson({ error: "invalid_json" }, 400);
  }
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return noStoreJson({ error: "payload_too_large" }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return noStoreJson({ error: "invalid_json" }, 400);
  }
  if (!isRecord(body) || typeof body.code !== "string") {
    return noStoreJson({ error: "invalid_code" }, 400);
  }

  const code = normalizeBackupCode(body.code);
  if (!code) {
    return noStoreJson({ error: "invalid_code" }, 400);
  }

  try {
    const hash = await hashCode(code);
    await ensureSchema(db);

    // Load: no state field in the body.
    if (body.state === undefined || body.state === null) {
      const row = await db
        .prepare("SELECT state, updated_at FROM ka_backups WHERE code_hash = ? LIMIT 1")
        .bind(hash)
        .first<{ state?: unknown; updated_at?: unknown }>();

      if (!row) return noStoreJson({ state: null, updatedAt: null });

      const parsed = sanitizeState(parseStoredState(row.state), Date.now());
      if (!parsed) return noStoreJson({ state: null, updatedAt: null });

      const updatedAt = Number(row.updated_at);
      return noStoreJson({
        state: parsed,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : parsed.updatedAt,
      });
    }

    // Save.
    if (!isRecord(body.state)) {
      return noStoreJson({ error: "invalid_state" }, 400);
    }
    const rawState = body.state;
    const cleaned = sanitizeState(rawState, Date.now());
    if (!cleaned) {
      return noStoreJson({ error: "invalid_state" }, 400);
    }
    // Keep the client's ordering timestamp whenever it is valid; the SQL
    // upsert only overwrites with a state that is at least as new.
    if (typeof rawState.updatedAt === "number" && Number.isFinite(rawState.updatedAt)) {
      cleaned.updatedAt = rawState.updatedAt;
    }

    const serialized = JSON.stringify(cleaned);
    if (new TextEncoder().encode(serialized).length > MAX_STATE_BYTES) {
      return noStoreJson({ error: "payload_too_large" }, 413);
    }

    await db
      .prepare(
        `INSERT INTO ka_backups (code_hash, state, updated_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(code_hash) DO UPDATE SET
           state = excluded.state,
           updated_at = excluded.updated_at
         WHERE excluded.updated_at >= ka_backups.updated_at`,
      )
      .bind(hash, serialized, cleaned.updatedAt, Date.now())
      .run();

    return noStoreJson({ ok: true, updatedAt: cleaned.updatedAt });
  } catch (error) {
    console.error("[ka/backup] request failed:", error);
    return noStoreJson({ error: "server_error" }, 500);
  }
}
