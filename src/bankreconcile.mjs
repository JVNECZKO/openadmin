// Bank statement CSV reconciliation against unpaid reseller invoices.
function splitCsvLine(line, delimiter) {
  const out = []; let value = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) { out.push(value); value = ''; }
    else value += ch;
  }
  out.push(value);
  return out.map((v) => v.trim());
}

export function parseBankCsv(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return { ok: false, error: 'Pusty plik CSV' };
  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const header = splitCsvLine(lines[0], delimiter).map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const find = (...names) => header.findIndex((value) => names.includes(value));
  const amountIndex = find('amount', 'kwota', 'value');
  const currencyIndex = find('currency', 'waluta');
  const referenceIndex = find('reference', 'referencje', 'title', 'tytul', 'description', 'opis');
  if (amountIndex < 0 || referenceIndex < 0) return { ok: false, error: 'CSV musi mieć kolumny amount/kwota i reference/tytul' };
  const rows = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line, delimiter);
    const rawAmount = String(cells[amountIndex] || '').replace(/\s/g, '').replace(',', '.');
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    rows.push({ amount: Math.round(amount * 100), currency: String(cells[currencyIndex] || 'PLN').toUpperCase(), reference: String(cells[referenceIndex] || '') });
  }
  return { ok: true, rows };
}

export function reconcileBankRows(rows, invoices) {
  const open = (invoices || []).filter((invoice) => invoice.status !== 'paid');
  const matched = []; const unmatched = [];
  for (const row of rows || []) {
    const invoice = open.find((candidate) => row.reference.toUpperCase().includes(String(candidate.number).toUpperCase())
      && Number(candidate.amount_cents) === Number(row.amount)
      && String(candidate.currency || 'PLN').toUpperCase() === row.currency && !matched.some((entry) => entry.invoice.id === candidate.id));
    if (invoice) matched.push({ invoice, row });
    else unmatched.push(row);
  }
  return { matched, unmatched };
}
