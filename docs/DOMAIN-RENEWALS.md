# Domain expiry and renewal reminders

Each domain can carry its registrar, expiry date and an auto-renew flag.

## Set the data

Open **Domeny → Edytuj** and fill:

- **Data ważności domeny** — `YYYY-MM-DD`; used for reminders,
- **Rejestrator** — optional display name,
- **Automatyczne odnowienie w rejestratorze** — the panel still reminds, but
  marks auto-renewal explicitly.

The domain list shows a status badge: `Ważna N dni`, `Wygasa za N dni`,
`Wygasła N dni temu` or `Brak daty ważności`.

## Automatic reminders

The durable automation job `domains.renewal` runs daily. It scans every domain
with an expiry date within 30 days and writes an in-app notification to the
domain owner:

- 8–30 days: warning,
- 0–7 days: danger,
- expired: danger.

Notifications are deduplicated for six days per domain/state so a daily tick
does not spam. The job history is visible in **Admin → Automatyka**.

The panel does not renew at a registrar; the owner must pay or confirm
auto-renewal there. This feature tracks dates and prompts the owner.
