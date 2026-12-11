import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Pencil, Plus, Save, StickyNote, Trash2, X } from "lucide-react";
import { getMetaValue, setMetaValue } from "../../features/garden/repository/gardenRepository";

export interface GlobalCareNote {
  id: string;
  date: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

const STORAGE_KEY = "garden:globalCareNotes";
const ACCOUNT_OWNER_KEY = "garden:accountOwnerUserId";

function todayLocal(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function createId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function normalizeNotes(value: unknown): GlobalCareNote[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is GlobalCareNote => {
    if (!item || typeof item !== "object") return false;
    const note = item as Partial<GlobalCareNote>;
    return typeof note.id === "string"
      && typeof note.date === "string"
      && /^\d{4}-\d{2}-\d{2}$/.test(note.date)
      && typeof note.content === "string"
      && typeof note.createdAt === "string"
      && typeof note.updatedAt === "string"
      && (note.deletedAt === undefined || note.deletedAt === null || typeof note.deletedAt === "string");
  }).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
}

function mergeNotes(...groups: GlobalCareNote[][]): GlobalCareNote[] {
  const byId = new Map<string, GlobalCareNote>();
  for (const note of groups.flat()) {
    const current = byId.get(note.id);
    if (!current || note.updatedAt > current.updatedAt ||
      (note.updatedAt === current.updatedAt && Boolean(note.deletedAt) && !current.deletedAt)) {
      byId.set(note.id, note);
    }
  }
  return normalizeNotes([...byId.values()]);
}

async function requestCloudNotes(method: "GET" | "POST", notes?: GlobalCareNote[]) {
  const response = await fetch("/api/sync/global-notes", {
    method,
    credentials: "include",
    headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
    body: method === "POST" ? JSON.stringify({ notes }) : undefined,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(response.status === 401
    ? "Войдите в аккаунт для синхронизации общих заметок."
    : `Сервер не подтвердил синхронизацию общих заметок (HTTP ${response.status}).`);
  const payload = await response.json() as { notes?: unknown };
  return normalizeNotes(payload.notes);
}

export function useGlobalCareNotes(
  userId: string | null,
  accountReady: boolean,
  accountMismatch: boolean,
  accountOwnershipNeedsConfirmation = false,
) {
  const [notes, setNotes] = useState<GlobalCareNote[]>([]);
  const [readyContext, setReadyContext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const storageKey = userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
  const localOnlyRead = !userId || accountMismatch || accountOwnershipNeedsConfirmation;
  const contextKey = `${userId ?? "anonymous"}:${accountReady ? "cloud-ready" : "cloud-pending"}:${accountMismatch ? "mismatch" : "matched"}:${accountOwnershipNeedsConfirmation ? "unclaimed" : "claimed"}:${localOnlyRead ? "local-only" : "account"}`;
  const ready = readyContext === contextKey;

  useEffect(() => {
    setNotes([]);
    setReadyContext(null);
    setError(null);
  }, [userId]);

  const syncCloud = useCallback(async (): Promise<boolean> => {
    // Never report success or clear local data until the account-scoped note
    // snapshot has finished loading from IndexedDB and the cloud.
    if (!userId || !accountReady || !ready || accountMismatch || accountOwnershipNeedsConfirmation) return false;
    try {
      const [localValue, remote] = await Promise.all([
        getMetaValue<unknown>(storageKey),
        requestCloudNotes("GET"),
      ]);
      const merged = mergeNotes(normalizeNotes(localValue), remote);
      await setMetaValue(storageKey, merged);
      const confirmed = await requestCloudNotes("POST", merged);
      const finalNotes = mergeNotes(merged, confirmed);
      await setMetaValue(storageKey, finalNotes);
      setNotes(finalNotes);
      setError(null);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось синхронизировать общие заметки.");
      return false;
    }
  }, [accountMismatch, accountOwnershipNeedsConfirmation, accountReady, ready, storageKey, userId]);

  useEffect(() => {
    let active = true;
    if (!accountReady && !localOnlyRead) return () => { active = false; };
    let localSnapshotLoaded = false;
    void (async () => {
      try {
        const localValue = await getMetaValue<unknown>(storageKey);
        let localNotes = normalizeNotes(localValue);
        if (localOnlyRead) {
          // During account mismatch, ownership confirmation, or logged-out
          // recovery, expose only the locally stored notes for backup. Never
          // send these records to the currently signed-in account.
          const owner = await getMetaValue<unknown>(ACCOUNT_OWNER_KEY);
          const ownerScopedKey = typeof owner === "string"
            ? `${STORAGE_KEY}:${owner}`
            : storageKey;
          const [ownerScopedValue, legacyValue] = await Promise.all([
            getMetaValue<unknown>(ownerScopedKey),
            getMetaValue<unknown>(STORAGE_KEY),
          ]);
          localNotes = mergeNotes(
            normalizeNotes(ownerScopedValue),
            normalizeNotes(legacyValue),
          );
          localSnapshotLoaded = true;
        } else if (userId && !accountMismatch) {
          const owner = await getMetaValue<unknown>(ACCOUNT_OWNER_KEY);
          if (owner === userId) {
            const legacy = normalizeNotes(await getMetaValue<unknown>(STORAGE_KEY));
            localNotes = mergeNotes(localNotes, legacy);
          } else {
            // Never upload unowned local notes into a different account.
            localNotes = [];
          }
          // The local snapshot is safe to export even if the cloud is offline.
          // A failed IndexedDB read, however, must never mark notes as ready.
          localSnapshotLoaded = true;
          try {
            const remote = await requestCloudNotes("GET");
            const merged = mergeNotes(localNotes, remote);
            await setMetaValue(storageKey, merged);
            if (owner === userId) {
              // The legacy unscoped cache has been copied into this verified account.
              await setMetaValue(STORAGE_KEY, []);
              const confirmed = await requestCloudNotes("POST", merged);
              localNotes = mergeNotes(merged, confirmed);
              await setMetaValue(storageKey, localNotes);
            } else {
              localNotes = merged;
            }
          } catch (cause) {
            if (owner !== userId) throw cause;
            setError(cause instanceof Error ? cause.message : "Облачные заметки временно недоступны.");
          }
        }
        if (active) setNotes(localNotes);
      } catch {
        if (active) setError("Не удалось загрузить общие заметки.");
      } finally {
        if (active && localSnapshotLoaded) setReadyContext(contextKey);
      }
    })();
    return () => { active = false; };
  }, [accountReady, accountMismatch, accountOwnershipNeedsConfirmation, contextKey, localOnlyRead, storageKey, userId]);

  useEffect(() => {
    if (!userId || !accountReady || accountMismatch) return;
    const retry = () => { void syncCloud(); };
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [accountMismatch, accountReady, syncCloud, userId]);

  const commit = useCallback(async (next: GlobalCareNote[]) => {
    if (!ready) {
      setError("Общие заметки ещё загружаются. Изменение не сохранено, чтобы не перезаписать существующие записи.");
      return false;
    }
    const normalized = normalizeNotes(next);
    const targetStorageKey = localOnlyRead ? STORAGE_KEY : storageKey;
    try {
      // During account mismatch/unclaimed recovery, keep edits in the legacy
      // local-only bucket so they remain visible after signing out. Never
      // write them into the currently authenticated (possibly wrong) account.
      await setMetaValue(targetStorageKey, normalized);
      setNotes(normalized);
      setError(null);
      if (userId && accountReady && !accountMismatch && !accountOwnershipNeedsConfirmation) {
        try {
          const confirmed = await requestCloudNotes("POST", normalized);
          const finalNotes = mergeNotes(normalized, confirmed);
          await setMetaValue(storageKey, finalNotes);
          setNotes(finalNotes);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Заметка сохранена локально; облачная синхронизация ожидает подключения.");
        }
      }
      return true;
    } catch {
      setError("Не удалось сохранить заметку. Проверьте свободное место в браузере.");
      return false;
    }
  }, [accountMismatch, accountOwnershipNeedsConfirmation, accountReady, localOnlyRead, ready, storageKey, userId]);

  const addNote = useCallback(async (content: string, date: string) => {
    const trimmed = content.trim();
    if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const now = new Date().toISOString();
    return commit([{
      id: createId(), date, content: trimmed, createdAt: now, updatedAt: now, deletedAt: null,
    }, ...notes]);
  }, [commit, notes]);

  const updateNote = useCallback(async (id: string, content: string, date: string) => {
    const trimmed = content.trim();
    if (!trimmed || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const now = new Date().toISOString();
    return commit(notes.map(note => note.id === id
      ? { ...note, content: trimmed, date, updatedAt: now, deletedAt: null }
      : note));
  }, [commit, notes]);

  const deleteNote = useCallback(async (id: string) => {
    const now = new Date().toISOString();
    return commit(notes.map(note => note.id === id
      ? { ...note, updatedAt: now, deletedAt: now }
      : note));
  }, [commit, notes]);

  const replaceNotes = useCallback(async (incoming: GlobalCareNote[], mode: "replace" | "merge") => {
    if (!ready) {
      setError("Импорт заметок временно заблокирован: дождитесь завершения загрузки локальных записей.");
      return false;
    }
    // Read the latest IndexedDB snapshot so an import cannot race the initial
    // account-scoped load and accidentally discard notes that are still loading.
    const targetStorageKey = localOnlyRead ? STORAGE_KEY : storageKey;
    const stored = normalizeNotes(await getMetaValue<unknown>(targetStorageKey));
    let current = mergeNotes(notes, stored);
    if (mode === "merge") {
      return commit(mergeNotes(current, incoming));
    }
    if (userId && accountReady && !accountMismatch && !accountOwnershipNeedsConfirmation) {
      // Include cloud-only notes before generating tombstones for replace mode.
      current = mergeNotes(current, await requestCloudNotes("GET"));
    }
    const incomingIds = new Set(incoming.map(note => note.id));
    const now = new Date().toISOString();
    const tombstones = current
      .filter(note => !incomingIds.has(note.id) && !note.deletedAt)
      .map(note => ({ ...note, updatedAt: now, deletedAt: now }));
    return commit(mergeNotes(incoming, tombstones));
  }, [accountMismatch, accountOwnershipNeedsConfirmation, accountReady, commit, localOnlyRead, notes, ready, storageKey, userId]);

  const clearLocalNotes = useCallback(async () => {
    try {
      await setMetaValue(storageKey, []);
      setNotes([]);
      setError(null);
      return true;
    } catch {
      setError("Не удалось очистить локальные общие заметки.");
      return false;
    }
  }, [storageKey]);

  return { notes, ready, error, addNote, updateNote, deleteNote, replaceNotes, clearLocalNotes, syncCloud };
}

function formatDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${day}.${month}.${year}`;
}

export function GlobalNotesScreen({
  notes, ready, error, onAdd, onUpdate, onDelete,
}: {
  notes: GlobalCareNote[];
  ready: boolean;
  error: string | null;
  onAdd: (content: string, date: string) => Promise<boolean>;
  onUpdate: (id: string, content: string, date: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [content, setContent] = useState("");
  const [date, setDate] = useState(todayLocal);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editDate, setEditDate] = useState(todayLocal);
  const [saving, setSaving] = useState(false);
  const visibleNotes = notes.filter(note => !note.deletedAt);

  const handleAdd = async () => {
    if (!content.trim() || saving) return;
    setSaving(true);
    const saved = await onAdd(content, date);
    if (saved) { setContent(""); setDate(todayLocal()); }
    setSaving(false);
  };

  const startEdit = (note: GlobalCareNote) => {
    setEditingId(note.id);
    setEditContent(note.content);
    setEditDate(note.date);
  };

  const handleUpdate = async (id: string) => {
    if (!editContent.trim() || saving) return;
    setSaving(true);
    const saved = await onUpdate(id, editContent, editDate);
    if (saved) setEditingId(null);
    setSaving(false);
  };

  return (
    <section className="h-full overflow-y-auto px-4 pb-28 pt-5 sm:px-6">
      <header className="mx-auto mb-5 max-w-2xl">
        <div className="mb-1 flex items-center gap-2">
          <StickyNote size={23} className="text-primary" />
          <h1 className="text-xl font-bold text-foreground">Общие заметки</h1>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Записывайте уход сразу за всей коллекцией: обработки от вредителей, подкормки, пересадки и наблюдения.
        </p>
      </header>

      <div className="mx-auto max-w-2xl space-y-4">
        <div className="rounded-2xl border border-border bg-secondary/70 p-4">
          <label className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <CalendarDays size={14} /> Дата события
          </label>
          <input type="date" value={date} onChange={event => setDate(event.target.value)}
            className="mb-3 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none" />
          <label className="mb-1.5 block text-xs font-semibold text-muted-foreground">Заметка</label>
          <textarea value={content} onChange={event => setContent(event.target.value)}
            placeholder="Например: 15 октября обработала все растения от паутинного клеща препаратом …"
            rows={4} className="w-full resize-y rounded-xl border border-border bg-card px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground" />
          <button type="button" onClick={() => void handleAdd()} disabled={!content.trim() || saving || !ready}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40">
            <Plus size={16} /> Добавить общую заметку
          </button>
        </div>

        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!ready ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Загружаем заметки…</p>
        ) : visibleNotes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-10 text-center">
            <StickyNote size={30} className="mx-auto mb-2 text-muted-foreground opacity-50" />
            <p className="text-sm font-medium text-foreground">Пока нет общих заметок</p>
            <p className="mt-1 text-xs text-muted-foreground">Первая запись может относиться сразу ко всем растениям.</p>
          </div>
        ) : (
          visibleNotes.map(note => (
            <article key={note.id} className="rounded-2xl border border-border bg-card p-4">
              {editingId === note.id ? (
                <>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Дата события</label>
                  <input type="date" value={editDate} onChange={event => setEditDate(event.target.value)}
                    className="mb-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
                  <textarea value={editContent} onChange={event => setEditContent(event.target.value)} rows={4}
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm" />
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => void handleUpdate(note.id)} disabled={!editContent.trim() || saving}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40"><Save size={14} /> Сохранить</button>
                    <button type="button" onClick={() => setEditingId(null)}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm"><X size={14} /> Отмена</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p className="text-xs font-semibold text-primary">{formatDate(note.date)}</p>
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={() => startEdit(note)} aria-label="Редактировать заметку" className="text-muted-foreground hover:text-foreground"><Pencil size={15} /></button>
                      <button type="button" onClick={() => {
                        if (window.confirm("Удалить эту общую заметку?")) void onDelete(note.id);
                      }} aria-label="Удалить заметку" className="text-muted-foreground hover:text-red-500"><Trash2 size={15} /></button>
                    </div>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{note.content}</p>
                </>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
