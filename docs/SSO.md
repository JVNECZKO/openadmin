# SSO / OpenID Connect

Admin → **SSO / OIDC** (`/admin/sso`) enables authorization-code login with PKCE.

## Configuration

- **Issuer** — HTTPS OIDC issuer with
  `/.well-known/openid-configuration`.
- **Client ID / Client Secret** — secret is encrypted and never rendered back.
- **Redirect URI** — must exactly match the IdP registration, normally
  `https://panel.example.com/login/oidc/callback`.
- **Włącz logowanie SSO** — adds the SSO button to the login page.

## Flow

1. `/login/oidc` creates a random state, nonce and PKCE verifier, stores them
   for 10 minutes and redirects to the authorization endpoint.
2. `/login/oidc/callback` exchanges the code at the token endpoint and verifies
   the ID token signature against JWKS (RS256/ES256), issuer, audience, expiry
   and nonce.
3. The verified e-mail must match an existing panel user exactly. Unknown
   e-mails are refused; no account is auto-provisioned.
4. Suspended accounts are refused. Local TOTP/passkey 2FA still applies.
5. A panel session is created and an audit `login.oidc` event is written.

## Team role mapping

For existing reseller team members, set a claim (default `groups`) and a JSON
map such as:

    {"openadmin-support":"support","openadmin-billing":"billing"}

The first matching group updates `team_role` and its permission list on each
successful SSO login. Unknown groups leave the current role unchanged. Normal
reseller owners, admins and customers are never promoted by this map.

The ID-token verifier has a direct test with a locally generated RSA key, JWKS
stub, nonce, audience and `email_verified` claims.

## Security properties

- State is single-use and expires after 10 minutes.
- PKCE S256 is always used.
- Client secret and OIDC tokens are never logged by the panel.
- `email_verified` must be `true`; missing/false is rejected.
- The IdP must use HTTPS; redirect URI is explicit rather than derived from the
  Host header.

## Limits

- No SAML or SCIM provisioning; role mapping applies only to existing reseller
  team members.
- No automatic user creation; invite the e-mail as a normal panel user first.
- JWKS is fetched on each callback; caching is a future optimization.
