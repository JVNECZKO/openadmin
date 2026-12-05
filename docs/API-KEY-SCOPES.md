# Scoped API keys

API keys can be limited to a subset of customer accounts in addition to
`read`/`write`/`admin` and an IP allowlist.

## Create

In **Admin → API Keys & MCP**, fill **Zakres klientów** with a comma-separated
list of customer usernames. Empty means the owner's normal scope:

- an admin key can see every account,
- a reseller key sees the reseller's customers,
- a user key sees that user.

The server validates that every requested username is inside the owner's scope;
a foreign username rejects the whole key.

## Action scopes

The key can also select `domains`, `email`, `files`, `customers`, `backups`,
`tickets`, `billing` or `dns`. An empty action list keeps the owner's normal
access; a non-empty list is deny-by-default for API paths outside those areas.
`read`/`write`/`admin` and the IP allowlist still apply independently.

## Enforcement

- `visibleUsers`, `visibleUsersPage`, `visibleDomains`, `ownedUsernames`,
  `canManageUser` and `canManageDomain` apply the key scope.
- `authenticate()` rejects a key whose action scope does not cover the requested
  API area (for example a domains-only key calling `/api/v1/email`).
- REST endpoints such as `/api/v1/domains` and CMD show-user commands therefore
  return only those customers.
- The scope is bound to the key, not to the owner account, and is visible in the
  key list.
- A scoped key may write only when it names exactly one customer; the request is
  then executed as that customer, never as the admin/reseller owner. A key with
  multiple customer scopes is read-only for writes.
- IP allowlists and read/write/admin scopes still apply independently.

## Limits

- The scope applies to customer/domain visibility and management helpers; every
  new API command must use those helpers to inherit it.
- A key with no scope remains broad within its owner's normal level.
- Secret rotation still requires creating a new key; the UI never displays a
  stored secret again.
