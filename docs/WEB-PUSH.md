# Web Push notifications

The PWA can receive system notifications for in-app notification events.

## Enable

1. Open `/user/push` over HTTPS (localhost is allowed for development).
2. Grant the browser notification permission and click **Włącz powiadomienia push**.
3. The page subscribes with the VAPID public key and stores the endpoint,
   `p256dh` and `auth` keys in `push_subscriptions`.

## Delivery

By default only `warn`/`danger` notifications are pushed; the user can opt into
info/ok push from the preferences card. Event categories (security, billing,
backup, dns, ssl, quota, system, general) have independent checkboxes, so a
billing notification can stay in-app while a DNS failure reaches the phone.
**Wyślij test push** exercises the full VAPID/encryption/endpoint path.

`addNotification()` fire-and-forgets a push to every subscription of the user.
The worker shows the title/body and opens the notification link on click.

- Payloads are encrypted with `aes128gcm` using ECDH P-256 + HKDF, per RFC 8291.
- Authorization uses an ES256 VAPID JWT with a 12-hour expiry.
- The VAPID private key is generated once and encrypted with the panel key.
- Expired endpoints (HTTP 404/410) are deleted automatically.
- Failures are best-effort and never block the in-app notification or the HTTP
  request that created it.

## Limits

- HTTPS, a service worker and browser permission are required.
- iOS requires the PWA to be installed for Web Push.
- The panel does not provide a notification preference matrix per event; all
  in-app notifications for the user are eligible.
