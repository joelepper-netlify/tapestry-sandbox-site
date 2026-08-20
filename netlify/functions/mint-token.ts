/**
 * mint-token — control-plane Netlify Function
 *
 * POST /.netlify/functions/mint-token
 * Body: { installationId: number, repository: "owner/repo" }
 *
 * Returns: { token: string, expiresAt: string, repository: string }
 *
 * The GitHub App private key lives ONLY in env on the control plane.
 * It is never echoed in any response or log line.
 * The returned token is intentionally NOT written to any env variable
 * — callers receive it in the HTTP response body only.
 */

import type { Handler, HandlerEvent } from "@netlify/functions";
import {
  mintInstallationToken,
  SecretBrokerError,
  type TokenRequest,
} from "../../src/lib/secret-broker.js";

function json(statusCode: number, body: unknown): ReturnType<Handler> {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const handler: Handler = async (event: HandlerEvent) => {
  if (event.httpMethod !== "POST") {
    return json(405, { error: "Method not allowed" });
  }

  let req: Partial<TokenRequest>;
  try {
    req = JSON.parse(event.body ?? "{}");
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  if (
    typeof req.installationId !== "number" ||
    typeof req.repository !== "string"
  ) {
    return json(400, {
      error: "Body must contain installationId (number) and repository (string)",
    });
  }

  try {
    const result = await mintInstallationToken({
      installationId: req.installationId,
      repository: req.repository,
    });

    // Return the token in the response body only.
    // It must NOT be written to process.env or any log.
    return json(200, result);
  } catch (err) {
    if (err instanceof SecretBrokerError) {
      const statusCode =
        err.code === "REPO_NOT_ALLOWED"
          ? 403
          : err.code === "INVALID_REQUEST"
            ? 400
            : 500;
      return json(statusCode, { error: err.message, code: err.code });
    }
    // Do not leak internal errors (may contain credential-adjacent info)
    console.error("[mint-token] unexpected error:", err instanceof Error ? err.message : String(err));
    return json(500, { error: "Internal error minting token" });
  }
};
