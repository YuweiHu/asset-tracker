/* asset-sync：個人資產管理的後端。
 *   KV (HOLDINGS)  目前持倉整包 JSON，跨裝置同步
 *   D1 (DB)        每日結算快照，歷史走勢
 * Secrets（用 `wrangler secret put` 設定）：AUTH_USER、AUTH_PASS_HASH（密碼的 SHA-256 小寫十六進位）、
 *   JWT_SECRET、CRON_SECRET、FINMIND_TOKEN */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { settle } from './settle.js';
import { getMargins, getQuotes } from './quotes.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type',
  'Access-Control-Max-Age': '86400',
};
const json = (body, status = 200) => Response.json(body, { status, headers: CORS });

// 登入憑證是 30 天的 HS256 JWT
const base64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const sign = (data, env) => createHmac('sha256', env.JWT_SECRET).update(data).digest('base64url');

function issueToken(sub, env) {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  const data = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ sub, exp })}`;
  return { token: `${data}.${sign(data, env)}`, exp };
}

function isAuthorized(req, env) {
  const [, data, payload, signature] = /^Bearer ([^.]+\.([^.]+))\.([^.]+)$/.exec(req.headers.get('Authorization')) || [];
  if (!data) return false;
  const given = Buffer.from(signature), expected = Buffer.from(sign(data, env));
  return given.length === expected.length && timingSafeEqual(given, expected) && JSON.parse(Buffer.from(payload, 'base64url')).exp > Date.now() / 1000;
}

export default {
  async fetch(req, env) {
    const { pathname, searchParams } = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

    switch (`${req.method} ${pathname}`) {
      case 'GET /':
      case 'GET /health':
        return json({ ok: true, service: 'asset-sync' });
      case 'POST /login': {
        const { username, password = '' } = await req.json().catch(() => ({}));
        const hash = createHash('sha256').update(String(password)).digest('hex');
        return hash === env.AUTH_PASS_HASH && username === env.AUTH_USER ? json(issueToken(username, env)) : json({ error: '帳號或密碼錯誤' }, 401);
      }
      case 'GET /margins':
        return getMargins(env).then(json, (e) => json({ error: e.message }, 502));
      case 'POST /settle': // 手動補算
        if (!env.CRON_SECRET || req.headers.get('X-Cron-Key') !== env.CRON_SECRET) return json({ error: 'forbidden' }, 403);
        return json(await settle(env, searchParams.get('session') === 'us' ? 'us' : 'tw'));
    }
    if (!isAuthorized(req, env)) return json({ error: 'unauthorized' }, 401);

    switch (`${req.method} ${pathname}`) {
      case 'GET /holdings':
        return json(await env.HOLDINGS.get('state', 'json'));
      case 'PUT /holdings':
        await env.HOLDINGS.put('state', await req.text());
        return json({ ok: true });
      case 'GET /quotes': // ?symbols=AAPL,VOO
        return json({ quotes: await getQuotes((searchParams.get('symbols') || '').split(',').filter(Boolean)) });
      case 'GET /history': {
        const since = Date.now() - (+searchParams.get('days') || 90) * 864e5;
        const { results } = await env.DB.prepare('SELECT * FROM snapshots WHERE ts >= ? ORDER BY ts').bind(since).all();
        return json({ snapshots: results });
      }
    }
    return json({ error: 'not found' }, 404);
  },

  // cron：台股場次在 UTC 06、07 時，美股在 21:30、22:30
  async scheduled(event, env) {
    const r = await settle(env, new Date(event.scheduledTime).getUTCHours() >= 12 ? 'us' : 'tw');
    if (!r.ok) console.log('settle skipped:', r.error);
  },
};
