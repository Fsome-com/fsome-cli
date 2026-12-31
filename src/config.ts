import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'fsome', 'config.json');

export function readKey(): { key?: string; from: string } {
  if (process.env.FSOME_API_KEY?.trim()) return { key: process.env.FSOME_API_KEY.trim(), from: 'FSOME_API_KEY' };
  try { return { key: JSON.parse(fs.readFileSync(file(), 'utf8')).api_key || undefined, from: file() }; } catch { return { from: '' }; }
}

export function saveKey(key: string): string {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(f, JSON.stringify({ api_key: key }, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(f, 0o600); // the mode above only counts for a new file
  return f;
}

export function removeKey(): boolean {
  try { fs.unlinkSync(file()); return true; } catch { return false; }
}
