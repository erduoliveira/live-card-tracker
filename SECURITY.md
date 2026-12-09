# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Live Card Tracker, please **do not** open a public GitHub issue.

Instead, report it privately using GitHub's **Security Advisories** ("Report a vulnerability" under the repository's **Security** tab), including:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Any suggested mitigation if you have one

We will acknowledge reports as quickly as possible and coordinate a fix before public disclosure.

## Security Architecture Notes

Live Card Tracker handles sensitive financial metadata via Plaid. When self-hosting, keep the following design properties and operational practices in mind:

- **Plaid access tokens at rest**: Encrypted with **AES-256-GCM** (`apps/api/src/crypto/token-cipher.ts`) using `TOKEN_ENCRYPTION_KEY`. Keep this 32-byte key in a secret manager and never commit it.
- **Session refresh tokens**: Stored as **SHA-256 hashes** only (`sessions.refreshTokenHash`), with token rotation and reuse detection that revokes active sessions on suspected theft.
- **Plaid webhook verification**: Incoming webhooks are verified against Plaid's signed `Plaid-Verification` JWT and raw request body SHA-256 hash (`apps/api/src/plaid/webhook-verification.ts`).
- **Environment guard**: The API and worker refuse to start if `APP_ENV`, `PLAID_ENV`, and `EXPECTED_DATABASE_HOST` disagree, preventing accidental cross-environment writes between sandbox and production.
- **HTTPS required in production**: Always serve the API behind TLS (HTTPS) when running outside local development.
