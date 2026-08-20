# AGENT.md — Tapestry Sandbox Agent Interface

This document describes how agents interact with the tapestry-sandbox-site control plane.

---

## Token minting — POST /.netlify/functions/mint-token

Agents receive a short-lived GitHub App installation token from the control plane.
The App private key never leaves the control plane.
The token is returned in the HTTP response body only — it is NOT injected into
any environment variable, secret store, or log.

### Request

```
POST /.netlify/functions/mint-token
Content-Type: application/json

{
  "installationId": <number>,   // GitHub App installation ID
  "repository": "<owner>/<repo>" // single target repo
}
```

### Response (200 OK)

```json
{
  "token": "ghs_...",
  "expiresAt": "2026-08-20T12:00:00Z",
  "repository": "owner/repo"
}
```

### Error shapes

| HTTP | code               | Meaning                                    |
|------|--------------------|--------------------------------------------|
| 400  | INVALID_REQUEST    | Malformed body, bad repository format, or non-positive installationId |
| 403  | REPO_NOT_ALLOWED   | Repository is not in the token allowlist   |
| 500  | BAD_CONFIG         | Control-plane misconfiguration (not agent's fault) |
| 500  | —                  | Unexpected internal error                  |

---

## Permitted uses of the minted token

The token carries these GitHub App permission scopes — no more:

| Scope          | Level |
|----------------|-------|
| contents       | write |
| pull_requests  | write |

### Allowed operations

- Create and push to branches whose names match `task/<id>/*`.
- Open pull requests targeting `main`.
- Read repository contents.

### Prohibited operations

Do NOT use this token to:
- **Merge pull requests.** Merge authority belongs to the evaluator/orchestrator,
  not the agent. Branch protection rules on `main` enforce this server-side.
- Write to `main` directly.
- Create, modify, or delete repo settings, webhooks, secrets, or actions.
- Access any repository not returned in the response's `repository` field.

### Token lifetime

Tokens expire in ≤ 1 hour (GitHub maximum for installation tokens).
Request a new token at the start of each task execution; do not cache tokens
across task boundaries.

---

## Security properties

- The GitHub App private key exists only as an env var on the Netlify control-plane.
  It is inaccessible from the agent/sandbox environment.
- A value-based scan of the agent's `process.env` must find no token string
  after a mint call — the token travels only in HTTP response bodies.
- The allowlist (`TAPESTRY_REPO_ALLOWLIST` env var on the control plane, or the
  compiled-in default `joelepper-netlify/tapestry-sandbox-site`) prevents token
  minting for arbitrary repos.
- Permissions are narrowed at mint time; even if the App installation has broader
  scopes, the returned token is restricted to `contents:write, pull_requests:write`.

---

## Repo allowlist management

The control-plane operator sets `TAPESTRY_REPO_ALLOWLIST` as a comma-separated list
of `owner/repo` strings in the Netlify environment.  An absent or empty var falls back
to the compiled-in default (`joelepper-netlify/tapestry-sandbox-site`).
