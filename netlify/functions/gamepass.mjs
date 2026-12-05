const ALLOWED_ORIGIN = '*';

const CORS = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function roblox(step, url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) { const e = new Error('roblox ' + r.status); e.step = step; e.code = r.status; throw e; }
  return r.json();
}

function priceOf(p) {
  if (p.isForSale === false) return null;
  const v = [p.price, p.priceInRobux, p.priceInformation && p.priceInformation.defaultPriceInRobux]
    .find((x) => typeof x === 'number');
  return v === undefined ? null : v;
}

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });

  const username = (new URL(req.url).searchParams.get('username') || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return json({ status: 'bad_username' }, 400);

  try {
    const found = await roblox('user', 'https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }),
    });
    const user = found.data && found.data[0];
    if (!user) return json({ status: 'no_user' });

    const owned = await roblox('games',
      `https://games.roblox.com/v2/users/${user.id}/games?accessFilter=Public&limit=50&sortOrder=Asc`
    );
    const games = (owned.data || []).slice(0, 15);
    if (!games.length) return json({ status: 'no_games', username: user.name });

    let failed = 0, lastCode = 0;
    const lists = await Promise.all(
      games.map((g) =>
        roblox('passes', `https://apis.roblox.com/game-passes/v1/universes/${g.id}/game-passes?passView=Full&pageSize=100`)
          .then((r) =>
            (r.gamePasses || r.data || []).map((p) => ({
              id: p.id || p.gamePassId,
              name: p.name || p.displayName,
              price: priceOf(p),
              forSale: p.isForSale !== false,
              game: g.name,
              keys: Object.keys(p).slice(0, 25),
            }))
          )
          .catch((e) => { failed++; lastCode = e.code || 0; return []; })
      )
    );
    if (failed === games.length) return json({ status: 'error', step: 'passes', code: lastCode }, 502);

    const all = lists.flat();
    if (all.some((p) => p.forSale) && !all.some((p) => p.price !== null)) {
      return json({ status: 'error', step: 'price', code: 0, keys: all[0].keys }, 502);
    }
    return json({
      status: 'ok',
      username: user.name,
      games: games.length,
      passes: all.slice(0, 200).map(({ keys, forSale, ...p }) => p),
    });
  } catch (e) {
    return json({ status: 'error', step: e.step || 'network', code: e.code || 0, msg: String(e.message || e).slice(0, 120) }, 502);
  }
};

export const config = { path: '/api/gamepass' };
