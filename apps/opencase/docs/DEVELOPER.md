# OpenCASE — Developer Guide

Technical reference for developers working on or integrating with the OpenCASE publishing server.

For a non-technical overview, see the [OpenCASE README](../README.md).

---

## Getting Started

### Install dependencies

```bash
npm install
```

### Run in dev mode

```bash
npm run dev
```

API is available at: http://localhost:8080

#### Health check:

```
GET /health
```

### Build for production

```bash
npm run build
npm start
```

### Using Docker

```bash
docker-compose up --build
```

Mount your CASE data at: `./data:/app/data`

---

## Architecture

### Clean Architecture Layers

```
src/
domain/         # Entities, VOs, domain services
application/    # Use-cases (queries + commands)
infrastructure/ # File persistence, auth, logging, schema validation
interfaces/     # HTTP controllers, Express routes, middleware
main.ts         # Bootstrap + DI container
```

Separation of concerns lets you:

- Swap persistence (file to database)
- Add transport layers (GraphQL, gRPC)
- Extend domain logic without touching controllers

### Architecture Snapshot

```text
Domain
├── CFDocument
├── CFItem
├── CFAssociation
└── CFPackage

Application
├── CreateFramework
└── GetCFPackage

Infrastructure
├── FileFrameworkStore
└── FileCFPackageRepository

Interfaces
├── Admin controllers
└── Public CASE v1.0 / v1.1 controllers
```

Loose coupling means you can replace any layer independently.

---

## Data Layout

Framework data is stored as versioned files on disk:

```
data/
  tenants/
    demo/
      v1p1/
        frameworks/
          doc-123/
            doc-123_v0001.json
            doc-123_v0002.json
        indexes/
          documents.json
          document-versions.json
          items.json
          associations.json
```

Each framework file contains:

```json
{
  "CFDocument": { ... },
  "CFItems": [ ... ],
  "CFAssociations": [ ... ],
  "CFRubrics": [ ... ]
}
```

---

## Authentication & Authorization

### Better Auth (in-process)

OpenCASE uses **Better Auth** in-process (SQLite at `data/auth.sqlite` by default). Auth HTTP surface:

- Base path: `{publicBaseUrl}/api/auth`
- OAuth token (API keys): `POST {publicBaseUrl}/api/auth/oauth2/token` with `grant_type=client_credentials` and `resource={publicBaseUrl}/ims/case` (or `AUTH_CASE_RESOURCE`)

**Editor (browser):** session cookies via Better Auth client (`credentials: 'include'`). No `oidc-client-ts` / PKCE redirect flow.

**Server-to-server:** tenant API keys are OAuth confidential clients; exchange `client_id` / `client_secret` at the token endpoint above for a Bearer JWT.

See the [Backend Integration Guide](FRAMEWORK_EDITOR_BACKEND_INTEGRATION.md) for the session + resource JWT contract. Per-tenant SSO is documented in [AUTH0_SSO.md](../../../docs/AUTH0_SSO.md).

### Scopes / Roles

OpenCASE checks `case.*` scopes on management routes. Member roles on a tenant organization map to those scopes:

| Scope | Description | Use Cases |
|-------|-------------|-----------|
| `case.read` | Read-only access to CASE entities | Management list/get frameworks, licenses, definitions |
| `case.write` | Read and write access to CASE entities | Creating/updating/deleting frameworks; CGE search/import proxies |
| `case.owner` | Per-tenant administrator | Manage members, OpenCASE API keys, CGE credentials, SSO |
| `case.admin` | System-wide administrator | Create/list tenants |

**Scope Hierarchy** (enforced in middleware):
- `case.owner` implies `case.write` and `case.read`
- `case.write` implies `case.read`
- `case.admin` is orthogonal (does not by itself imply tenant scopes)

**Member roles** (organization membership roles, set via `/management/tenants/{tenantId}/members`):

| Role | Scopes |
|------|--------|
| `viewer` | `case.read` |
| `author` | `case.read`, `case.write` |
| `admin` | `case.read`, `case.write`, `case.owner` |
| `system-admin` | `case.read`, `case.write`, `case.owner`, `case.admin` |

Scopes are what the API checks; roles are what members are assigned. Only a System Admin can grant `system-admin`, or change or delete a user who has it. Bootstrap uses `AUTH_SYSTEM_ADMIN_EMAIL` / `ADMIN_PASSWORD` (or `AUTH_SYSTEM_ADMIN_PASSWORD`).

### JWT Token Claims

Access tokens from Better Auth (`client_credentials` / resource JWT) include:

- `iss` - Issuer (`{publicBaseUrl}/api/auth`)
- `aud` - Audience (`AUTH_CASE_RESOURCE`, default `{publicBaseUrl}/ims/case`)
- `tenantId` - Tenant identifier (**required** for tenant-scoped operations; organization slug)
- `scope` - Space-separated `case.*` (and member role labels when present)
- `org_id` - Optional SSO org claim; unused (CASE Global does not need it) and a candidate for removal; claim name configurable via `SSO_ORG_CLAIM`
- `sub` - Subject (user id for interactive tokens, client id for `client_credentials`)

### Tenancy model

Tenants are **Better Auth organizations**; organization **slug = `tenantId`**. JWT / session `tenantId` must match the URL `:tenantId` on all management routes.

---

## Configuration

### Environment variables

| Variable | Description | Default |
|-|-|-|
| PORT | HTTP port | 8080 |
| CASE_DATA_DIR | Root of data directory | ./data |
| BETTER_AUTH_SECRET | Better Auth signing secret (≥32 chars) | (required in production) |
| AUTH_DATABASE_PATH | Better Auth SQLite path | `data/auth.sqlite` |
| AUTH_CASE_RESOURCE | JWT `aud` / OAuth `resource` for CASE API | `{publicBaseUrl}/ims/case` |
| AUTH_SYSTEM_ADMIN_EMAIL | Bootstrap system admin email | `system-admin@example.com` |
| ADMIN_PASSWORD | Bootstrap admin password (and shared default) | `admin` |

See `docs/env.example` for the full list (SMTP, trusted origins, CGE, SSO).

---

## API Overview

### Public CASE Provider (/ims/case/...)

Read-only. Follows the official spec.

```
GET /ims/case/v1p1/CFPackages/{id}
GET /ims/case/v1p1/CFDocuments
```

### CASE Entity Resources

- **CFDocuments**
- **CFItems**
- **CFAssociations**
- **CFRubrics**
- **CFPackages**
- Supports **fields filtering**, **pagination**, **sorting**, and **metadata filtering**
- Fully compatible with **CASE 1.0** and **CASE 1.1** REST bindings

### Management / Authoring API

Allows creation and updating of frameworks:

- `POST` /management/tenants/:tenantId/ims/case/v1p1/CFPackages
- `PUT`  /management/tenants/:tenantId/ims/case/v1p1/CFDocuments/:id
- `PUT`  /management/tenants/:tenantId/ims/case/v1p1/CFItems/:id
- `PUT`  /management/tenants/:tenantId/ims/case/v1p1/CFAssociations/:id

Each update generates a **new immutable version** on disk.

### Management API (/management/...)

The Management API provides extended functionality beyond the CASE standard. These endpoints allow you to:

- **Update and Delete** CASE entities (CFDocuments, CFItems, CFAssociations)
- **Manage Tenants** (create, list)
- **Manage User Accounts** (create, update, delete, list, manage memberships)
- **Manage OAuth Clients** (create, delete, list)
- **List Frameworks** for a tenant

All management endpoints require authentication and are scoped to the authenticated tenant.

#### CASE Entity Management

**Update CFDocument:**
```bash
PUT /management/tenants/{tenantId}/CFDocuments/{id}
Authorization: Bearer {access_token}
Content-Type: application/json

{
  "CFDocument": { /* Updated CFDocument */ }
}
```

**Delete CFDocument:**
```bash
DELETE /management/tenants/{tenantId}/CFDocuments/{id}
Authorization: Bearer {access_token}
```

Similar endpoints exist for:
- `PUT /management/tenants/{tenantId}/CFItems/{id}`
- `DELETE /management/tenants/{tenantId}/CFItems/{id}`
- `PUT /management/tenants/{tenantId}/CFAssociations/{id}`
- `DELETE /management/tenants/{tenantId}/CFAssociations/{id}`

**List Frameworks:**
```bash
GET /management/tenants/{tenantId}/frameworks?caseVersion=1.1
Authorization: Bearer {access_token}
```

#### Tenant Management

**Required Scope:** `case.admin`

**List All Tenants:**
```bash
GET /management/tenants
Authorization: Bearer {access_token}
```

**Create a New Tenant:**
```bash
POST /management/tenants
Authorization: Bearer {access_token}
Content-Type: application/json

{
  "tenantId": "new-tenant-id"
}
```

**Response:**
```json
{
  "status": "created",
  "tenantId": "new-tenant-id",
  "adminAccount": {
    "email": "admin@new-tenant-id.example.com",
    "password": "auto-generated-password"
  }
}
```

When a tenant is created, an admin account is automatically created with:
- Email: `admin@{tenantId}.example.com`
- Auto-generated password (returned in response)
- Role: `admin`
- Scopes: `case.read`, `case.write`, `case.owner`

#### Member Management

**Required Scope:** `case.owner`

Members are Better Auth users with an organization membership role on the tenant (slug = `tenantId`).

**List members:**
```bash
GET /management/tenants/{tenantId}/members
Authorization: Bearer {access_token}
```

Lists organization members for this tenant.

**Add member:**
```bash
POST /management/tenants/{tenantId}/members
Authorization: Bearer {access_token}
Content-Type: application/json

{
  "email": "user@example.com",
  "role": "author"
}
```

Roles: `viewer` | `author` | `admin` | `system-admin` (maps to scopes as above). Creates the user if needed and returns a temporary password when a new account was created.

**Update member role:**
```bash
PATCH /management/tenants/{tenantId}/members/{userId}
Authorization: Bearer {access_token}
Content-Type: application/json

{ "role": "admin" }
```

`"role": null` removes the membership for this tenant.

**Delete member** (removes membership and deletes the user account; you can't delete your own account):
```bash
DELETE /management/tenants/{tenantId}/members/{userId}
Authorization: Bearer {access_token}
```

A deleted user who can still sign in through SSO comes back as a new user and may get the default role via ensure-self.

**ensure-self** (interactive session or user token; only in the `DEFAULT_TENANT_ID` tenant, `system` by default):
```bash
POST /management/tenants/{tenantId}/members/ensure-self
Authorization: Bearer {access_token}
```

(Editor may call this with a session cookie instead of a Bearer token.) Assigns default `author` when the user has no membership yet. Returns `status: "assigned"` or `status: "unchanged"`. Refresh the session / access token after assignment so scopes update.

#### OpenCASE API Keys

**Required Scope:** `case.owner`

```bash
GET/POST /management/tenants/{tenantId}/api-keys
DELETE /management/tenants/{tenantId}/api-keys/{keyId}
```

Each key is a Better Auth OAuth confidential client with `client_credentials` and `case.read`. Exchange at `{publicBaseUrl}/api/auth/oauth2/token` with `resource` = `AUTH_CASE_RESOURCE` (default `{publicBaseUrl}/ims/case`).

#### CASE Global (CGE) credentials and proxies

**Configure a tenant connection** (`case.owner`):
```bash
GET/PUT/DELETE /management/tenants/{tenantId}/cge/credentials
POST /management/tenants/{tenantId}/cge/credentials/test
```

The CASE Global dialog on the Editor home screen manages the same settings. Each
tenant can connect to a different CASE Global deployment.

Create or update a connection:

```http
PUT /management/tenants/acme/cge/credentials
Content-Type: application/json

{
  "apiBaseUrl": "https://cge.example.com",
  "tokenUrl": "https://cge.example.com/realms/caseglobal/protocol/openid-connect/token",
  "clientId": "acme-opencase",
  "clientSecret": "..."
}
```

- `apiBaseUrl`, `tokenUrl`, and `clientId` are required.
- On update, omit `clientSecret` or send an empty value to retain the stored secret.
- `apiBaseUrl` and `tokenUrl` are not secrets and are returned by GET.
- `clientSecret` is encrypted at rest using `CGE_CREDENTIALS_ENCRYPTION_KEY` and is never returned.

Example GET response:

```json
{
  "configured": true,
  "clientIdMasked": "acme…case",
  "apiBaseUrl": "https://cge.example.com",
  "tokenUrl": "https://cge.example.com/realms/caseglobal/protocol/openid-connect/token",
  "updatedAt": "2026-07-16T18:00:00.000Z"
}
```

`POST .../credentials/test` uses the stored token URL and credentials to mint a
token. It does not call the coalition API.

**Use CGE** (`case.write`) — OpenCASE backend mints org tokens server-side using the tenant’s stored endpoint + credentials:
```bash
GET  /management/tenants/{tenantId}/cge/frameworks
GET  /management/tenants/{tenantId}/cge/frameworks/{frameworkId}
POST /management/tenants/{tenantId}/cge/subscriptions
POST /management/tenants/{tenantId}/cge/import
```

Import body example: `{ "frameworkId": "...", "sourceUri": "https://publisher/.../CFPackages/...", "subscribe": true }`.

`CGE_TOKEN_URL` and `CGE_API_BASE_URL` are optional deployment-wide fallbacks
for legacy tenant records that do not contain endpoint fields. New or updated
connections must provide both URLs. Always set
`CGE_CREDENTIALS_ENCRYPTION_KEY` before storing credentials
(`docker compose` supplies a local default when the variable is unset).

---

## Roadmap

- Full implementation of all CASE endpoints
- Automated index regeneration tool
- JSON Schema validation for admin payloads
- Optional read/write locking for concurrent edits
- Plugin system for alternate persistence engines (Mongo, Neo4j, S3)
- Certification test suite automation

---

## Contributing

Issues and PRs welcome — this is a reference implementation, so clarity over cleverness. If adding persistence engines or admin operations, follow the Clean Architecture boundaries.
