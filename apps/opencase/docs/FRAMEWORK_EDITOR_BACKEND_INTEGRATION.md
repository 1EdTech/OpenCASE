# OpenCASE Backend Integration Guide (for a Framework Editor)

This document is intended as **integration context** for a separate “framework editor / visual flow editor” that:

- edits frameworks locally
- converts them to **1EdTech CASE** format
- uses **OpenCASE** as the backend for persistence + serving via the CASE Provider API

---

## What this project provides

OpenCASE exposes these relevant HTTP surfaces:

- **Better Auth (in-process)**: `{publicBaseUrl}/api/auth` — sessions, OAuth token issuance, JWKS, SSO callbacks (SQLite at `data/auth.sqlite`)
- **CASE Provider API (read-only, spec-aligned)**: `/ims/case/v1p1/*` (and v1p0 in the project, but v1p1 is the primary path in `src/interfaces/http/server.ts`)
- **Non-standard Management API (write operations + tenant admin)**: `/management/*` (create/import CFPackage bundles + update/delete CASE entities + tenant management)

All framework data is persisted **to disk** under `data/tenants/<tenantId>/v1p1/...` (and/or `v1p0`).

---

## Base URL and discovery

- **Default server base URL**: `http://localhost:8080` (via Traefik in the monorepo: `http://localhost:3000`)
- **OpenAPI discovery (no auth)**:
  - `GET /ims/case/v1p1/discovery/imscasev1p1_openapi3_v1p0.json`
- **Better Auth**:
  - Base: `{publicBaseUrl}/api/auth`
  - JWKS: `{publicBaseUrl}/api/auth/jwks`
  - Token: `POST {publicBaseUrl}/api/auth/oauth2/token`

---

## Authentication requirements (what your editor must do)

### Summary

- **Management and CASE Provider routes** accept either:
  - a Better Auth **session cookie** (`credentials: 'include'`), or
  - `Authorization: Bearer <JWT>` (resource access token from OAuth `client_credentials`)
- Browser Editor auth uses **session cookies** via the Better Auth client — **not** `oidc-client-ts` / Authorization Code + PKCE.
- Machine clients (API keys) use **client_credentials** at `/api/auth/oauth2/token` with `resource` = `AUTH_CASE_RESOURCE` (default `{publicBaseUrl}/ims/case`).

### Browser SPA: Better Auth session

The OpenCASE Editor signs in through Better Auth (`/api/auth`) and calls OpenCASE with cookie credentials. There is no separate IdP redirect for local email/password login. Per-tenant upstream SSO (Auth0, campus IdP, etc.) is configured in the Editor SSO dialog / management API — see [AUTH0_SSO.md](../../../docs/AUTH0_SSO.md).

Typical SPA requirements:

- Use the Better Auth client (or equivalent) against `{publicBaseUrl}/api/auth`
- Send `credentials: 'include'` on `/management/*` and `/ims/case/*` requests
- Do **not** embed a `client_secret` in the frontend
- Do **not** use `oidc-client-ts` against a Keycloak-style realm URL

#### Tenants = organizations

- Each OpenCASE tenant is a Better Auth **organization**; **slug = `tenantId`**
- Membership roles: `viewer` | `author` | `admin` | `system-admin` (map to `case.*` scopes)
- Active organization / `tenantId` on the session or JWT must match URL `:tenantId` on management routes

#### Resource JWT contract (API keys / Bearer)

OpenCASE validates Bearer JWTs with:

- **issuer**: `{publicBaseUrl}/api/auth` (or `OIDC_ISSUER_URL`)
- **signature**: Better Auth JWKS (`/api/auth/jwks`)
- **aud**: `AUTH_CASE_RESOURCE` (default `{publicBaseUrl}/ims/case`)
- **tenantId**: required claim for tenant-scoped operations
- **scope**: space-separated `case.*` used by management authorization

Mint a token for an API key:

```http
POST {publicBaseUrl}/api/auth/oauth2/token
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials
&client_id=...
&client_secret=...
&resource={publicBaseUrl}/ims/case
```

Password grant is **not** supported.

### Alternative: BFF / token broker

If you don’t want the SPA to call OpenCASE directly, put a small **backend-for-frontend (BFF)** in front:

- SPA keeps a cookie session with your app (or Better Auth)
- BFF calls OpenCASE using `client_credentials` (keeps `client_secret` on the server)
- BFF proxies `/ims/case/*` + the write operations needed by the editor

### Dev/Postman note

For Postman, obtain a token with `client_credentials` against `/api/auth/oauth2/token` (include `resource`). See `POSTMAN_TESTING_GUIDE.md`.

### Tenant scoping behavior

- For **management routes** (e.g. `/management/tenants/:tenantId/...`), controllers enforce **tenant mismatch protection**: the `tenantId` in the session/token must match the `:tenantId` in the URL.
- For **CASE read routes** (`/ims/case/v1p1/...`), the tenant is derived from the authenticated principal’s `tenantId`.

### Scopes (what’s enforced in code)

Scopes appear on resource JWTs (and are derived from membership roles for sessions), and **some** endpoints enforce them:

- `case.admin` is enforced for:
  - `GET /management/tenants`
  - `POST /management/tenants`
- Other management endpoints are currently protected by:
  - a valid session or JWT
  - tenant mismatch protection (token/session tenantId must match URL tenantId)

As of the current code, the write endpoints for updating CASE entities:

- `PUT/DELETE /management/tenants/:tenantId/ims/case/v1p1/CFDocuments/:id` (or `v1p0`)
- `PUT/DELETE /management/tenants/:tenantId/ims/case/v1p1/CFItems/:id` (or `v1p0`)
- `PUT/DELETE /management/tenants/:tenantId/ims/case/v1p1/CFAssociations/:id` (or `v1p0`)

do **not** additionally require `case.write` at the router level (they still require a valid principal and correct tenant).
---

## How to list and consume frameworks (read side)

### Option A (recommended for editors): list CFPackages via Management API

**List CFPackages for a tenant (non-standard)**

- `GET /management/tenants/{tenantId}/CFPackages?caseVersion=1.1`
- Returns metadata including `sourcedId` (document id) + `caseVersion`.

Use this to drive your editor’s “open framework” picker.

### Option B (CASE standard listing): list CFDocuments

**List CFDocuments**

- `GET /ims/case/v1p1/CFDocuments`
- This is the CASE provider listing endpoint (read-only).

### Load a framework for editing/viewing

If your editor wants the entire framework in one request (document + items + associations + rubrics + definitions):

**Get CFPackage (complete bundle)**

- `GET /ims/case/v1p1/CFPackages/{documentSourcedId}`

This is usually the simplest “open framework” call for an editor UI.

---

## How to create or edit frameworks (write side)

### Key design point: versioned “bundle writes”

OpenCASE stores each framework as **versioned files on disk**. Each write produces a new version file like:

`data/tenants/<tenantId>/v1p1/frameworks/<docId>/<docId>_v0001.json`

This means you can implement editing in two main ways:

- **Bundle publish approach (best for “save/publish” from an editor)**:
  - send a full bundle (document + items + associations + rubrics + definitions)
  - OpenCASE writes a **new immutable version**
- **Entity update approach (best for small edits to existing IDs)**:
  - update a single CFDocument / CFItem / CFAssociation
  - OpenCASE rewrites the framework bundle as a new version, but only changes the targeted entity

### Create / publish a full framework bundle (supports adding NEW items/associations)

**Endpoint**

- `POST /management/tenants/{tenantId}/ims/case/v1p1/CFPackages`
  - (or v1p0): `POST /management/tenants/{tenantId}/ims/case/v1p0/CFPackages`

**Body shape expected by OpenCASE** (official CASE v1p1 CFPackage format)

```json
{
  "CFDocument": { /* CASE CFDocument JSON */ },
  "CFItems": [ /* CASE CFItem JSON[] */ ],
  "CFAssociations": [ /* CASE CFAssociation JSON[] */ ],
  "CFRubrics": [ /* CFRubric[] (passed through) */ ],
  "CFDefinitions": { /* CFDefinitions (optional, passed through) */ }
}
```

**Important**

- The CFDocument’s `identifier` determines the framework id (`docId`) used in:
  - `/ims/case/v1p1/CFDocuments/{docId}`
  - `/ims/case/v1p1/CFPackages/{docId}`
- Calling this endpoint again with the same `CFDocument.identifier` will create **another** version on disk (i.e., “publish new revision”).
- **Schema note**: OpenCASE validates against the CASE CFPackage schema. Minimal requirements that often trip up test payloads:
  - `CFDocument.creator` is required
  - every `identifier` must be a **UUID**
  - each CFItem requires `uri`, `lastChangeDateTime`, and a `CFDocumentURI` link object
  - each CFAssociation requires `uri`, `lastChangeDateTime`, plus `originNodeURI` and `destinationNodeURI` link objects (not plain `originNode` / `destinationNode` strings)

### Import a framework bundle from a remote endpoint (optional)

**Endpoint**

- `POST /management/tenants/{tenantId}/ims/case/v1p1/CFPackages/import`
  - (or v1p0): `POST /management/tenants/{tenantId}/ims/case/v1p0/CFPackages/import`

**Body**

```json
{
  "endpointUrl": "https://example.org/ims/case/v1p1/CFPackages/<docId>",
  "accessToken": "optional bearer token to fetch the remote package",
  "validateSchema": false,
  "schemaName": "optional schema name override"
}
```

Returns `{ docId, version }` on success.

### Update existing entities (only works for existing IDs)

These are non-standard endpoints meant for editor-style updates.

**Update CFDocument**

- `PUT /management/tenants/{tenantId}/ims/case/v1p1/CFDocuments/{docId}`
  - (or v1p0): `PUT /management/tenants/{tenantId}/ims/case/v1p0/CFDocuments/{docId}`
- Body: **raw CFDocument JSON** (not wrapped)

**Update CFItem**

- `PUT /management/tenants/{tenantId}/ims/case/v1p1/CFItems/{itemId}`
  - (or v1p0): `PUT /management/tenants/{tenantId}/ims/case/v1p0/CFItems/{itemId}`
- Body: **raw CFItem JSON**

**Update CFAssociation**

- `PUT /management/tenants/{tenantId}/ims/case/v1p1/CFAssociations/{associationId}`
  - (or v1p0): `PUT /management/tenants/{tenantId}/ims/case/v1p0/CFAssociations/{associationId}`
- Body: **raw CFAssociation JSON**

**Delete**

- `DELETE /management/tenants/{tenantId}/ims/case/v1p1/CFDocuments/{docId}`
- `DELETE /management/tenants/{tenantId}/ims/case/v1p1/CFItems/{itemId}`
- `DELETE /management/tenants/{tenantId}/ims/case/v1p1/CFAssociations/{associationId}`
- `DELETE /management/tenants/{tenantId}/ims/case/v1p1/CFPackages/{docId}` (delete entire framework bundle)

**Note on CASE version selection for write operations**

- For **mutation** endpoints (POST/PUT/DELETE), the CASE version is explicit in the path (`.../ims/case/v1p0/...` or `.../ims/case/v1p1/...`).
- For **GET list** endpoints (e.g. `GET /management/tenants/{tenantId}/CFPackages`), `caseVersion=1.0|1.1` remains an optional query filter.

**Note on “creating” new items/associations**

There is no dedicated `POST /CFItems` or `POST /CFAssociations` management endpoint in the current server. To add new items/associations, use the **bundle publish** endpoint:

- `POST /management/tenants/{tenantId}/ims/case/v1p1/CFPackages`

### Recommended editor workflow

- **Open**:
  - `GET /management/tenants/{tenantId}/CFPackages?caseVersion=1.1`
  - `GET /ims/case/v1p1/CFPackages/{docId}`
- **Edit in UI** (local state)
- **Save**:
  - for “publish revision / adds new nodes/edges”: `POST /management/tenants/{tenantId}/ims/case/v1p1/CFPackages` with full bundle
  - for “edit an existing node/edge”: `PUT /management/tenants/{tenantId}/ims/case/v1p1/CFItems/{id}` / `.../CFAssociations/{id}` / `.../CFDocuments/{id}`
- **Refresh/canonicalize**:
  - re-fetch `GET /ims/case/v1p1/CFPackages/{docId}` after saving so the UI state matches persisted data

---

## Data model notes (what your editor should map to)

- **Framework**: CASE `CFDocument` (id = `sourcedId`)
- **Nodes**: CASE `CFItem` (id = `sourcedId`)
- **Edges**: CASE `CFAssociation` (id = `sourcedId`)
  - edges point at items via `originNodeURI.identifier` and `destinationNodeURI.identifier`

---

## Operational notes

- Persistence is file-based; if you want isolated environments, use separate `CASE_DATA_DIR` values or separate tenantIds.
- CORS is permissive in `src/interfaces/http/server.ts` (useful for local dev from a separate editor app).

---

## Sign-in tenant

Every user signs in to one OpenCASE tenant: `DEFAULT_TENANT_ID` (`OPENCASE_DEFAULT_TENANT_ID` in the editor), or `system` when that is empty. The Editor uses a Better Auth session bound to that organization (slug = tenantId). There is no tenant picker or tenant lookup endpoint.
