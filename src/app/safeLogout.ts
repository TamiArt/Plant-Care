export interface SafeLogoutResult {
  ok: boolean;
  error?: string;
}

export interface SafeLogoutDependencies {
  gardenSyncStatus: string;
  preserveLocalData: boolean;
  globalNotesReady: boolean;
  syncGlobalNotes: () => Promise<boolean>;
  logout: () => Promise<SafeLogoutResult>;
  clearGarden: () => Promise<SafeLogoutResult>;
  clearGlobalNotes: () => Promise<boolean>;
}

export async function performSafeLogout({
  gardenSyncStatus,
  preserveLocalData,
  globalNotesReady,
  syncGlobalNotes,
  logout,
  clearGarden,
  clearGlobalNotes,
}: SafeLogoutDependencies): Promise<SafeLogoutResult> {
  if (gardenSyncStatus !== "synced" && !preserveLocalData) {
    return {
      ok: false,
      error: "Синхронизация сада не подтверждена. Выход сейчас заблокирован, чтобы не потерять несинхронизированные данные. Создайте резервную копию v5 и восстановите синхронизацию.",
    };
  }

  if (!preserveLocalData) {
    if (!globalNotesReady) {
      return {
        ok: false,
        error: "Общие заметки ещё загружаются. Выход заблокирован, чтобы не очистить единственную локальную копию заметок.",
      };
    }
    let notesConfirmed = false;
    try {
      notesConfirmed = await syncGlobalNotes();
    } catch {
      notesConfirmed = false;
    }
    if (!notesConfirmed) {
      return {
        ok: false,
        error: "Общие заметки не подтверждены облаком. Выход заблокирован; локальные заметки сохранены. Проверьте подключение и повторите синхронизацию.",
      };
    }
  }

  let logoutResult: SafeLogoutResult;
  try {
    logoutResult = await logout();
  } catch {
    return { ok: false, error: "Не удалось выйти из аккаунта. Локальные данные сохранены." };
  }
  if (!logoutResult.ok) return logoutResult;

  if (!preserveLocalData) {
    let clearResult: SafeLogoutResult;
    try {
      clearResult = await clearGarden();
    } catch {
      return {
        ok: false,
        error: "Вы вышли из аккаунта, но локальные данные не удалось очистить. Перезагрузите приложение и повторите выход.",
      };
    }
    if (!clearResult.ok) {
      return {
        ok: false,
        error: "Вы вышли из аккаунта, но локальные данные не удалось очистить. Перезагрузите приложение и повторите выход.",
      };
    }

    let notesCleared = false;
    try {
      notesCleared = await clearGlobalNotes();
    } catch {
      notesCleared = false;
    }
    if (!notesCleared) {
      return {
        ok: false,
        error: "Вы вышли из аккаунта, но локальные общие заметки не удалось очистить. Их облачная копия сохранена; перезагрузите приложение и проверьте локальные данные.",
      };
    }
  }

  return { ok: true };
}
