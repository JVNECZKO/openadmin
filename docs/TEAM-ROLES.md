# Reseller team roles

A reseller can invite staff without sharing the owner's credentials. Team
members are normal reseller-level logins scoped to the owner's customers.

## Roles

| Role | Permissions |
|---|---|
| Manager | customers, domains, tickets, billing, backups, settings |
| Support | customers, domains, tickets, backups |
| Billing | customers, tickets, billing |
| Viewer | read-only dashboard and customer views |

The owner always has every permission. Role templates are fixed in this
release; per-permission custom roles are not exposed in the UI.

## Scope

- A team member's `team_owner` points to the reseller who invited them.
- Customer, domain, ticket, backup and usage queries use the owner's scope.
- Team members see the owner's customers but cannot open **Zespół** or grant
  themselves permissions.
- A write guard maps reseller POST paths to permissions; a Viewer cannot create
  users or invoices. Existing explicit route guards add a second check.
- Navigation hides pages the role cannot use.

## Create a team member

1. Sign in as the reseller owner.
2. Open **Zespół** (`/reseller/team`).
3. Choose a role and a starting password of at least 10 characters.
4. Ask the member to change the password after first login.

Deleting the team member removes the panel login only; customer data remains.

## Limits

- This release does not support team members at the admin level, custom
  permission toggles, or per-customer assignment. Those need a separate role
  editor and API scope model.
- The guard covers reseller routes registered after the team module; the API
  keys and admin routes remain outside this reseller scope.
