/**
 * Tests for secret-broker token minting.
 *
 * Coverage:
 *  1. Happy path — minted token is returned with correct shape.
 *  2. Allowlist rejection — unknown repos are rejected.
 *  3. Invalid input — malformed repo string and bad installationId.
 *  4. Missing credentials — BAD_CONFIG when env vars are absent.
 *  5. Token isolation — token value does NOT appear in process.env after minting.
 *  6. Permission scope — the GitHub API is called with only the allowed scopes.
 *  7. Single-repo scope — the API is called with exactly one repository name.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mintInstallationToken, SecretBrokerError } from "./secret-broker.js";

// ── Mock @octokit/auth-app ────────────────────────────────────────────────────

const mockAuth = vi.fn();

vi.mock("@octokit/auth-app", () => ({
  createAppAuth: vi.fn(() => mockAuth),
}));

import { createAppAuth } from "@octokit/auth-app";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const FAKE_TOKEN = "ghs_fakefakefakefakefakefakefakefake";
const FAKE_EXPIRES = "2026-08-20T12:00:00Z";

const VALID_REQUEST = {
  installationId: 12345678,
  repository: "joelepper-netlify/tapestry-sandbox-site",
};

function stubGoodAuth() {
  mockAuth.mockResolvedValue({
    token: FAKE_TOKEN,
    expiresAt: FAKE_EXPIRES,
    type: "token",
  });
}

// ── Env helpers ───────────────────────────────────────────────────────────────

const ENV_BACKUP: Record<string, string | undefined> = {};

function setEnv(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) {
    ENV_BACKUP[k] = process.env[k];
    process.env[k] = v;
  }
}

function restoreEnv() {
  for (const [k, v] of Object.entries(ENV_BACKUP)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("mintInstallationToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setEnv({
      GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----",
      GITHUB_APP_ID: "999",
    });
    delete process.env.TAPESTRY_REPO_ALLOWLIST;
  });

  afterEach(() => {
    restoreEnv();
  });

  it("returns token, expiresAt, and repository on success", async () => {
    stubGoodAuth();
    const result = await mintInstallationToken(VALID_REQUEST);
    expect(result.token).toBe(FAKE_TOKEN);
    expect(result.expiresAt).toBe(FAKE_EXPIRES);
    expect(result.repository).toBe(VALID_REQUEST.repository);
  });

  it("calls GitHub with only the allowed permission scopes", async () => {
    stubGoodAuth();
    await mintInstallationToken(VALID_REQUEST);
    expect(mockAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        permissions: { contents: "write", pull_requests: "write" },
      }),
    );
    // No admin, no merge, no secrets, no deployments
    const callArg = mockAuth.mock.calls[0][0] as Record<string, unknown>;
    const perms = callArg.permissions as Record<string, string>;
    expect(Object.keys(perms).sort()).toEqual(["contents", "pull_requests"]);
  });

  it("scopes the token to exactly one repository", async () => {
    stubGoodAuth();
    await mintInstallationToken(VALID_REQUEST);
    expect(mockAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryNames: ["tapestry-sandbox-site"],
      }),
    );
  });

  it("rejects a repo not in the allowlist", async () => {
    await expect(
      mintInstallationToken({
        installationId: 123,
        repository: "evil/repo",
      }),
    ).rejects.toThrow(SecretBrokerError);

    await expect(
      mintInstallationToken({ installationId: 123, repository: "evil/repo" }),
    ).rejects.toMatchObject({ code: "REPO_NOT_ALLOWED" });
  });

  it("accepts a repo in a runtime TAPESTRY_REPO_ALLOWLIST override", async () => {
    stubGoodAuth();
    process.env.TAPESTRY_REPO_ALLOWLIST = "acme/my-repo";
    const result = await mintInstallationToken({
      installationId: 99,
      repository: "acme/my-repo",
    });
    expect(result.repository).toBe("acme/my-repo");
  });

  it("rejects an invalid repository format", async () => {
    await expect(
      mintInstallationToken({ installationId: 1, repository: "no-slash" }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });

    await expect(
      mintInstallationToken({ installationId: 1, repository: "" }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("rejects a non-positive installationId", async () => {
    await expect(
      mintInstallationToken({ installationId: 0, repository: "joelepper-netlify/tapestry-sandbox-site" }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("raises BAD_CONFIG when GITHUB_APP_PRIVATE_KEY is missing", async () => {
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    await expect(mintInstallationToken(VALID_REQUEST)).rejects.toMatchObject({
      code: "BAD_CONFIG",
    });
  });

  it("raises BAD_CONFIG when GITHUB_APP_ID is missing", async () => {
    delete process.env.GITHUB_APP_ID;
    await expect(mintInstallationToken(VALID_REQUEST)).rejects.toMatchObject({
      code: "BAD_CONFIG",
    });
  });

  it("does not leak the token into process.env after minting", async () => {
    stubGoodAuth();
    await mintInstallationToken(VALID_REQUEST);

    // Scan all env values for the minted token string
    const leaked = Object.values(process.env).some(
      (v) => typeof v === "string" && v.includes(FAKE_TOKEN),
    );
    expect(leaked).toBe(false);
  });

  it("does not leak the App private key in any response field", async () => {
    stubGoodAuth();
    const result = await mintInstallationToken(VALID_REQUEST);
    const resultStr = JSON.stringify(result);
    // Private key sentinel must not appear in the returned object
    expect(resultStr).not.toContain("MOCK");
    expect(resultStr).not.toContain("PRIVATE KEY");
  });

  it("initialises createAppAuth with the correct appId", async () => {
    stubGoodAuth();
    await mintInstallationToken(VALID_REQUEST);
    expect(createAppAuth).toHaveBeenCalledWith(
      expect.objectContaining({ appId: 999 }),
    );
  });
});
