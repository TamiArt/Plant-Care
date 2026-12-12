import { createAuth, enforceUserRateLimit, type AuthEnv } from "./auth";

export interface GlobalNotesEnv extends AuthEnv {
  APP_ENV: string;
}

interface GlobalCareNote {
  id: string;
  date: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function normalizeGlobalCareNote(value: unknown): GlobalCareNote | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const note = value as Record<string, unknown>;
  if (
    typeof note.id !== "string" || !note.id || note.id.length > 128 ||
    !isDate(note.date) ||
    typeof note.content !== "string" || !note.content.trim() || note.content.length > 20_000 ||
    !isTimestamp(note.createdAt) || !isTimestamp(note.updatedAt) ||
    (note.deletedAt !== undefined && note.deletedAt !== null && !isTimestamp(note.deletedAt))
  ) return null;
  return {
    id: note.id,
    date: note.date,
    content: note.content.trim(),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    deletedAt: typeof note.deletedAt === "string" ? note.deletedAt : null,
  };
}

async function getUser(request: Request, env: GlobalNotesEnv) {
  const auth = createAuth(env);
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user ? { id: session.user.id, email: session.user.email } : null;
}

async function ensureAppUser(env: GlobalNotesEnv, user: { id: string; email: string }) {
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT INTO app_users (id, email, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?3)
    ON CONFLICT(id) DO UPDATE SET email = excluded.email, updated_at = excluded.updated_at
  `).bind(user.id, user.email, now).run();
}

async function readNotes(env: GlobalNotesEnv, userId: string): Promise<GlobalCareNote[]> {
  const result = await env.DB.prepare(`
    SELECT id, date, content, created_at, updated_at, deleted_at
    FROM global_care_notes
    WHERE user_id = ?1
    ORDER BY date DESC, updated_at DESC
  `).bind(userId).all<{
    id: string; date: string; content: string; created_at: string; updated_at: string; deleted_at: string | null;
  }>();
  return result.results.map(row => ({
    id: row.id,
    date: row.date,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  }));
}

/** Full per-user snapshot endpoint; deleted rows remain as tombstones. */
export async function handleGetGlobalNotes(request: Request, env: GlobalNotesEnv): Promise<Response> {
  const user = await getUser(request, env);
  if (!user) return json({ error: "Unauthorized" }, { status: 401 });
  const rateLimitResponse = await enforceUserRateLimit(env, user.id, 1);
  if (rateLimitResponse) return rateLimitResponse;
  await ensureAppUser(env, user);
  return json({ notes: await readNotes(env, user.id), syncedAt: new Date().toISOString() }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function handleSyncGlobalNotes(request: Request, env: GlobalNotesEnv): Promise<Response> {
  const user = await getUser(request, env);
  if (!user) return json({ error: "Unauthorized" }, { status: 401 });
  const rateLimitResponse = await enforceUserRateLimit(env, user.id, 3);
  if (rateLimitResponse) return rateLimitResponse;

  let body: { notes?: unknown };
  try {
    body = await request.json<{ notes?: unknown }>();
  } catch {
    return json({ error: "Некорректный JSON." }, { status: 400 });
  }
  if (!Array.isArray(body.notes) || body.notes.length > 1_000) {
    return json({ error: "Поле notes должно быть массивом не более 1000 записей." }, { status: 400 });
  }
  const notes = body.notes.map(normalizeGlobalCareNote);
  if (notes.some(note => note === null)) {
    return json({ error: "Обнаружена некорректная общая заметка." }, { status: 400 });
  }
  const noteIds = (notes as GlobalCareNote[]).map(note => note.id);
  if (new Set(noteIds).size !== noteIds.length) {
    return json({ error: "В запросе обнаружены повторяющиеся ID общих заметок." }, { status: 400 });
  }

  await ensureAppUser(env, user);
  if (notes.length) {
    const normalizedNotes = notes as GlobalCareNote[];
    // Keep each D1 batch comfortably below the per-batch statement limit.
    for (let offset = 0; offset < normalizedNotes.length; offset += 50) {
      const chunk = normalizedNotes.slice(offset, offset + 50);
      await env.DB.batch(chunk.map(note =>
      env.DB.prepare(`
        INSERT INTO global_care_notes (
          id, user_id, date, content, created_at, updated_at, deleted_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(id) DO UPDATE SET
          date = excluded.date,
          content = excluded.content,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at
        WHERE global_care_notes.user_id = excluded.user_id
          AND excluded.updated_at >= global_care_notes.updated_at
      `).bind(
        note.id, user.id, note.date, note.content,
        note.createdAt, note.updatedAt, note.deletedAt,
      ),
      ));
    }
  }

  const persistedNotes = await readNotes(env, user.id);
  const persistedIds = new Set(persistedNotes.map(note => note.id));
  const rejectedIds = noteIds.filter(id => !persistedIds.has(id));
  if (rejectedIds.length > 0) {
    return json({
      error: "Сервер не подтвердил сохранение части заметок из-за конфликта идентификаторов.",
      code: "global_note_id_conflict",
      rejectedCount: rejectedIds.length,
    }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
  }

  return json({ notes: persistedNotes, syncedAt: new Date().toISOString() }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
