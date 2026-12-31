export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly requestId?: string) { super(message); }
}
export type Row = Record<string, unknown>;
export interface Page { data: Row[]; has_more: boolean; next_cursor: string | null; total?: number | null }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const MAX_RETRIES = 3, MAX_WAIT_SECONDS = 60;

export class Api {
  constructor(private readonly key: string | undefined, readonly base: string, private readonly version: string,
    private readonly note: (text: string) => void = () => {}) {}

  async call<T = Row>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(this.base + path, {
          method,
          headers: {
            Accept: 'application/json', 'X-FSOME-Client': 'fsome-cli', 'User-Agent': `fsome-cli/${this.version}`,
            ...(this.key && { Authorization: `Bearer ${this.key}` }),
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error', // a redirect could carry the key to another address
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        const timedOut = (e as Error).name === 'TimeoutError';
        throw new ApiError(timedOut ? 'FSOME did not answer within 60 seconds. Try again, or add a filter to make the search smaller.' : 'Could not reach FSOME. Check your internet connection.', 0, 'network');
      }
      const text = await res.text();
      let json: Row = {};
      try { json = text ? JSON.parse(text) : {}; } catch { if (res.ok) throw new ApiError('FSOME sent an answer that could not be read. Try again.', res.status, 'bad_answer'); }
      if (res.ok) return json as T;
      const wait = Number(res.headers.get('retry-after'));
      if (res.status === 429 && attempt < MAX_RETRIES && !(wait > MAX_WAIT_SECONDS)) {
        const seconds = wait > 0 ? wait : 2 ** attempt;
        this.note(`Limit reached. Trying again in ${seconds} s.`);
        await sleep(seconds * 1000);
        continue;
      }
      throw new ApiError(String(json.detail || json.title || `FSOME answered with status ${res.status}.`), res.status, String(json.error || ''), json.request_id as string | undefined);
    }
  }

  /** Reads pages until `max` records or the end, and hands every page over as it comes. */
  async *pages(path: string, body: Row, max: number): AsyncGenerator<Page> {
    let left = max, cursor: string | null = null;
    while (left > 0) {
      const page: Page = await this.call<Page>('POST', path, { ...body, limit: Math.min(100, left), ...(cursor && { cursor }) });
      yield page;
      left -= page.data.length;
      if (!page.has_more || !page.next_cursor || page.data.length === 0) return;
      cursor = page.next_cursor;
    }
  }
}
