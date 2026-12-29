// Cloudflare Access: every request carries a signed login token (RS256 JWT).
// Without a valid one for this application and an allowed address, nothing happens.
interface Jwk { kid: string; kty: string; n: string; e: string }
type Login = Pick<Env, 'ACCESS_CERTS_URL' | 'ALLOWED_EMAILS' | 'DEV_USER'> & { ACCESS_TEAM: string; ACCESS_AUD: string };
let certs: Map<string, CryptoKey> = new Map(), fetchedAt = 0;

function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
const list = (s: string | undefined) => (s || '').split(',').map(x => x.trim()).filter(Boolean);

async function signingKey(env: Login, kid: string): Promise<CryptoKey> {
  const known = certs.get(kid);
  if (known && Date.now() - fetchedAt < 6 * 3600_000) return known;
  if (Date.now() - fetchedAt < 30_000 && certs.size) throw new Error('unknown signing key');
  const r = await fetch(env.ACCESS_CERTS_URL || `https://${env.ACCESS_TEAM}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('cannot fetch Access keys: ' + r.status);
  const body = await r.json() as { keys?: Jwk[] };
  const m = new Map<string, CryptoKey>();
  for (const k of body.keys || []) {
    if (k.kty !== 'RSA') continue;
    m.set(k.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  certs = m; fetchedAt = Date.now();
  const key = m.get(kid);
  if (!key) throw new Error('unknown signing key');
  return key;
}

export async function userEmail(env: Login, req: Request): Promise<string> {
  const allowed = list(env.ALLOWED_EMAILS).map(s => s.toLowerCase());
  const auds = list(env.ACCESS_AUD);
  // Test login: only while no Access application is configured, and only on this computer.
  if (!auds.length && env.DEV_USER && ['localhost', '127.0.0.1'].includes(new URL(req.url).hostname)) return env.DEV_USER;
  if (!env.ACCESS_TEAM || !auds.length || !allowed.length) throw new Error('login is not configured');
  const parts = (req.headers.get('Cf-Access-Jwt-Assertion') || '').split('.');
  if (parts.length !== 3) throw new Error('no Cloudflare Access login');
  const json = (s: string) => JSON.parse(new TextDecoder().decode(unb64url(s)));
  const hdr = json(parts[0]) as { alg?: string; kid?: string };
  if (hdr.alg !== 'RS256' || !hdr.kid) throw new Error('bad token');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await signingKey(env, hdr.kid), unb64url(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('token signature is not valid');
  const c = json(parts[1]) as { aud?: string | string[]; email?: string; exp?: number; nbf?: number; iss?: string };
  const now = Math.floor(Date.now() / 1000);
  if (!c.exp || now > c.exp + 30 || (c.nbf && now + 30 < c.nbf)) throw new Error('login expired');
  if (c.iss !== 'https://' + env.ACCESS_TEAM) throw new Error('token from another team');
  if (![c.aud].flat().some(a => a && auds.includes(a))) throw new Error('token is for another application');
  const email = (c.email || '').toLowerCase();
  if (!allowed.includes(email)) throw new Error('this address is not allowed');
  return email;
}
