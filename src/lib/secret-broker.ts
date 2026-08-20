/**
 * secret-broker — mints short-lived, single-repo GitHub App installation tokens.
 *
 * ALLOWLIST (GIT_PROPOSAL_TOKEN model):
 *   - permissions: contents:write, pull_requests:write
 *   - NO merge permission (merge is not a GitHub App permission scope;
 *     merging is gated by branch-protection rules on the repo side)
 *   - NO admin, secrets, deployments, checks, or any other scope
 *   - token is scoped to one repo per request
 *   - App private key never leaves this module; it is read from env only
 *
 * The broker rejects any request whose repo is not in REPO_ALLOWLIST.
 */

import { createAppAuth } from "@octokit/auth-app";

// Permissions granted to every minted token — no more, no less.
const GRANTED_PERMISSIONS = {
  contents: "write",
  pull_requests: "write",
} as const;

// Repos this broker is allowed to mint tokens for.
// Format: "owner/repo". Extend via TAPESTRY_REPO_ALLOWLIST env var
// (comma-separated list that REPLACES this default at runtime).
const DEFAULT_REPO_ALLOWLIST: ReadonlySet<string> = new Set([
  "joelepper-netlify/tapestry-sandbox-site",
]);

export interface TokenRequest {
  /** GitHub App installation ID for the target organisation/user. */
  installationId: number;
  /** "owner/repo" of the single repo this token must be scoped to. */
  repository: string;
}

export interface TokenResult {
  /** Short-lived installation access token (expires in ≤1 h). */
  token: string;
  /** ISO-8601 expiry timestamp returned by GitHub. */
  expiresAt: string;
  /** Echo of the requested repository. */
  repository: string;
}

/** Raised when a request is rejected by the allowlist or config validation. */
export class SecretBrokerError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "BAD_CONFIG"
      | "REPO_NOT_ALLOWED"
      | "INVALID_REQUEST",
  ) {
    super(message);
    this.name = "SecretBrokerError";
  }
}

function resolveRepoAllowlist(): ReadonlySet<string> {
  const override = process.env.TAPESTRY_REPO_ALLOWLIST;
  if (override) {
    return new Set(override.split(",").map((s) => s.trim()).filter(Boolean));
  }
  return DEFAULT_REPO_ALLOWLIST;
}

/**
 * Mints a scoped, single-repo GitHub App installation token.
 *
 * The App private key is read from GITHUB_APP_PRIVATE_KEY (env).
 * The App ID is read from GITHUB_APP_ID (env).
 * Neither value appears in the returned TokenResult.
 */
export async function mintInstallationToken(
  req: TokenRequest,
): Promise<TokenResult> {
  // Validate input
  if (!req.repository || !/^[^/]+\/[^/]+$/.test(req.repository)) {
    throw new SecretBrokerError(
      `Invalid repository format: "${req.repository}". Expected "owner/repo".`,
      "INVALID_REQUEST",
    );
  }
  if (!Number.isInteger(req.installationId) || req.installationId <= 0) {
    throw new SecretBrokerError(
      "installationId must be a positive integer.",
      "INVALID_REQUEST",
    );
  }

  // Enforce allowlist
  const allowlist = resolveRepoAllowlist();
  if (!allowlist.has(req.repository)) {
    throw new SecretBrokerError(
      `Repository "${req.repository}" is not in the token allowlist.`,
      "REPO_NOT_ALLOWED",
    );
  }

  // Read credentials — never log or return these
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY;
  const rawAppId = process.env.GITHUB_APP_ID;
  if (!privateKey || !rawAppId) {
    throw new SecretBrokerError(
      "GITHUB_APP_PRIVATE_KEY and GITHUB_APP_ID must be set.",
      "BAD_CONFIG",
    );
  }
  const appId = parseInt(rawAppId, 10);
  if (isNaN(appId)) {
    throw new SecretBrokerError(
      "GITHUB_APP_ID is not a valid integer.",
      "BAD_CONFIG",
    );
  }

  // Derive the repo name (without owner) for the octokit repositoryNames param
  const repoName = req.repository.split("/")[1];

  const auth = createAppAuth({ appId, privateKey });

  // Request a token scoped to exactly one repo and the GRANTED_PERMISSIONS set.
  const result = await auth({
    type: "installation",
    installationId: req.installationId,
    repositoryNames: [repoName],
    permissions: GRANTED_PERMISSIONS,
  });

  return {
    token: result.token,
    expiresAt: result.expiresAt,
    repository: req.repository,
  };
}
