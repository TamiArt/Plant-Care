import { authClient } from "../authClient";
import { logGardenSync } from "../../garden/sync/syncLogger";
import { getAuthErrorMessage } from "../authErrors";
import type {
  AuthResult,
  AuthSession,
  AuthUser,
} from "../types";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function createAutomaticName(
  email: string,
): string {
  const normalized = normalizeEmail(email);

  const localPart =
    normalized.split("@")[0]?.trim();

  return localPart || "PlantCare";
}

function getErrorMessage(
  error: unknown,
): string {
  if (error instanceof TypeError) {
    return "Сервер аккаунтов недоступен. Проверьте интернет и адрес приложения, затем повторите попытку.";
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }

  return "Не удалось выполнить операцию.";
}

export async function signUpWithEmail(
  email: string,
  password: string,
): Promise<AuthResult> {
  const normalizedEmail =
    normalizeEmail(email);

  try {
    const { data, error } =
      await authClient.signUp.email({
        email: normalizedEmail,
        password,
        /*
         * Better Auth требует name.
         * Пользователю это поле не показываем.
         */
        name:
          createAutomaticName(
            normalizedEmail,
          ),
      });

    if (error) {
      return {
        ok: false,
        error: getAuthErrorMessage(
          error,
          "Не удалось создать аккаунт.",
        ),
      };
    }

    /*
     * Раньше отсутствие error считалось успешной регистрацией даже при
     * пустом ответе прокси. Из-за этого окно закрывалось, хотя аккаунт мог
     * фактически не создаться.
     */
    if (!data?.user?.id) {
      return {
        ok: false,
        error: "Сервер не подтвердил создание аккаунта. Повторите попытку; локальные растения не потеряны.",
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: getErrorMessage(error),
    };
  }
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<AuthResult> {
  try {
    const { data, error } =
      await authClient.signIn.email({
        email: normalizeEmail(email),
        password,
        rememberMe: true,
      });

    if (error) {
      return {
        ok: false,
        error: getAuthErrorMessage(
          error,
          "Неверная почта или пароль.",
        ),
      };
    }

    if (!data?.user?.id) {
      return {
        ok: false,
        error: "Сервер не подтвердил вход. Проверьте адрес приложения и повторите попытку.",
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: getErrorMessage(error),
    };
  }
}

export async function signOut():
  Promise<AuthResult> {
  try {
    const { error } =
      await authClient.signOut();

    if (error) {
      return {
        ok: false,
        error:
          error.message ??
          "Не удалось выйти из аккаунта.",
      };
    }

    return {
      ok: true,
    };
  } catch (error) {
    return {
      ok: false,
      error: getErrorMessage(error),
    };
  }
}

export async function getCurrentSession():
  Promise<{
    user: AuthUser | null;
    session: AuthSession | null;
  }> {
  const startedAt = Date.now();
  const browserOnline =
    typeof navigator === "undefined" ? null : navigator.onLine;
  const cookiesEnabled =
    typeof navigator === "undefined" ? null : navigator.cookieEnabled;
  const requestUrl =
    typeof window === "undefined"
      ? "/api/auth/get-session"
      : new URL("/api/auth/get-session", window.location.origin);
  if (requestUrl instanceof URL) {
    requestUrl.searchParams.set("plantcareRequest", String(startedAt));
  } else {
    // The browser application always uses the same-origin API route.
  }

  const requestPath = "/api/auth/get-session";
  let response: Response;
  try {
    response = await fetch(
      requestUrl.toString(),
      {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      },
    );
  } catch (reason) {
    const networkError = reason instanceof Error ? reason : new Error("Unknown fetch error");
    logGardenSync("auth.session-fetch.failed", {
      httpResponseReceived: false,
      requestPath,
      durationMs: Date.now() - startedAt,
      browserOnline,
      cookiesEnabled,
      networkErrorName: networkError.name,
      networkErrorMessage: networkError.message.slice(0, 240),
    }, "error");
    throw new Error(
      networkError instanceof TypeError
        ? "Не удалось получить ответ сервера аккаунтов. Проверьте соединение, VPN, блокировщики запросов и доступность /api/auth/get-session. Локальные данные не затронуты."
        : getErrorMessage(networkError),
    );
  }

  let responseText: string;
  try {
    responseText = await response.text();
  } catch (reason) {
    const bodyError = reason instanceof Error ? reason : new Error("Response body read failed");
    logGardenSync("auth.session-body-read.failed", {
      httpResponseReceived: true,
      httpStatus: response.status,
      durationMs: Date.now() - startedAt,
      errorName: bodyError.name,
      errorMessage: bodyError.message.slice(0, 240),
    }, "error");
    throw new Error("Ответ сервера аккаунтов получен, но его тело не удалось прочитать. Проверьте прокси и сетевое соединение.");
  }
  let body: unknown = null;
  let validJson = false;
  if (responseText.trim()) {
    try {
      body = JSON.parse(responseText);
      validJson = true;
    } catch {
      body = null;
    }
  }

  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown>
      : null;
  const userPresent = Boolean(record?.user && typeof record.user === "object");
  const sessionPresent = Boolean(record?.session && typeof record.session === "object");
  const bodyKind =
    !responseText.trim() ? "empty"
      : body === null ? (validJson ? "null" : "invalid-json")
        : Array.isArray(body) ? "array"
          : typeof body === "object" ? "object"
            : typeof body;
  const sessionState = !response.ok
    ? "http-error"
    : userPresent && sessionPresent
      ? "authenticated"
      : validJson && body === null
        ? "no-active-session"
        : "incomplete-session-response";

  logGardenSync("auth.session-fetch.completed", {
    httpResponseReceived: true,
    httpStatus: response.status,
    responseOk: response.ok,
    redirected: response.redirected,
    responseType: response.type,
    contentType: response.headers.get("content-type"),
    cacheControl: response.headers.get("cache-control"),
    workerBuild: response.headers.get("x-plantcare-worker-build"),
    server: response.headers.get("server"),
    vercelRequestIdPresent: Boolean(response.headers.get("x-vercel-id")),
    cloudflareRayPresent: Boolean(response.headers.get("cf-ray")),
    bodyKind,
    validJson,
    userPresent,
    sessionPresent,
    sessionState,
    requestPath,
    durationMs: Date.now() - startedAt,
    browserOnline,
    cookiesEnabled,
  }, response.ok && sessionState === "authenticated" ? "info" : "warn");

  if (!response.ok) {
    const errorRecord =
      record && typeof record.error === "object" && record.error !== null
        ? record.error as Record<string, unknown>
        : record;
    const apiError = {
      code: typeof errorRecord?.code === "string" ? errorRecord.code : undefined,
      status: response.status,
      statusText: response.statusText,
    };
    throw new Error(getAuthErrorMessage(
      apiError,
      `Сервер аккаунтов вернул HTTP ${response.status}. Проверьте настройки авторизации и Worker.`,
    ));
  }

  if (!validJson || (body !== null && (!record || !userPresent || !sessionPresent))) {
    throw new Error(
      "Сервер аккаунтов ответил, но вернул некорректный формат сессии. В техническом отчёте сохранены HTTP-статус и тип ответа без персональных данных.",
    );
  }

  if (body === null) {
    return { user: null, session: null };
  }

  return {
    user: record!.user as AuthUser,
    session: record!.session as AuthSession,
  };
}
