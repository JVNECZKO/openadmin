# DMARC aggregate reports

`/user/dmarc` parses DMARC aggregate (rua) XML locally.

## Flow

1. Add the XML report received at the address in `rua=mailto:`.
2. Select the owning domain; the panel verifies it belongs to the account.
3. The parsed report is stored in `dmarc_reports` with org, period, policy and
   per-source rows.
4. The summary shows weighted pass/fail, 30/50 recent reports, top failing
   source IPs and recommendations when authentication is weak.

## Parser

The parser is intentionally small and dependency-free:

- `report_metadata`: org, report id, dates.
- `policy_published`: domain and `p=`.
- each `record`: source IP, count, disposition, DKIM/SPF result and header from.
- A record passes if either DKIM or SPF passes; the pass rate is weighted by
  message count.

## Security

- The selected domain must be visible to the signed-in account.
- A report whose `policy_published/domain` differs from the selected domain is
  rejected.
- XML is parsed as text and stored, never executed.
- No report is sent to a third party.

## Limits

- Paste XML or base64-encoded gzip (`.xml.gz`) payloads; ZIP is not
  supported.
- The panel does not yet poll a mailbox for rua attachments.
- This is aggregate reporting, not forensic (ruf) reporting.
- Each account/domain keeps the latest 500 reports; older rows are pruned on
  insert.
