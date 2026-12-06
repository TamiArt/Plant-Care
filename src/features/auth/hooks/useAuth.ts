import { logGardenSync } from "../../garden/sync/syncLogger";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  getCurrentSession,
  signInWithEmail,
  signOut as signOutFromRepository,
  signUpWithEmail,
} from "../repository/authRepository";

import type {
  AuthResult,
  AuthSession,
  AuthUser,
} from "../types";

export function useAuth() {
  const [user, setUser] =
    useState<AuthUser | null>(null);

  const [session, setSession] =
    useState<AuthSession | null>(null);

  const [isLoading, setIsLoading] =
    useState(true);

  const [error, setError] =
    useState<string | null>(null);

  const lastSessionRecheckAtRef = useRef(0);

  const refreshSession =
    useCallback(async () => {
      try {
        const current =
          await getCurrentSession();

        setUser(current.user);
        setSession(current.session);
        logGardenSync("auth.session-refresh.completed", {
          authenticated: Boolean(current.user && current.session),
          userPresent: Boolean(current.user),
          sessionPresent: Boolean(current.session),
        });
        setError(null);

        return current;
      } catch (reason) {
        logGardenSync("auth.session-refresh.failed", {
          error: reason instanceof Error ? reason.message : "unknown",
        }, "error");
        console.error("Auth session loading failed:", reason);

        setUser(null);
        setSession(null);

        setError(
          reason instanceof Error
            ? reason.message
            : "Не удалось проверить аккаунт.",
        );

        throw reason;
      }
    }, []);

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const current =
          await getCurrentSession();

        if (!active) {
          return;
        }

        setUser(current.user);
        setSession(current.session);
        logGardenSync("auth.initial-session.completed", {
          authenticated: Boolean(current.user && current.session),
          userPresent: Boolean(current.user),
          sessionPresent: Boolean(current.session),
          sessionState: current.user && current.session ? "authenticated" : "no-active-session",
        });
      } catch (reason) {
        logGardenSync("auth.initial-session.failed", {
          error: reason instanceof Error ? reason.message : "unknown",
        }, "error");
        console.error("Auth initialization failed:", reason);

        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Не удалось проверить аккаунт.",
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  /*
   * A session can be created or refreshed in another tab while this PWA
   * remains mounted. Re-check on return to the app so the sync gate cannot
   * remain permanently closed with a stale null user.
   */
  useEffect(() => {
    const recheckSession = () => {
      if (isLoading || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastSessionRecheckAtRef.current < 3_000) return;
      lastSessionRecheckAtRef.current = now;
      logGardenSync("auth.session-recheck.started", { trigger: "focus-or-visible" });
      void refreshSession()
        .then(current => {
          logGardenSync("auth.session-recheck.completed", {
            authenticated: Boolean(current.user && current.session),
            userPresent: Boolean(current.user),
            sessionPresent: Boolean(current.session),
          });
        })
        .catch(() => {
          // refreshSession already records a privacy-safe failure event.
        });
    };

    window.addEventListener("focus", recheckSession);
    window.addEventListener("pageshow", recheckSession);
    document.addEventListener("visibilitychange", recheckSession);
    return () => {
      window.removeEventListener("focus", recheckSession);
      window.removeEventListener("pageshow", recheckSession);
      document.removeEventListener("visibilitychange", recheckSession);
    };
  }, [isLoading, refreshSession]);

  const register = useCallback(
    async (
      email: string,
      password: string,
    ): Promise<AuthResult> => {
      setError(null);

      const result =
        await signUpWithEmail(
          email,
          password,
        );

      if (!result.ok) {
        setError(
          result.error ??
            "Не удалось создать аккаунт.",
        );

        return result;
      }

      try {
        const current = await refreshSession();

        if (!current.user || !current.session) {
          const failure = {
            ok: false,
            error: "Аккаунт создан, но сервер не открыл сессию. Повторите вход с указанной почтой.",
          };
          setError(failure.error);
          return failure;
        }
      } catch (reason) {
        return {
          ok: false,
          error: reason instanceof Error
            ? reason.message
            : "Не удалось подтвердить создание аккаунта.",
        };
      }

      return {
        ok: true,
      };
    },
    [refreshSession],
  );

  const login = useCallback(
    async (
      email: string,
      password: string,
    ): Promise<AuthResult> => {
      setError(null);

      const result =
        await signInWithEmail(
          email,
          password,
        );

      if (!result.ok) {
        setError(
          result.error ??
            "Не удалось войти.",
        );

        return result;
      }

      try {
        const current = await refreshSession();

        if (!current.user || !current.session) {
          const failure = {
            ok: false,
            error: "Данные приняты, но сессия не появилась. Разрешите cookies для сайта и повторите вход.",
          };
          setError(failure.error);
          return failure;
        }
      } catch (reason) {
        return {
          ok: false,
          error: reason instanceof Error
            ? reason.message
            : "Не удалось подтвердить вход.",
        };
      }

      return {
        ok: true,
      };
    },
    [refreshSession],
  );

  const logout = useCallback(
    async (): Promise<AuthResult> => {
      setError(null);

      const result =
        await signOutFromRepository();

      if (!result.ok) {
        setError(
          result.error ??
            "Не удалось выйти.",
        );

        return result;
      }

      setUser(null);
      setSession(null);

      return {
        ok: true,
      };
    },
    [],
  );

  return {
    user,
    session,

    isAuthenticated:
      Boolean(user && session),

    isLoading,
    error,

    register,
    login,
    logout,
    refreshSession,
  };
}
