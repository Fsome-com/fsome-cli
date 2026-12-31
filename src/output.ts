import fs from 'node:fs';
import type { Row } from './api.js';

/** One flat row: { company: { name } } becomes company.name. */
export function flat(row: Row, prefix = ''): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flat(v as Row, `${prefix}${k}.`));
    else out[prefix + k] = Array.isArray(v) ? v.map(x => (typeof x === 'object' ? JSON.stringify(x) : x)).join('; ') : v;
  }
  return out;
}

const columns = (rows: Row[]) => [...new Set(rows.flatMap(r => Object.keys(r)))];

function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  // text that a spreadsheet would run as a formula; phone numbers such as +1 512 555 0142 stay as they are
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^\+?[\d\s().-]+$/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(rows: Row[]): string {
  const flatRows = rows.map(r => flat(r)), cols = columns(flatRows);
  return [cols.map(cell).join(','), ...flatRows.map(r => cols.map(c => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

const TABLE: Record<string, string[]> = {
  contacts: ['id', 'name', 'job_title', 'company_name', 'email', 'mobile', 'location'],
  companies: ['id', 'name', 'website', 'headquarters', 'employees', 'last_funding_type'],
  people: ['id', 'name', 'title', 'company_name', 'location'],
  funding_rounds: ['id', 'company_name', 'investment_type', 'amount_usd', 'announced_on', 'lead_investors'],
  acquisitions: ['id', 'acquirer_name', 'acquiree_name', 'price_usd', 'announced_on'],
  investments: ['id', 'investor_name', 'company_name', 'investment_type', 'announced_on'],
  news: ['id', 'title', 'publisher', 'published_on'],
  leadership_changes: ['id', 'person_name', 'change', 'title', 'company_name', 'changed_on'],
  saved_searches: ['id', 'name', 'table', 'contacts_available'],
  filters: ['name', 'type', 'description'],
};

// control characters in a record must not reach the terminal
const clean = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');

export function table(rows: Row[], name: string, width = process.stdout.columns || 160): string {
  if (!rows.length) return 'No results.\n';
  const cols = (TABLE[name] || columns(rows).slice(0, 7)).filter(c => rows.some(r => r[c] !== undefined));
  const limit = Math.max(12, Math.floor((width - cols.length * 2) / cols.length) + 6);
  const cut = (s: string) => (s.length > limit ? s.slice(0, limit - 1) + '…' : s);
  const grid = [cols, ...rows.map(r => cols.map(c => cut(clean(r[c]))))];
  const w = cols.map((_, i) => Math.max(...grid.map(g => g[i].length)));
  return grid.map(g => g.map((s, i) => (i === cols.length - 1 ? s : s.padEnd(w[i]))).join('  ')).join('\n') + '\n';
}

/** One record as lines: name and value. */
export function card(row: Row): string {
  const f = Object.entries(flat(row)).filter(([k, v]) => v !== null && v !== '' && !['object', 'request_id', 'found'].includes(k));
  const w = Math.max(0, ...f.map(([k]) => k.length));
  return f.map(([k, v]) => `${k.padEnd(w)}  ${clean(v)}`).join('\n') + '\n';
}

export type Format = 'table' | 'json' | 'csv';

export function print(rows: Row[], name: string, format: Format, out?: string, single = false, meta?: Row): void {
  const text = format === 'csv' ? csv(rows)
    : format === 'json' ? JSON.stringify(single ? rows[0] : { ...meta, data: rows }, null, 2) + '\n'
    : single ? card(rows[0]) : table(rows, name);
  if (out) { fs.writeFileSync(out, (format === 'csv' ? '\ufeff' : '') + text); process.stderr.write(`${rows.length} ${rows.length === 1 ? 'record' : 'records'} saved to ${out}\n`); }
  else process.stdout.write(text);
}
