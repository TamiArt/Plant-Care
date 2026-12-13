import {
  createAuth,
  type AuthEnv,
} from "./auth";

import {
  handleGetPlants,
  handleSyncPlants,
} from "./sync";

import {
  handleDeletePhoto,
  handleGetPhoto,
  handlePutPhoto,
} from "./photos/photoRoutes";
import { handleGetPhotoSyncDiagnostics } from "./photos/photoDiagnostics";
import { handleGetGlobalNotes, handleSyncGlobalNotes } from "./globalNotes";
import { inspectAuthD1Schema, inspectD1Schema } from "./schemaHealth";

export interface Env extends AuthEnv {
  APP_ENV: string;
}

// Bump this marker when a production Worker change needs runtime verification.
const WORKER_BUILD = "manual-sync-rate-limit-primary-photo-v1";

function json(
  data: unknown,
  init: ResponseInit = {},
): Response {
  const headers =
    new Headers(init.headers);

  headers.set(
    "Content-Type",
    "application/json; charset=utf-8",
  );

  return new Response(
    JSON.stringify(data),
    {
      ...init,
      headers,
    },
  );
}

function isAllowedOrigin(
  origin: string | null,
): origin is string {
  return (
    origin ===
      "http://localhost:5173" ||
    origin ===
      "http://localhost:4173"
  );
}

function withCors(
  response: Response,
  request: Request,
): Response {
  const origin =
    request.headers.get("Origin");

  const headers =
    new Headers(
      response.headers,
    );

  headers.set("X-PlantCare-Worker-Build", WORKER_BUILD);

  if (
    isAllowedOrigin(origin)
  ) {
    headers.set(
      "Access-Control-Allow-Origin",
      origin,
    );

    headers.set(
      "Access-Control-Allow-Credentials",
      "true",
    );

    headers.set(
      "Vary",
      "Origin",
    );
  }

  return new Response(
    response.body,
    {
      status: response.status,
      statusText:
        response.statusText,
      headers,
    },
  );
}

function corsPreflight(
  request: Request,
): Response {
  const origin =
    request.headers.get("Origin");

  const headers =
    new Headers();

  if (
    isAllowedOrigin(origin)
  ) {
    headers.set(
      "Access-Control-Allow-Origin",
      origin,
    );

    headers.set(
      "Access-Control-Allow-Credentials",
      "true",
    );

    headers.set(
      "Vary",
      "Origin",
    );
  }

  headers.set(
    "Access-Control-Allow-Methods",
    [
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ].join(", "),
  );

  headers.set(
  "Access-Control-Allow-Headers",
  [
    "Content-Type",
    "Authorization",
    "X-Plant-Id",
    "X-Photo-Width",
    "X-Photo-Height",
    "X-Photo-Updated-At",
    ].join(", "),
  );

  headers.set(
    "Access-Control-Max-Age",
    "86400",
  );

  return new Response(
    null,
    {
      status: 204,
      headers,
    },
  );
}


async function requireReadyD1Schema(
  request: Request,
  env: Env,
): Promise<Response | null> {
  try {
    const [schema, authSchema] = await Promise.all([
      inspectD1Schema(env.DB),
      inspectAuthD1Schema(env.AUTH_DB ?? env.DB),
    ]);
    if (schema.ready && authSchema.ready) return null;
    return withCors(json({
      error: "Облачная база PlantCare не готова к операциям синхронизации. Данные не изменялись.",
      code: "schema_migration_required",
      diagnosticStage: "sync-schema-guard",
      workerBuild: WORKER_BUILD,
      missingTables: schema.missingTables,
      authMissingTables: authSchema.missingTables,
      authMissingColumns: authSchema.missingColumns,
      missingColumns: schema.missingColumns,
      missingTriggers: schema.missingTriggers,
      unsafeTriggers: schema.unsafeTriggers,
      migrationLedgerAvailable: schema.migrationLedgerAvailable,
      appliedMigrations: schema.appliedMigrations,
      pendingMigrations: schema.pendingMigrations,
      likelyMigrations: schema.likelyMigrations,
      migrationLedgerWarning: schema.migrationLedgerWarning,
      migrationSafetyWarnings: schema.migrationSafetyWarnings,
      duplicateMigrationVersions: schema.duplicateMigrationVersions,
      migrationLedgerConflicts: schema.migrationLedgerConflicts,
      migrationExecutionBlocked: schema.migrationExecutionBlocked,
    }, {
      status: 503,
      headers: { "Cache-Control": "private, no-store, no-cache, max-age=0" },
    }), request);
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    console.error("Worker sync schema guard failed:", { stage: "sync-schema-guard", errorName });
    return withCors(json({
      error: "Не удалось проверить структуру D1. Операция синхронизации остановлена без записи данных.",
      code: "schema_inspection_failed",
      diagnosticStage: "sync-schema-guard",
      errorName,
      workerBuild: WORKER_BUILD,
    }, {
      status: 503,
      headers: { "Cache-Control": "private, no-store, no-cache, max-age=0" },
    }), request);
  }
}

export default {
  async fetch(
    request: Request,
    env: Env,
  ): Promise<Response> {
    const url =
      new URL(request.url);

    /*
     * CORS preflight.
     */
    if (
      request.method === "OPTIONS"
    ) {
      return corsPreflight(
        request,
      );
    }

    /*
     * Root endpoint.
     */
    if (
      request.method === "GET" &&
      url.pathname === "/"
    ) {
      return json({
        name: "PlantCare API",
        status: "ok",
        environment:
          env.APP_ENV,
      });
    }

    /*
     * Runtime and schema health. A live D1 connection is not sufficient:
     * sync also requires every column introduced by the existing migrations.
     * Inspect schema metadata only; never read user rows here.
     */
    if (
      request.method === "GET" &&
      (url.pathname === "/health" || url.pathname === "/api/health")
    ) {
      let healthStage = "database-connectivity";
      try {
        await env.DB.prepare("SELECT 1").first();
        healthStage = "schema-inspection";
        const [schema, authSchema] = await Promise.all([
          inspectD1Schema(env.DB),
          inspectAuthD1Schema(env.AUTH_DB ?? env.DB),
        ]);
        return withCors(json({
          ok: true,
          database: true,
          schemaReady: schema.ready && authSchema.ready,
          appSchemaReady: schema.ready,
          authSchemaReady: authSchema.ready,
          authMissingTables: authSchema.missingTables,
          authMissingColumns: authSchema.missingColumns,
          missingTables: schema.missingTables,
          missingColumns: schema.missingColumns,
          missingTriggers: schema.missingTriggers,
          unsafeTriggers: schema.unsafeTriggers,
          migrationLedgerAvailable: schema.migrationLedgerAvailable,
          appliedMigrations: schema.appliedMigrations,
          pendingMigrations: schema.pendingMigrations,
          likelyMigrations: schema.likelyMigrations,
          migrationLedgerWarning: schema.migrationLedgerWarning,
          migrationSafetyWarnings: schema.migrationSafetyWarnings,
          duplicateMigrationVersions: schema.duplicateMigrationVersions,
          migrationLedgerConflicts: schema.migrationLedgerConflicts,
          migrationExecutionBlocked: schema.migrationExecutionBlocked,
          workerBuild: WORKER_BUILD,
          capabilities: ["sync-plants-get", "sync-plants-post", "sync-global-notes-get", "sync-global-notes-post", "photo-diagnostics", "photo-binary", "api-rate-limit"],
          apiRateLimitConfigured: Boolean(env.API_RATE_LIMITER),
          timestamp: new Date().toISOString(),
        }, { headers: { "Cache-Control": "no-store" } }), request);
      } catch (error) {
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.error("Worker schema health check failed:", { stage: healthStage, errorName, error });
        return withCors(json({
          ok: false,
          database: healthStage === "schema-inspection",
          schemaReady: false,
          diagnosticStage: healthStage,
          errorCode: "worker_health_check_failed",
          errorName,
          workerBuild: WORKER_BUILD,
        }, { status: 500, headers: { "Cache-Control": "no-store" } }), request);
      }
    }

    /*
     * Better Auth.
     */
    if (
      url.pathname.startsWith(
        "/api/auth/",
      )
    ) {
      const auth = createAuth(env);

      try {
        const response = await auth.handler(request);
        const headers = new Headers(response.headers);
        // Session responses must never be cached by a proxy or browser.
        headers.set("Cache-Control", "private, no-store, no-cache, max-age=0, must-revalidate");
        headers.set("Pragma", "no-cache");
        headers.append("Vary", "Cookie");
        return withCors(new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }), request);
      } catch (error) {
        const errorName = error instanceof Error ? error.name : "UnknownError";
        console.error("Better Auth handler failed:", {
          stage: "better-auth-handler",
          errorName,
        });
        return withCors(json({
          error: "Сервер авторизации не смог обработать запрос.",
          code: "auth_handler_failed",
          diagnosticStage: "better-auth-handler",
          errorName,
          workerBuild: WORKER_BUILD,
        }, {
          status: 500,
          headers: { "Cache-Control": "private, no-store, no-cache, max-age=0" },
        }), request);
      }
    }

    /*
     * Photo binary API.
     *
     * /api/photos/:photoId
     */
    if (
      url.pathname.startsWith(
        "/api/photos/",
      )
    ) {
      const schemaBlock = await requireReadyD1Schema(request, env);
      if (schemaBlock) return schemaBlock;

      const photoId =
        decodeURIComponent(
          url.pathname.slice(
            "/api/photos/".length,
          ),
        );

      if (
        !photoId ||
        photoId.includes("/")
      ) {
        return withCors(
          json(
            {
              error:
                "Некорректный photoId.",
            },
            {
              status: 400,
            },
          ),
          request,
        );
      }

      try {
        let response:
          Response;

        if (
          request.method ===
          "PUT"
        ) {
          response =
            await handlePutPhoto(
              request,
              env,
              photoId,
            );
        } else if (
          request.method ===
          "GET"
        ) {
          response =
            await handleGetPhoto(
              request,
              env,
              photoId,
            );
        } else if (
          request.method ===
          "DELETE"
        ) {
          response =
            await handleDeletePhoto(
              request,
              env,
              photoId,
            );
        } else {
          response =
            json(
              {
                error:
                  "Method not allowed",
              },
              {
                status: 405,
              },
            );
        }

        return withCors(
          response,
          request,
        );
      } catch (error) {
        console.error(
          "Photo API failed:",
          error,
        );

        return withCors(
          json(
            {
              error:
                "Не удалось обработать фотографию.",
            },
            {
              status: 500,
            },
          ),
          request,
        );
      }
    }

    /*
     * Read-only diagnostics for the authenticated user's photo gallery.
     */
    if (
      request.method === "GET" &&
      url.pathname === "/api/sync/photo-diagnostics"
    ) {
      try {
        const response = await handleGetPhotoSyncDiagnostics(request, env);
        return withCors(response, request);
      } catch (error) {
        console.error("Photo sync diagnostics failed:", error);
        return withCors(
          json({
            error: "Не удалось проверить состояние фотографий.",
            code: "photo_diagnostics_query_failed",
            diagnosticStage: "photo-diagnostics-handler",
            errorName: error instanceof Error ? error.name : "UnknownError",
          }, { status: 500, headers: { "Cache-Control": "private, no-store" } }),
          request,
        );
      }
    }

    /*
     * Account-scoped global care notes, including deletion tombstones.
     */
    if (
      url.pathname === "/api/sync/global-notes" &&
      (request.method === "GET" || request.method === "POST")
    ) {
      const schemaBlock = await requireReadyD1Schema(request, env);
      if (schemaBlock) return schemaBlock;
      try {
        const response = request.method === "GET"
          ? await handleGetGlobalNotes(request, env)
          : await handleSyncGlobalNotes(request, env);
        return withCors(response, request);
      } catch (error) {
        console.error("Global notes sync failed:", {
          method: request.method,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return withCors(json({
          error: "Не удалось синхронизировать общие заметки.",
          code: "global_notes_sync_failed",
        }, { status: 500, headers: { "Cache-Control": "private, no-store" } }), request);
      }
    }

    /*
     * Получение всех растений
     * текущего пользователя.
     */
    if (
      request.method === "GET" &&
      url.pathname ===
        "/api/sync/plants"
    ) {
      const schemaBlock = await requireReadyD1Schema(request, env);
      if (schemaBlock) return schemaBlock;
      try {
        const response =
          await handleGetPlants(
            request,
            env,
          );

        return withCors(
          response,
          request,
        );
      } catch (error) {
        console.error(
          "GET plant sync failed:",
          error,
        );

        return withCors(
          json(
            {
              error:
                "Не удалось получить растения.",
            },
            {
              status: 500,
            },
          ),
          request,
        );
      }
    }

    /*
     * Last Write Wins sync.
     */
    if (
      request.method === "POST" &&
      url.pathname ===
        "/api/sync/plants"
    ) {
      const schemaBlock = await requireReadyD1Schema(request, env);
      if (schemaBlock) return schemaBlock;
      try {
        const response =
          await handleSyncPlants(
            request,
            env,
          );

        return withCors(
          response,
          request,
        );
      } catch (error) {
        console.error(
          "POST plant sync failed:",
          error,
        );

        return withCors(
          json(
            {
              error:
                "Не удалось синхронизировать растения.",
            },
            {
              status: 500,
            },
          ),
          request,
        );
      }
    }

    return json(
      {
        error: "Not found",
      },
      {
        status: 404,
      },
    );
  },
} satisfies ExportedHandler<Env>;