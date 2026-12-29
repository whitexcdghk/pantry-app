import { start, checks } from './server.mjs';
const { is, end } = checks('login');
const gen = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const good = await gen(), other = await gen(), jwk = await crypto.subtle.exportKey('jwk', good.publicKey);
const b64 = x => Buffer.from(x).toString('base64url'), t = Math.floor(Date.now() / 1000), team = 'team.example.test';
const token = async (over = {}, key = good.privateKey, head = {}) => { const m = b64(JSON.stringify({ alg: 'RS256', kid: 'k1', ...head })) + '.' + b64(JSON.stringify({ aud: ['app'], email: 'me@example.test', exp: t + 600, iss: 'https://' + team, ...over })); return m + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(m))); };
const routes = { '/certs': { keys: [{ ...jwk, kid: 'k1' }] } };
const [s, none] = await Promise.all([start({ ACCESS_AUD: 'app', ACCESS_TEAM: team }, { routes }), start({ DEV_USER: '' })]);
const get = async (srv, tok) => (await fetch(srv.url + '/api/state', { headers: tok ? { 'Cf-Access-Jwt-Assertion': tok } : {} })).status;
try {
  is('valid login', await get(s, await token()), 200);
  is('second person', await get(s, await token({ email: 'You@Example.test' })), 200);
  is('no login (test login is off)', await get(s), 401);
  is('stranger', await get(s, await token({ email: 'x@example.test' })), 401);
  is('expired', await get(s, await token({ exp: t - 100 })), 401);
  is('other application', await get(s, await token({ aud: ['another-app'] })), 401);
  is('other team', await get(s, await token({ iss: 'https://evil.test' })), 401);
  is('forged signature', await get(s, await token({}, other.privateKey)), 401);
  is('unsigned', await get(s, await token({}, good.privateKey, { alg: 'none' })), 401);
  is('rubbish', await get(s, 'a.b.c'), 401);
  is('changes need a login too', (await s.post('shopping', { text: 'x' })).status, 401);
  is('nothing configured: closed', await get(none), 401);
} finally { await Promise.all([s.stop(), none.stop()]); }
end();
