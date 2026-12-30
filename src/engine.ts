/**
 * Public engine surface used by the app.
 *
 * The actual engine script lives in `engine.raw.ts` (readable source) and is
 * transpiled to broadly-compatible JavaScript into `engine.compiled.ts` by
 * `scripts/transpile-engine.mjs`, because some Android WebViews reject newer
 * syntax. Regenerate with `npm run build:engine`.
 */
import { ENGINE_SOURCE } from './engine.compiled';

export { ENGINE_SOURCE };

export const PCARE_URL = 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login';
export const PCARE_LOGOUT_URL =
  'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Home/Logout';

/** True for any page on the BPJS domain (the mobile login redirects across subdomains). */
export function isPcareUrl(url: string): boolean {
  return /^https:\/\/([\w-]+\.)*bpjs-kesehatan\.go\.id(\/|$)/.test(url);
}

export const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

export const ENGINE_INJECTION = `${ENGINE_SOURCE}\ntrue;`;
