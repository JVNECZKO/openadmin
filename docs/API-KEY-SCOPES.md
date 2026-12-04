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

## Enforcement

- `visibleUsers`, `visibleUsersPage`, `visibleDomains`, `ownedUsernames`,
  `canManageUser` and `canManageDomain` apply the key scope.
- REST endpoints such as `/api/v1/domains` and CMD show-user commands therefore
  return only those customers.
- The scope is bound to the key, not to the owner account, and is visible in the
  key list.
- IP allowlists and read/write/admin scopes still apply independently.

## Limits

- The scope applies to customer/domain visibility and management helpers; every
  new API command must use those helpers to inherit it.
- A key with no scope remains broad within its owner's normal level.
- Secret rotation still requires creating a new key; the UI never displays a
  stored secret again.
