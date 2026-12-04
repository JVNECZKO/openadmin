# Site audit

**Audyt strony** (`/user/site-audit`) runs a static audit of an owned domain.

## What it measures

- HTTP status and total response time (not browser TTFB).
- HTML response size and `Content-Encoding`/`Cache-Control`.
- Document title, `lang`, exactly one H1, viewport meta.
- Images without `alt`.
- Render-blocking scripts without `defer`/`async`.
- Number of linked stylesheets and inline `style=` attributes.
- 1,000-point checks are expressed as a score and `dobra`/`do poprawy`/`krytyczna`.

## Limits

This is **not** Lighthouse and does not measure real Core Web Vitals (LCP, CLS,
INP), JavaScript execution, or authenticated pages. The result page states this
explicitly. A future release may add a headless-browser runner; the current
zero-dependency panel does not ship one.

## Security

- The domain must belong to the signed-in user.
- Fetching goes through the outbound policy with a 2 MB body cap, a 15 s
  timeout and no TLS bypass.
- Sites reachable only on private addresses are not audited; the panel reports
  the transport error instead of silently probing the internal network.
