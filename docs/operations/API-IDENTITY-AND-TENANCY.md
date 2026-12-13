# API identity and tenant setup

The API now supports OIDC access-token verification and tenant-scoped project listing/creation.

## Required environment

Set the following values in the API runtime:

- `DATABASE_URL`: PostgreSQL connection string.
- `OIDC_ISSUER`: exact issuer URL expected in the token.
- `OIDC_AUDIENCE`: API audience expected in the token.
- `OIDC_JWKS_URL`: HTTPS URL for the provider's JSON Web Key Set.
- `AGENTHUB_TENANT_CLAIM`: claim containing the tenant UUID; defaults to `tenant_id`.
- `DATABASE_POOL_MAX`: optional pool limit; defaults to 10.

The guard accepts signed RS256 or ES256 JWTs only. It validates signature, issuer, audience and expiry through the provider JWKS. It fails closed when OIDC is not configured. Never place client secrets or private keys in this repository.

## Endpoints

- `GET /v1/health`: liveness.
- `GET /v1/health/ready`: dependency readiness.
- `GET /v1/projects`: list projects for the authenticated tenant.
- `POST /v1/projects`: create a project for the authenticated tenant.

Project creation requires owner, admin or engineer membership. Viewer membership is read-only.

## Tenant security

The API does not trust a caller-supplied tenant header. It obtains the tenant UUID from the verified token, starts a database transaction, applies `SET LOCAL` through PostgreSQL `set_config(..., true)`, resolves the external subject to a provisioned user, and verifies membership before running tenant-scoped queries. PostgreSQL row-level security remains enabled as a second boundary.

A verified token is not sufficient by itself: the subject must already exist in `users` and have a row in `memberships` for the selected tenant. User and membership provisioning is an operator-controlled onboarding step and is not exposed as a public API.

## Current limits

This is the first authenticated vertical slice, not production identity lifecycle management. There is no self-service signup, invitation flow, tenant bootstrap UI, role administration, OIDC logout/session management, refresh-token storage, or provider-specific claim mapping UI. These must be completed and security-reviewed before production onboarding.
