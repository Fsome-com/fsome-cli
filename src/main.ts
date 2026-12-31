#!/usr/bin/env node
import fs from 'node:fs';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { Api, ApiError, type Row } from './api.js';
import { readKey, removeKey, saveKey } from './config.js';
import { build, FLAGS, id, UsageError, type Values } from './filters.js';
import { print, type Format } from './output.js';

const VERSION: string = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const BASE = (process.env.FSOME_API_BASE || 'https://fsome.com').replace(/\/+$/, '');
const TABLES: Record<string, string> = {
  contacts: 'contacts', companies: 'companies', people: 'people', funding: 'funding_rounds', funding_rounds: 'funding_rounds', acquisitions: 'acquisitions',
  investments: 'investments', news: 'news', leadership: 'leadership_changes', leadership_changes: 'leadership_changes',
};
const DEFAULT_LIMIT = 25;
const note = (s: string) => void process.stderr.write(s + '\n');

const HELP = `fsome ${VERSION}: B2B contacts, companies and signals from FSOME

  fsome auth login | status | logout
  fsome contacts search | enrich | get <id>
  fsome companies search | enrich | get <id> | contacts <id>
  fsome people search | get <id>
  fsome funding | acquisitions | investments | news | leadership  search
  fsome saved-searches list | contacts <id>
  fsome count <table>
  fsome filters [table]
  fsome usage
  fsome mcp config [--client claude|cursor|vscode|gemini]

Options for lists
  --limit N        records to fetch (default ${DEFAULT_LIMIT})
  --all            every match, page by page. Each record uses a credit.
  --filters JSON   any filter of the API, see: fsome filters contacts
  --output FORMAT  table, json or csv
  --out FILE       write to a file

"fsome contacts search --help" lists the filters of one command.
Keys: https://fsome.com/my-account#api-keys   Help: support@fsome.com
`;

const COMMON: NonNullable<ParseArgsConfig['options']> = {
  help: { type: 'boolean', short: 'h' }, output: { type: 'string', short: 'o' }, out: { type: 'string' },
};
const LIST = { ...COMMON, limit: { type: 'string' }, all: { type: 'boolean' }, filters: { type: 'string' } } as const;

function options(table: string | null, extra: NonNullable<ParseArgsConfig['options']> = COMMON) {
  const o: NonNullable<ParseArgsConfig['options']> = { ...extra };
  for (const x of table ? FLAGS[table] : []) o[x.flag] = x.kind === 'yes' ? { type: 'boolean' } : { type: 'string', multiple: x.kind === 'list' };
  return o;
}
function parse(args: string[], opts: NonNullable<ParseArgsConfig['options']>, positionals = 0): { values: Values; positionals: string[] } {
  let r;
  try { r = parseArgs({ args, options: opts, allowPositionals: true, strict: true }); }
  catch (e) { throw new UsageError((e as Error).message.split('. To specify')[0]); }
  if (r.positionals.length > positionals) throw new UsageError(`"${r.positionals[positionals]}" was not expected here. Put text with spaces in quotes.`);
  return r as unknown as { values: Values; positionals: string[] };
}
function format(v: Values): Format {
  const o = v.output ?? (typeof v.out === 'string' && /\.csv$/i.test(v.out) ? 'csv' : typeof v.out === 'string' && /\.json$/i.test(v.out) ? 'json' : v.out ? 'csv' : process.stdout.isTTY ? 'table' : 'json');
  if (o !== 'table' && o !== 'json' && o !== 'csv') throw new UsageError('--output must be table, json or csv.');
  return o;
}
function limit(v: Values): number {
  if (v.all) { if (v.limit) throw new UsageError('Use --all or --limit, not both.'); return Infinity; }
  if (v.limit === undefined) return DEFAULT_LIMIT;
  const n = Number(v.limit);
  if (!Number.isInteger(n) || n < 1) throw new UsageError('--limit must be a whole number from 1.');
  return n;
}
function api(needKey = true): Api {
  const { key } = readKey();
  if (needKey && !key) throw new ApiError('No API key yet. Run "fsome auth login", or set FSOME_API_KEY.', 401, 'no_key');
  return new Api(key, BASE, VERSION, note);
}
function listHelp(cmd: string, table: string): void {
  process.stdout.write(`fsome ${cmd}\n\n${FLAGS[table].map(x => `  --${(x.flag + (x.kind === 'yes' ? '' : ' VALUE')).padEnd(24)}${x.help}${x.kind === 'list' ? ' (can be repeated)' : ''}`).join('\n')}
\n  --limit N                 records to fetch (default ${DEFAULT_LIMIT})\n  --all                     every match; each record uses a credit\n  --filters JSON            any other filter, see: fsome filters ${table}\n  --output table|json|csv\n  --out FILE\n`);
}

async function list(path: string, table: string, body: Row, v: Values): Promise<void> {
  const fmt = format(v), max = limit(v), rows: Row[] = [];
  let more = false, failure: unknown;
  try {
    for await (const p of api().pages(path, body, max)) {
      rows.push(...p.data); more = p.has_more;
      if (rows.length > 100 || max > 100) note(`${rows.length} records`);
    }
  } catch (e) { if (!rows.length) throw e; failure = e; } // records that were already paid for are never thrown away
  print(rows, table, fmt, v.out as string | undefined, false, { table, count: rows.length, has_more: more });
  if (failure) { note(`Stopped after ${rows.length} records.`); throw failure; }
  if (more && max !== Infinity && fmt === 'table') note('There are more matches. Use --limit or --all.');
}

async function record(path: string, v: Values, method: 'GET' | 'POST' = 'GET', body?: Row): Promise<void> {
  const fmt = format(v), r = await api().call<Row>(method, path, body);
  if (r.found === false) { if (fmt === 'json') print([r], '', fmt, v.out as string | undefined, true); else note('No match in FSOME. No credit was used.'); return; }
  print([r], '', fmt, v.out as string | undefined, true);
}

async function readSecret(): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) { let s = ''; for await (const c of input) s += c; return s.trim(); } // echo "$KEY" | fsome auth login
  process.stderr.write('Paste your FSOME API key (it is not shown): ');
  input.setRawMode(true); input.resume(); input.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let s = '';
    const done = (fn: () => void) => { input.setRawMode(false); input.pause(); input.off('data', onData); process.stderr.write('\n'); fn(); };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(s.trim()));
        if (ch === '\u0003') return done(() => reject(new UsageError('Cancelled.')));
        if (ch === '\u007f' || ch === '\b') s = s.slice(0, -1); else if (ch >= ' ') s += ch;
      }
    };
    input.on('data', onData);
  });
}

async function auth(sub: string | undefined, args: string[]): Promise<void> {
  const { values } = parse(args, COMMON);
  if (sub === 'login') {
    note('Make a key at https://fsome.com/my-account#api-keys');
    const key = await readSecret();
    if (!key || /\s/.test(key)) throw new UsageError('That does not look like an API key.');
    await new Api(key, BASE, VERSION, note).call('GET', '/api/v2/usage');
    note(`The key works. Saved to ${saveKey(key)}`);
  } else if (sub === 'status') {
    const { from } = readKey(), u = await api().call<{ credits?: { plan?: string } }>('GET', '/api/v2/usage');
    if (format(values) === 'json') process.stdout.write(JSON.stringify({ signed_in: true, key_from: from, plan: u.credits?.plan ?? null }, null, 2) + '\n');
    else process.stdout.write(`Signed in with the key from ${from}\nPlan: ${u.credits?.plan ?? 'unknown'}\n`);
  } else if (sub === 'logout') {
    note(removeKey() ? 'The saved key was removed.' : 'There was no saved key.');
  } else throw new UsageError('Use: fsome auth login, status or logout');
}

const MCP = 'https://fsome.com/mcp';
function mcp(sub: string | undefined, args: string[]): void {
  if (sub !== 'config') throw new UsageError('Use: fsome mcp config [--client claude|cursor|vscode|gemini]');
  const client = String(parse(args, { ...COMMON, client: { type: 'string' } }).values.client ?? 'claude');
  const all: Record<string, [string, unknown]> = {
    claude: [`Claude Code: claude mcp add --transport http fsome ${MCP}\nClaude on the web and desktop: Settings, Connectors, Add custom connector, ${MCP}\nOr .mcp.json in your project:`, { mcpServers: { fsome: { type: 'http', url: MCP } } }],
    cursor: ['.cursor/mcp.json:', { mcpServers: { fsome: { url: MCP } } }],
    vscode: ['.vscode/mcp.json:', { servers: { fsome: { type: 'http', url: MCP } } }],
    gemini: ['~/.gemini/settings.json:', { mcpServers: { fsome: { httpUrl: MCP } } }],
  };
  if (!all[client]) throw new UsageError(`--client must be ${Object.keys(all).join(', ')}.`);
  note(all[client][0]);
  process.stdout.write(JSON.stringify(all[client][1], null, 2) + '\n');
  note('The client opens a page to sign in to FSOME. No key is needed.');
}

export async function run(argv: string[]): Promise<void> {
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { process.stdout.write(HELP); return; }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') { process.stdout.write(VERSION + '\n'); return; }
  const tail = argv.slice(1);

  if (cmd === 'auth') return auth(sub, rest);
  if (cmd === 'mcp') return mcp(sub, rest);
  if (cmd === 'usage') { const { values } = parse(tail, COMMON); return record('/api/v2/usage', values); }

  if (cmd === 'filters') {
    const { values, positionals } = parse(tail, COMMON, 1);
    const cat = await api(false).call<{ tables: { name: string; filters: Row[] }[] }>('GET', '/api/v2/meta/filters');
    if (!positionals[0]) return print(cat.tables.map(t => ({ table: t.name, filters: t.filters.length })), '', format(values), values.out as string | undefined);
    const t = cat.tables.find(x => x.name === TABLES[positionals[0]]);
    if (!t) throw new UsageError(`There is no table "${positionals[0]}". Tables: ${cat.tables.map(x => x.name).join(', ')}.`);
    return print(t.filters, 'filters', format(values), values.out as string | undefined);
  }

  if (cmd === 'count') {
    const table = Object.hasOwn(TABLES, sub ?? '') ? TABLES[sub] : undefined;
    if (!table) throw new UsageError(`Use: fsome count <table>. Tables: ${[...new Set(Object.values(TABLES))].join(', ')}.`);
    const { values } = parse(rest, options(table, { ...COMMON, filters: { type: 'string' } }));
    if (values.help) return listHelp(`count ${table}`, table);
    const r = await api().call<Row>('POST', `/api/v2/${table}/count`, { filters: build(table, values) });
    if (format(values) === 'table') process.stdout.write(`${Number(r.total).toLocaleString('en-US')} matches\n`); else print([r], '', format(values), values.out as string | undefined, true);
    return;
  }

  if (cmd === 'saved-searches') {
    if (sub === 'list') { const { values } = parse(rest, COMMON); const r = await api().call<{ data: Row[] }>('GET', '/api/v2/saved_searches'); return print(r.data, 'saved_searches', format(values), values.out as string | undefined); }
    if (sub === 'contacts') {
      const { values, positionals } = parse(rest, { ...COMMON, limit: { type: 'string' }, all: { type: 'boolean' }, feed: { type: 'string' } }, 1);
      return list(`/api/v2/saved_searches/${id(positionals[0])}/contacts`, 'contacts', values.feed ? { feed: values.feed } : {}, values);
    }
    throw new UsageError('Use: fsome saved-searches list, or fsome saved-searches contacts <id>');
  }

  const table = Object.hasOwn(TABLES, cmd) ? TABLES[cmd] : undefined;
  if (!table) throw new UsageError(`There is no command "${cmd}". Run "fsome help".`);
  if (sub === 'search') {
    const { values } = parse(rest, options(table, { ...LIST, feed: { type: 'string' } }));
    if (values.help) return listHelp(`${cmd} search`, table);
    return list(`/api/v2/${table}/search`, table, { filters: build(table, values), ...(values.feed && { feed: values.feed }) }, values);
  }
  if (sub === 'get') { const { values, positionals } = parse(rest, COMMON, 1); return record(`/api/v2/${table}/${id(positionals[0])}`, values); }
  if (sub === 'contacts' && table === 'companies') {
    const { values, positionals } = parse(rest, options('contacts', LIST), 1);
    if (values.help) return listHelp('companies contacts <id>', 'contacts');
    return list(`/api/v2/companies/${id(positionals[0])}/contacts`, 'contacts', { filters: build('contacts', values) }, values);
  }
  if (sub === 'enrich' && (table === 'contacts' || table === 'companies')) {
    const s = { type: 'string' } as const, person = table === 'contacts';
    const { values: v } = parse(rest, person ? { ...COMMON, email: s, linkedin: s, name: s, domain: s } : { ...COMMON, linkedin: s, domain: s });
    const ok = person ? v.email || v.linkedin || (v.name && v.domain) : v.domain || v.linkedin;
    if (!ok) throw new UsageError(person ? 'Use --email, --linkedin, or --name together with --domain.' : 'Use --domain or --linkedin.');
    const body: Row = { allow_empty: true };
    for (const [from, to] of [['email', 'email'], ['linkedin', 'linkedin_url'], ['name', 'name'], ['domain', 'domain']]) if (v[from]) body[to] = v[from];
    return record(`/api/v2/${table}/enrich`, v, 'POST', body);
  }
  throw new UsageError(`Use: fsome ${cmd} ${table === 'companies' ? 'search, enrich, get or contacts' : table === 'contacts' ? 'search, enrich or get' : 'search or get'}`);
}

run(process.argv.slice(2)).catch((e: unknown) => {
  if (e instanceof UsageError) { note(e.message); process.exitCode = 2; }
  else if (e instanceof ApiError) {
    note(e.status === 401 && e.code !== 'no_key' ? 'FSOME refused the API key. Copy it again from https://fsome.com/my-account#api-keys, then run "fsome auth login".' : e.message);
    if (e.requestId && e.status >= 500) note(`Request id for support: ${e.requestId}`);
    process.exitCode = e.status === 401 ? 3 : 1;
  } else { note((e as Error).message); process.exitCode = 1; }
});
