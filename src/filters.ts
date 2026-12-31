import type { Row } from './api.js';

export class UsageError extends Error {}
export type Values = Record<string, string | boolean | string[] | undefined>;
type Kind = 'list' | 'text' | 'yes' | 'range' | 'within' | 'id';
interface Flag { flag: string; filter: string; kind: Kind; help: string }
const f = (flag: string, filter: string, kind: Kind, help: string): Flag => ({ flag, filter, kind, help });

const company = [
  f('industry', 'industries', 'list', 'Industry'), f('employees', 'employees', 'range', 'Employees, such as 51-500, 1000- or -50'),
  f('revenue', 'revenue_usd', 'range', 'Yearly revenue in USD, such as 1m-10m'),
  f('last-funding', 'last_funding_types', 'list', 'Last round, such as series_a'), f('funded-within', 'last_funding_within', 'within', 'Last round in past30, past90, past1y, past2y, past5y'),
];
const announced = f('within', 'announced', 'within', 'Announced in the past N days (past7, past30) or years (past1y)');

export const FLAGS: Record<string, Flag[]> = {
  contacts: [
    f('keyword', 'keyword', 'text', 'Name, title, company or domain'), f('title', 'job_titles', 'list', 'Job title'), f('exclude-title', 'job_titles_exclude', 'list', 'Job title to leave out'),
    f('level', 'levels', 'list', 'board, c_level, vp, director, manager or staff'), f('department', 'departments', 'list', 'Department, such as Sales'),
    f('country', 'person_countries', 'list', 'Country the person is in'), f('company-country', 'company_countries', 'list', 'Country of the company'),
    f('company', 'company_names', 'list', 'Company name'), f('domain', 'company_domains', 'list', 'Company website domain'), ...company,
    f('has-email', 'has_email', 'yes', 'Only with a work email'), f('has-mobile', 'has_mobile', 'yes', 'Only with a mobile number'),
  ],
  companies: [
    f('keyword', 'keywords', 'list', 'Keyword'), f('name', 'name', 'text', 'Company name'), f('country', 'countries', 'list', 'Country'), f('region', 'regions', 'list', 'State or region'), ...company,
  ],
  people: [
    f('name', 'name', 'text', 'Name'), f('title', 'title', 'text', 'Title'), f('company', 'current_company', 'text', 'Current company'), f('country', 'countries', 'list', 'Country'),
    f('founders', 'founders', 'yes', 'Only founders'), f('investors', 'investors', 'yes', 'Only investors'),
  ],
  funding_rounds: [
    f('type', 'investment_types', 'list', 'Round, such as seed or series_a'), announced, f('company', 'company_name', 'text', 'Company name'),
    f('country', 'company_countries', 'list', 'Country of the company'), f('amount', 'amount_usd', 'range', 'Amount in USD, such as 5m-50m'),
  ],
  acquisitions: [
    f('acquirer', 'acquirer_name', 'text', 'Buyer'), f('acquiree', 'acquiree_name', 'text', 'Company that was bought'), announced,
    f('country', 'acquirer_countries', 'list', 'Country of the buyer'), f('price', 'price_usd', 'range', 'Price in USD, such as 10m-'),
  ],
  investments: [
    f('investor', 'investor_name', 'text', 'Investor'), f('company', 'company_name', 'text', 'Company that was funded'), f('type', 'investment_types', 'list', 'Round, such as seed'),
    announced, f('lead-only', 'lead_only', 'yes', 'Only lead investors'),
  ],
  news: [
    f('title', 'title', 'text', 'Words in the headline'), f('publisher', 'publisher', 'text', 'Publisher'), f('company-id', 'company_id', 'id', 'FSOME company id'),
    f('within', 'published', 'within', 'Published in the past N days or years, such as past7'),
  ],
  leadership_changes: [
    f('change', 'changes', 'list', 'joined or left'), f('title', 'title', 'text', 'Title'), f('person', 'person_name', 'text', 'Person'), f('company', 'company_name', 'text', 'Company name'),
    f('company-id', 'company_id', 'id', 'FSOME company id'), f('country', 'company_countries', 'list', 'Country of the company'), f('within', 'changed', 'within', 'Changed in the past N days or years, such as past7'),
  ],
};

const UNIT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };
function amount(s: string): number {
  const m = /^(\d+(?:\.\d+)?)([kmb]?)$/i.exec(s.trim());
  if (!m) throw new UsageError(`"${s}" is not a number. Use 500, 1k, 5m or 1b.`);
  return Number(m[1]) * (UNIT[m[2].toLowerCase()] || 1);
}
export function range(s: string): Row {
  const m = /^([^-]*)-([^-]*)$/.exec(s.trim());
  if (!m) { const n = amount(s); return { min: n, max: n }; }
  if (!m[1].trim() && !m[2].trim()) throw new UsageError('A range needs at least one number, such as 51-500.');
  const r: Row = { ...(m[1].trim() && { min: amount(m[1]) }), ...(m[2].trim() && { max: amount(m[2]) }) };
  if ((r.min as number) > (r.max as number)) throw new UsageError(`"${s}": the first number must be the smaller one.`);
  return r;
}

const API_PERIODS = ['past30', 'past90', 'past1y', 'past2y', 'past5y'];
/** The API knows five periods; every other one becomes a date range. */
export function within(filter: string, s: string, now = new Date()): Row {
  if (API_PERIODS.includes(s)) return { [filter.endsWith('_within') ? filter : `${filter}_within`]: s };
  const m = /^past(\d{1,4})(y?)$/.exec(s);
  if (!m || Number(m[1]) < 1 || filter.endsWith('_within')) throw new UsageError(filter.endsWith('_within') ? `Use one of ${API_PERIODS.join(', ')}.` : `"${s}" is not a period. Use past7, past30 or past1y.`);
  const from = new Date(now);
  if (m[2]) from.setUTCFullYear(from.getUTCFullYear() - Number(m[1])); else from.setUTCDate(from.getUTCDate() - Number(m[1]));
  return { [filter]: { from: from.toISOString().slice(0, 10) } };
}

export function build(table: string, values: Values): Row {
  const out: Row = {};
  for (const { flag, filter, kind } of FLAGS[table] || []) {
    const v = values[flag];
    if (v === undefined || v === false) continue;
    if (kind === 'list') { const list = (v as string[]).map(x => x.trim()).filter(Boolean); if (list.length) out[filter] = filter === 'levels' ? list.map(x => x.toLowerCase().replace(/[\s-]+/g, '_')) : list; }
    else if (kind === 'yes') out[filter] = true;
    else if (kind === 'range') out[filter] = range(v as string);
    else if (kind === 'within') Object.assign(out, within(filter, v as string));
    else if (kind === 'id') out[filter] = id(v as string);
    else out[filter] = v;
  }
  if (values.filters !== undefined) {
    let extra: unknown;
    try { extra = JSON.parse(values.filters as string); } catch { throw new UsageError('--filters is not valid JSON. Example: --filters \'{"levels":["vp"]}\''); }
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new UsageError('--filters must be a JSON object, such as {"levels":["vp"]}.');
    Object.assign(out, extra);
  }
  return out;
}

export function id(s: string | undefined): number {
  if (!s || !/^\d{1,15}$/.test(s)) throw new UsageError(s ? `"${s}" is not an id. Ids are numbers.` : 'An id is missing.');
  return Number(s);
}
