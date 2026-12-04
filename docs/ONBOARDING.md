# Guided first 10 minutes

New users get a focused path at `/user/start`; the dashboard links to it while
the normal first-steps checklist is incomplete.

## Steps

1. **Domain** — opens the full domain wizard when no domain exists.
2. **Working page** — creates a real `index.html` in the selected domain's
   document root. Existing `index.php`, `index.html` or `index.htm` is never
   overwritten.
3. **Mailbox** — links to the prefilled mailbox form for the first domain.
4. **SSL** — links to the domain's SSL controls.
5. **First backup** — links to the real backup job page.

The starter page is served by the same web server and contains the user's name,
the panel brand and links to the page and file manager. It is not a fake
simulation: the file exists on disk and the deployment target is real.

## Safety

- The domain must belong to the signed-in account.
- The document root must resolve inside the account home.
- Writes are limited to `index.html`; existing sites are not modified.
- The operation is audited as `onboarding.site` when the audit table is present.

## Not included

- A separate throw-away domain or vhost. Creating a real domain still goes
  through the domain wizard so DNS, SSL and package limits are enforced.
- One-click mailbox creation from this page; the link opens the existing form
  with the domain preselected.
