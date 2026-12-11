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

### Keycloak OIDC Authentication

OpenCASE delegates authentication to **Keycloak** (external OIDC provider). OpenCASE does not issue tokens itself.

Browser SPAs should use **Authorization Code with PKCE** via Keycloak's OIDC endpoints:

- `GET {issuer}/protocol/openid-connect/auth` - Authorization endpoint
- `POST {issuer}/protocol/openid-connect/token` - Token endpoint
- `GET {issuer}/.well-known/openid-configuration` - OIDC discovery

Where `{issuer}` is your Keycloak realm URL (e.g. `https://YOUR_DOMAIN/realms/opencase`).

For server-to-server use, configure a Keycloak service account with **Client Credentials** grant type.

See the [Backend Integration Guide](FRAMEWORK_EDITOR_BACKEND_INTEGRATION.md) for detailed authentication setup including PKCE flow, token contract, and tenant scoping.

### Scopes / Roles

OpenCASE uses Keycloak client roles to control access:

| Scope | Description | Use Cases |
|-------|-------------|-----------|
| `case.read` | Read-only access to CASE entities | Management list/get frameworks, licenses, definitions |
| `case.write` | Read and write access to CASE entities | Creating/updating/deleting frameworks; CGE search/import proxies |
| `case.owner` | Per-tenant administrator | Manage members, OpenCASE API keys, CGE credentials |
| `case.admin` | System-wide administrator | Create/list tenants (`tenant-system` client) |

**Scope Hierarchy** (enforced in middleware):
- `case.owner` implies `case.write` and `case.read`
- `case.write` implies `case.read`
- `case.admin` is orthogonal (system tenant only; does not imply tenant scopes)

**Member roles** (client roles on the tenant client, set via `/management/tenants/{tenantId}/members`):

| Role | Scopes |
|------|--------|
| `viewer` | `case.read` |
| `author` | `case.read`, `case.write` |
| `admin` | `case.read`, `case.write`, `case.owner` |
| `system-admin` | `case.read`, `case.write`, `case.owner`, `case.admin` |

Scopes are the permissions the API checks; roles are what users are assigned. Each role is a Keycloak composite of its scopes, and a user is assigned only the role, so Keycloak shows one OpenCASE role per user. At startup OpenCASE removes the scope roles that earlier versions also assigned directly.

Only a System Admin can grant `system-admin`, or change or delete a user who has it. The bootstrap admin (`KEYCLOAK_SYSTEM_ADMIN_EMAIL`) is given `system-admin` again on every startup.

### JWT Token Claims

Keycloak-issued access tokens are JWTs containing:

- `iss` - Issuer (must match the Keycloak realm URL)
- `aud` / `azp` - Audience / authorized party (must match the tenant client id)
- `tenantId` - Tenant identifier (injected by Keycloak mapper, required for tenant-scoped operations)
- `scope` - Space-separated list of granted scopes (from client roles)
- `org_id` - Optional SSO org claim; unused (CASE Global does not need it) and a candidate for removal; claim name configurable via `SSO_ORG_CLAIM`
- `sub` - Subject (user ID for authorization_code flow, client ID for client_credentials)

### Tenancy model

OpenCASE uses a **single Keycloak realm** with **one OAuth client per tenant** (`tenant-{tenantId}`). JWT `tenantId` must match the URL `:tenantId` on all management routes.

---

## Configuration

### Environment variables

| Variable | Description | Default |
|-|-|-|
| PORT | HTTP port | 8080 |
| CASE_DATA_DIR | Root of data directory | ./data |
| JWT_PUBLIC_KEY | RSA public key for validation | none |
| JWT_ISSUER | JWT issuer | example-issuer |
| JWT_AUDIENCE | JWT audience | example-audience |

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
    "email": "admin@new-tenant-id.local",
    "password": "auto-generated-password"
  }
}
```

When a tenant is created, an admin account is automatically created with:
- Email: `admin@{tenantId}.local`
- Auto-generated password (returned in response)
- Role: `admin`
- Scopes: `case.read`, `case.write`, `case.owner`

#### Member Management (Keycloak)

**Required Scope:** `case.owner`

Members are Keycloak users with client roles on `tenant-{tenantId}`.

**List members:**
```bash
GET /management/tenants/{tenantId}/members
Authorization: Bearer {access_token}
```

Lists every user in the realm. Users without a role on this tenant have `role: null` and `scopes: []`.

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

Roles: `viewer` | `author` | `admin` | `system-admin` (maps to scopes as above).

**Update member role:**
```bash
PATCH /management/tenants/{tenantId}/members/{userId}
Authorization: Bearer {access_token}
Content-Type: application/json

{ "role": "admin" }
```

`"role": null` removes the user's roles. The user stays listed with no role, and ensure-self won't give them one back.

**Delete member** (deletes the Keycloak user; you can't delete your own account):
```bash
DELETE /management/tenants/{tenantId}/members/{userId}
Authorization: Bearer {access_token}
```

A deleted user who can still sign in through SSO comes back as a new user and gets the default role. Set their role to `null` to keep them out.

**ensure-self** (no `case.*` scope; only in the `DEFAULT_TENANT_ID` tenant, `system` by default):
```bash
POST /management/tenants/{tenantId}/members/ensure-self
Authorization: Bearer {access_token}
```

Assigns default `author` roles on first login to a user who has no role and has never had one (tracked in the `opencaseRoleProvisioned` user attribute). Returns `status: "assigned"` when it did; the caller should then refresh its access token so the JWT includes the new scopes.

#### OpenCASE API Keys

**Required Scope:** `case.owner`

```bash
GET/POST /management/tenants/{tenantId}/api-keys
DELETE /management/tenants/{tenantId}/api-keys/{keyId}
```

Each key is a Keycloak confidential client with `client_credentials` and `case.read`.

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
`CGE_CREDENTIALS_ENCRYPTION_KEY` before storing credentials.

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
