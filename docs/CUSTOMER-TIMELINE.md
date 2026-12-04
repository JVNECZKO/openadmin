# Customer timeline

Reseller → customer account → **Oś czasu klienta** shows recent `audit_log`
events that concern one customer.

## Scope

The query includes:

- events whose target is the username or `user:<username>`,
- events for domains owned by the customer and `domain:<name>` targets,
- events performed by the customer's own account,
- events whose target starts with `<username>:`.

Access is checked with `canManageUser`, so another reseller or team member
without customer scope cannot open the page.

## Display

Events are categorised into domain/DNS, mail, backups, databases, account,
security, support, billing and files. The header summarises counts, categories
and actors. IP addresses come from the audit row.

## Limits

- This is a scoped view, not the global audit; use **Audyt i SIEM** for full
  export.
- The timeline reads `audit_log`; it does not reconstruct changes that were
  never audited.
- Retention follows the global audit retention setting.
