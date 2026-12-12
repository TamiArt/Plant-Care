import {
  betterAuth,
} from "better-auth";

export interface RateLimitBinding {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>;
}

export interface AuthEnv {
  /** Application data database. */
  DB: D1Database;

  /** Existing Better Auth database. Falls back to DB for legacy deployments. */
  AUTH_DB?: D1Database;

  BETTER_AUTH_SECRET:
    string;

  APP_ORIGIN:
    string;

  /** Cloudflare per-user API abuse protection. */
  API_RATE_LIMITER?: RateLimitBinding;
}

/**
 * Returns a response when a request must be stopped. Production fails closed
 * if the binding is missing or unavailable; local development remains usable.
 */
export async function enforceUserRateLimit(
  env: AuthEnv & { APP_ENV?: string },
  userId: string,
  delta = 1,
): Promise<Response | null> {
  if (!env.API_RATE_LIMITER) {
    if (env.APP_ENV === "production") {
      return new Response(JSON.stringify({
        error: "Защита частоты запросов не настроена. Операция остановлена.",
        code: "rate_limit_unavailable",
      }), {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "private, no-store",
        },
      });
    }
    return null;
  }

  try {
    const result = await env.API_RATE_LIMITER.limit({
      key: userId,
      delta,
    });
    if (result.success) return null;
    return new Response(JSON.stringify({
      error: "Слишком много запросов. Подождите минуту и повторите попытку.",
      code: "rate_limit_exceeded",
      retryAfterSeconds: 60,
    }), {
      status: 429,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Retry-After": "60",
      },
    });
  } catch {
    if (env.APP_ENV !== "production") return null;
    return new Response(JSON.stringify({
      error: "Не удалось проверить частоту запросов. Операция остановлена.",
      code: "rate_limit_check_failed",
    }), {
      status: 503,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    });
  }
}

export function getAuthDatabase(env: Pick<AuthEnv, "DB" | "AUTH_DB">): D1Database {
  return env.AUTH_DB ?? env.DB;
}

export function createAuth(
  env: AuthEnv,
) {
  return betterAuth({
    appName:
      "PlantCare",

    database:
      getAuthDatabase(env),

    secret:
      env.BETTER_AUTH_SECRET,

    /*
     * Public URL приложения.
     *
     * Production:
     * https://plant-care-khaki.vercel.app
     *
     * Development:
     * http://localhost:5173
     */
    baseURL:
      env.APP_ORIGIN,

    basePath:
      "/api/auth",

    trustedOrigins: [
      env.APP_ORIGIN,
    ],

    emailAndPassword: {
      enabled: true,

      requireEmailVerification:
        false,

      minPasswordLength:
        8,

      maxPasswordLength:
        128,

      autoSignIn:
        true,
    },

    session: {
      expiresIn:
        60 *
        60 *
        24 *
        30,

      updateAge:
        60 *
        60 *
        24,
    },

    advanced: {
      database: {
        generateId:
          "uuid",
      },
    },
  });
}

export type PlantCareAuth =
  ReturnType<
    typeof createAuth
  >;