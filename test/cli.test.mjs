import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { start } from './mock/mock.mjs';
import { build, range, within } from '../dist/filters.js';
import { csv, table } from '../dist/output.js';

let api, home;
before(async () => { api = await start(); home = fs.mkdtempSync(path.join(os.tmpdir(), 'fsome-cli-')); });
after(() => { api.close(); fs.rmSync(home, { recursive: true, force: true }); });

const MAIN = path.resolve('dist/main.js');
function fsome(args, { key = 'test-key', input } = {}) {
  return new Promise(resolve => {
    const env = { ...process.env, FSOME_API_BASE: api.url, XDG_CONFIG_HOME: home }; delete env.FSOME_API_KEY; if (key) env.FSOME_API_KEY = key;
    const p = spawn(process.execPath, [MAIN, ...args], { env }); let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('close', code => resolve({ code, out, err, json: () => JSON.parse(out) }));
    p.stdin.end(input ?? '');
  });
}
const log = async () => (await fetch(api.url + '/__log')).json();
const last = async () => (await log()).at(-1);

test('every search command sends a request the API accepts', async () => {
  const cases = [
    [['contacts', 'search', '--title', 'VP Sales', '--title', 'CRO', '--level', 'C-Level', '--country', 'Germany', '--domain', 'example.com', '--industry', 'Software', '--employees', '51-500', '--has-email', '--has-mobile', '--limit', '5'],
      '/contacts/search', { job_titles: ['VP Sales', 'CRO'], levels: ['c_level'], person_countries: ['Germany'], company_domains: ['example.com'], industries: ['Software'], employees: { min: 51, max: 500 }, has_email: true, has_mobile: true }],
    [['companies', 'search', '--keyword', 'robotics', '--revenue', '1m-10m', '--last-funding', 'series_a', '--funded-within', 'past90', '--limit', '5'],
      '/companies/search', { keywords: ['robotics'], revenue_usd: { min: 1e6, max: 1e7 }, last_funding_types: ['series_a'], last_funding_within: 'past90' }],
    [['people', 'search', '--founders', '--country', 'France', '--limit', '5'], '/people/search', { founders: true, countries: ['France'] }],
    [['funding', 'search', '--type', 'series_a', '--within', 'past30', '--amount', '5m-', '--limit', '5'], '/funding_rounds/search', { investment_types: ['series_a'], announced_within: 'past30', amount_usd: { min: 5e6 } }],
    [['acquisitions', 'search', '--acquirer', 'Example', '--limit', '5'], '/acquisitions/search', { acquirer_name: 'Example' }],
    [['investments', 'search', '--investor', 'Sample', '--lead-only', '--limit', '5'], '/investments/search', { investor_name: 'Sample', lead_only: true }],
    [['news', 'search', '--title', 'raises', '--company-id', '1001', '--limit', '5'], '/news/search', { title: 'raises', company_id: 1001 }],
    [['leadership', 'search', '--change', 'joined', '--within', 'past1y', '--limit', '5'], '/leadership_changes/search', { changes: ['joined'], changed_within: 'past1y' }],
  ];
  for (const [args, route, filters] of cases) {
    const r = await fsome(args); assert.equal(r.code, 0, args.join(' ') + r.err);
    assert.equal(r.json().data.length, 5);
    const q = await last(); assert.equal(q.path, '/api/v2' + route); assert.deepEqual(q.body.filters, filters); assert.equal(q.client, 'fsome-cli'); assert.equal(q.body.limit, 5);
  }
});

test('past7 becomes a date range', async () => {
  const now = new Date('2026-12-30T10:00:00Z');
  assert.deepEqual(within('announced', 'past7', now), { announced: { from: '2026-12-23' } });
  assert.deepEqual(within('announced', 'past90', now), { announced_within: 'past90' });
  assert.throws(() => within('last_funding_within', 'past7', now)); assert.throws(() => within('announced', 'week', now)); assert.throws(() => within('announced', 'past0', now));
  assert.equal((await fsome(['funding', 'search', '--within', 'past7', '--limit', '1'])).code, 0);
});

test('ranges', () => {
  assert.deepEqual(range('1000-'), { min: 1000 }); assert.deepEqual(range('-50'), { max: 50 }); assert.deepEqual(range('1.5m-2b'), { min: 1.5e6, max: 2e9 });
  for (const bad of ['-', 'a-b', '10-5', '']) assert.throws(() => range(bad));
});

test('records, enrich, contacts of a company, saved searches, usage, filters and count', async () => {
  assert.equal((await fsome(['contacts', 'get', '2001'])).json().id, 2001);
  assert.equal((await fsome(['people', 'get', '3001'])).json().id, 3001);
  assert.equal((await fsome(['companies', 'get', '1001'])).json().object, 'company');
  assert.equal((await fsome(['contacts', 'enrich', '--name', 'Jane Doe', '--domain', 'example.com'])).json().found, true);
  assert.deepEqual((await last()).body, { allow_empty: true, name: 'Jane Doe', domain: 'example.com' });
  assert.equal((await fsome(['contacts', 'enrich', '--linkedin', 'https://www.linkedin.com/in/jane-doe-example'])).code, 0);
  assert.equal((await fsome(['companies', 'enrich', '--domain', 'example.com'])).code, 0);
  const none = await fsome(['contacts', 'enrich', '--email', 'nobody@example.com', '--output', 'table']); assert.equal(none.code, 0); assert.match(none.err, /No match/);
  assert.equal((await fsome(['companies', 'contacts', '1001', '--level', 'vp', '--limit', '3'])).json().count, 3); assert.deepEqual((await last()).body.filters, { levels: ['vp'] });
  assert.equal((await fsome(['saved-searches', 'list'])).json().data[0].id, 9001);
  assert.equal((await fsome(['saved-searches', 'contacts', '9001', '--feed', 'cli-test'])).json().count, 10); assert.equal((await last()).body.feed, 'cli-test');
  assert.equal((await fsome(['usage'])).json().object, 'usage');
  assert.equal((await fsome(['filters'], { key: null })).json().data.length, 8);
  assert.match((await fsome(['filters', 'funding', '--output', 'table'])).out, /announced_within/);
  assert.equal((await fsome(['count', 'contacts', '--filters', '{"levels":["vp"]}'])).json().total, 230);
  assert.match((await fsome(['count', 'companies', '--output', 'table'])).out, /^230 matches/);
});

test('--all reads every page once', async () => {
  const r = await fsome(['contacts', 'search', '--all']); const ids = r.json().data.map(x => x.id);
  assert.equal(ids.length, 230); assert.equal(new Set(ids).size, 230);
  assert.equal((await fsome(['contacts', 'search', '--limit', '120'])).json().data.length, 120); assert.equal((await last()).body.limit, 20);
});

test('CSV', async () => {
  const file = path.join(home, 'out.csv'), r = await fsome(['contacts', 'search', '--limit', '3', '--out', file]);
  assert.equal(r.out, ''); assert.match(r.err, /3 records saved/);
  const text = fs.readFileSync(file, 'utf8'); assert.equal(text.charCodeAt(0), 0xfeff); assert.match(text, /company\.name/); assert.equal(text.trim().split('\r\n').length, 4);
  assert.equal(csv([{ a: '=1+1', b: 'x,"y"', c: '+1 512 555 0142', d: null, e: ['p', 'q'], f: -5 }]), 'a,b,c,d,e,f\r\n\'=1+1,"x,""y""",+1 512 555 0142,,p; q,-5\r\n');
});

test('control characters never reach the terminal', () => assert.doesNotMatch(table([{ id: 1, name: 'a\u001b[31mred' }], 'contacts', 120), /\u001b/));

test('errors and exit codes', async () => {
  const bad = await fsome(['usage'], { key: 'wrong' }); assert.equal(bad.code, 3); assert.match(bad.err, /refused the API key/); assert.doesNotMatch(bad.err + bad.out, /wrong/);
  const none = await fsome(['usage'], { key: null }); assert.equal(none.code, 3); assert.match(none.err, /auth login/);
  const plan = await fsome(['usage'], { key: 'noplan-key' }); assert.equal(plan.code, 1); assert.match(plan.err, /plan does not include/);
  const filter = await fsome(['contacts', 'search', '--level', 'boss']); assert.equal(filter.code, 1); assert.match(filter.err, /levels/);
  assert.equal((await fsome(['contacts', 'get', '404'])).code, 1);
  for (const a of [['nope'], ['toString', 'search'], ['contacts', 'get'], ['contacts', 'get', 'x'], ['contacts', 'search', '--nope'], ['contacts', 'search', '--limit', '0'], ['contacts', 'search', '--all', '--limit', '5'], ['contacts', 'search', 'VP'],
    ['contacts', 'enrich', '--name', 'Jane'], ['contacts', 'search', '--filters', '{'], ['contacts', 'search', '--output', 'xml'], ['count', 'constructor']]) assert.equal((await fsome(a)).code, 2, a.join(' '));
});

test('429 waits and tries again', async () => {
  const r = await fsome(['contacts', 'search', '--limit', '2'], { key: 'limited-key' }); assert.equal(r.code, 0, r.err); assert.equal(r.json().count, 2); assert.match(r.err, /Trying again in 1 s/);
});

test('sign in, status and sign out; the key is never printed', async () => {
  const bad = await fsome(['auth', 'login'], { key: null, input: 'wrong\n' }); assert.equal(bad.code, 3); assert.equal(fs.existsSync(path.join(home, 'fsome')), false);
  const ok = await fsome(['auth', 'login'], { key: null, input: 'test-key\n' }); assert.equal(ok.code, 0, ok.err);
  const file = path.join(home, 'fsome', 'config.json'); assert.equal(JSON.parse(fs.readFileSync(file)).api_key, 'test-key');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const s = await fsome(['auth', 'status'], { key: null }); assert.equal(s.json().plan, 'Example plan');
  assert.doesNotMatch(ok.out + ok.err + s.out + s.err, /test-key/);
  await fsome(['auth', 'logout'], { key: null }); assert.equal((await fsome(['auth', 'status'], { key: null })).code, 3);
});

test('mcp config prints valid JSON for every client', async () => {
  for (const c of ['claude', 'cursor', 'vscode', 'gemini']) assert.match((await fsome(['mcp', 'config', '--client', c])).out, /https:\/\/fsome\.com\/mcp/);
  assert.equal((await fsome(['mcp', 'config', '--client', 'x'])).code, 2);
});

test('help and version', async () => { assert.match((await fsome([])).out, /contacts search/); assert.match((await fsome(['--version'])).out, /^\d+\.\d+\.\d+/); assert.match((await fsome(['funding', 'search', '--help'])).out, /--within/); });

test('every flag maps to a real filter', async () => {
  const cat = await (await fetch(api.url + '/api/v2/meta/filters')).json(); const { FLAGS } = await import('../dist/filters.js');
  for (const [t, flags] of Object.entries(FLAGS)) { const names = cat.tables.find(x => x.name === t).filters.map(x => x.name); for (const f of flags) assert.ok(names.includes(f.filter), `${t}.${f.filter}`); }
  assert.deepEqual(build('contacts', { filters: '{"skills":"python"}' }), { skills: 'python' });
});
