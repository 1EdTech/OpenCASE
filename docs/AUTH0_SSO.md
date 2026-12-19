# Per-tenant SSO (Auth0 and institutional IdPs)

OpenCASE uses **Better Auth** (in-process) for identity. Upstream providers such as Auth0 or a campus IdP are registered **per tenant** from the Editor — not through a separate identity-console procedure.

## How It Works

1. A tenant admin opens **SSO** from the Editor user menu.
2. They add an **OIDC** connection (Auth0, Okta, Entra ID OIDC, etc.) with issuer, client id, client secret, and email domain(s).
3. The API returns a **redirect URI**. Paste that into the upstream IdP as an allowed callback URL.
4. Users sign in with that provider (login screen `?providerId=…`, or a future SSO button list).

Institutional **SAML** uses the same Better Auth SSO plugin; OIDC is the path covered by the current Editor dialog. SAML can be registered via the Better Auth SSO API with the same organization link.

```mermaid
flowchart LR
  Admin[Tenant admin] -->|SSO dialog| Editor
  Editor -->|POST /management/.../sso/oidc| OpenCASE
  OpenCASE -->|ssoProvider row + organizationId| SQLite[(auth.sqlite)]
  User[End user] -->|signIn.sso providerId| OpenCASE
  OpenCASE -->|OIDC code flow| Auth0[Auth0 or campus IdP]
```

## Prerequisites

- OpenCASE is running (see [Get Started](GET_STARTED.md))
- You have an Auth0 (or other OIDC) application
- You know your OpenCASE public URL (e.g. `https://opencase.example.com`)

## Step 1 — Create an application in Auth0

1. Create a **Regular Web Application** in Auth0.
2. Set **Allowed Callback URLs** to the redirect URI shown by the OpenCASE SSO dialog after you save the connection (shape: `https://YOUR_DOMAIN/api/auth/sso/callback/{providerId}`).
3. Set **Allowed Logout URLs** / **Allowed Web Origins** to `https://YOUR_DOMAIN`.
4. Copy **Domain**, **Client ID**, and **Client Secret**.

## Step 2 — Register the connection in OpenCASE

1. Sign in to the Editor as a tenant admin (or system admin).
2. Open the user menu → **SSO**.
3. Add OIDC:
   - **providerId**: short id (e.g. `auth0`)
   - **issuer**: `https://YOUR_TENANT.auth0.com/`
   - **domain**: email domain(s) this IdP covers (e.g. `example.com`)
   - **clientId** / **clientSecret**: from Auth0
   - Prefer filling **authorization**, **token**, and **jwks** endpoints explicitly (Auth0: `/authorize`, `/oauth/token`, `/.well-known/jwks.json`). If you omit them, OpenCASE runs OIDC discovery and temporarily trusts the issuer origin for that registration.
4. Copy the returned **redirectURI** into Auth0 if you have not already.

If discovery still fails with “Untrusted OIDC discovery URL”, add the Auth0 origin to `AUTH_TRUSTED_ORIGINS` in `.env` (comma-separated), e.g. `http://localhost:3000,https://YOUR_TENANT.us.auth0.com`, then restart.

## Step 3 — Sign in

- Email/password continues to work unless you disable it later.
- The login screen lists **Sign in with …** buttons for each registered provider (from `GET /management/tenants/{tenantId}/sso/login-options`, unauthenticated).
- You can also deep-link: `/#/login?providerId=auth0` (uses the `providerId` you chose when registering).
- First successful SSO login creates the user (JIT) and assigns the default **author** role via ensure-self for the default tenant.

## API (automation)

```http
GET    /management/tenants/{tenantId}/sso
POST   /management/tenants/{tenantId}/sso/oidc
DELETE /management/tenants/{tenantId}/sso/{providerId}
```

Requires `case.owner` or `case.admin` (tenant **admin** or **system-admin**). Cross-tenant edits are rejected: a provider is linked to one organization (tenant).

> **Note:** Better Auth’s SSO plugin only allows organization roles `owner` or `admin` to call its register API. OpenCASE stores `system-admin` membership as `owner,system-admin` so the bootstrap system admin can register providers. Restart OpenCASE after upgrading so bootstrap refreshes that membership row.

## Notes

- Deleting a provider removes the SSO configuration and linked `account` rows for that `providerId`; it does not revoke sessions already issued through that IdP.
- Recreating a provider (same or new `providerId`) for an email that already exists locally (password user or prior SSO) **links** the new IdP identity to that user. If you see `error=account not linked` on the login URL, rebuild/restart OpenCASE so linking is enabled, then try again.
- Password change is hidden for federated (SSO-only) accounts.
- There is no Keycloak Admin Console step and no realm-wide broker.
