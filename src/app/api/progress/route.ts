import { auth } from "@clerk/nextjs/server";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { NextResponse } from "next/server";

import { sanitizeState } from "@/lib/progress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Generous ceiling for 5,400 word records with 8-answer history. */
const MAX_STATE_BYTES = 3_000_000;

let schemaPromise: Promise<unknown> | null = null;

function cloudConfigured(): boolean {
  return Boolean(
    process.env.DATABASE_URL?.trim() && process.env.CLERK_SECRET_KEY?.trim(),
  );
}

function noStoreJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

/** Create the progress table lazily on the first cloud request. */
async function ensureSchema(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS ka_progress (
          user_id text PRIMARY KEY,
          state jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )
      `;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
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

function toIsoString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function GET(): Promise<NextResponse> {
  if (!cloudConfigured()) {
    return noStoreJson({ error: "not_configured" }, 503);
  }

  let userId: string | null = null;
  try {
    const session = await auth();
    userId = session.userId ?? null;
  } catch (error) {
    console.error("[ka/progress] Clerk auth failed:", error);
    return noStoreJson({ error: "auth_unavailable" }, 503);
  }
  if (!userId) {
    return noStoreJson({ error: "unauthorized" }, 401);
  }

  try {
    const sql = neon(process.env.DATABASE_URL!.trim());
    await ensureSchema(sql);
    const rows = (await sql`
      SELECT state, updated_at
      FROM ka_progress
      WHERE user_id = ${userId}
      LIMIT 1
    `) as Array<{ state?: unknown; updated_at?: unknown }>;

    const row = rows[0];
    if (!row) {
      return noStoreJson({ state: null, updatedAt: null });
    }

    const parsed = sanitizeState(parseStoredState(row.state), Date.now());
    return noStoreJson({
      state: parsed,
      updatedAt: toIsoString(row.updated_at),
    });
  } catch (error) {
    console.error("[ka/progress] GET failed:", error);
    return noStoreJson({ error: "server_error" }, 500);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!cloudConfigured()) {
    return noStoreJson({ error: "not_configured" }, 503);
  }

  let userId: string | null = null;
  try {
    const session = await auth();
    userId = session.userId ?? null;
  } catch (error) {
    console.error("[ka/progress] Clerk auth failed:", error);
    return noStoreJson({ error: "auth_unavailable" }, 503);
  }
  if (!userId) {
    return noStoreJson({ error: "unauthorized" }, 401);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_STATE_BYTES) {
    return noStoreJson({ error: "payload_too_large" }, 413);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return noStoreJson({ error: "invalid_json" }, 400);
  }
  if (!isRecord(body) || !isRecord(body.state)) {
    return noStoreJson({ error: "invalid_state" }, 400);
  }

  const rawState = body.state;
  const cleaned = sanitizeState(rawState, Date.now());
  if (!cleaned) {
    return noStoreJson({ error: "invalid_state" }, 400);
  }
  // Keep the client's ordering timestamp whenever it is valid; sanitizeState
  // preserves it, but make that guarantee explicit for conflict resolution.
  if (typeof rawState.updatedAt === "number" && Number.isFinite(rawState.updatedAt)) {
    cleaned.updatedAt = rawState.updatedAt;
  }

  const serialized = JSON.stringify(cleaned);
  if (Buffer.byteLength(serialized, "utf8") > MAX_STATE_BYTES) {
    return noStoreJson({ error: "payload_too_large" }, 413);
  }

  try {
    const sql = neon(process.env.DATABASE_URL!.trim());
    await ensureSchema(sql);
    const rows = (await sql`
      INSERT INTO ka_progress (user_id, state, updated_at)
      VALUES (${userId}, ${serialized}::jsonb, now())
      ON CONFLICT (user_id)
      DO UPDATE SET state = EXCLUDED.state, updated_at = now()
      RETURNING updated_at
    `) as Array<{ updated_at?: unknown }>;

    return noStoreJson({
      ok: true,
      updatedAt: toIsoString(rows[0]?.updated_at) ?? new Date().toISOString(),
    });
  } catch (error) {
    console.error("[ka/progress] POST failed:", error);
    return noStoreJson({ error: "server_error" }, 500);
  }
}
