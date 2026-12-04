# Domain transfer readiness

`/user/domains/transfer` helps a customer prepare an inbound registrar
transfer without storing the EPP/auth-info code.

## RDAP check

**Sprawdź status RDAP** queries `https://rdap.org/domain/<domain>` and stores the
result in the user's temporary settings. It shows:

- registrar,
- EPP status list,
- expiry and last-changed events,
- transfer lock / pending transfer,
- blockers and whether the domain is ready.

The result is public registry data, not a guarantee that the current registrar
will release the domain.

## Checklist

1. Unlock the transfer and obtain the EPP/auth-info code at the current
   registrar.
2. Keep the current DNS records and nameservers.
3. Submit and pay the transfer at the new registrar.
4. Confirm the transfer e-mail if required.
5. Re-check RDAP and update DNS in the panel.

The panel does **not** initiate the transfer and does **not** store the EPP
code.

## Limits

- RDAP availability and fields vary by TLD/registry.
- A missing lock is not proof the registrar will approve.
- Transfers can take days; re-check rather than assuming completion.
