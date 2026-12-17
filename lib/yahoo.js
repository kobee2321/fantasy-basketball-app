'use strict';

const axios = require('axios');
const { MY_TEAM, norm, num } = require('./common');

const AUTH_URL = 'https://api.login.yahoo.com/oauth2/request_auth';
const TOKEN_URL = 'https://api.login.yahoo.com/oauth2/get_token';
const FANTASY_BASE = 'https://fantasysports.yahooapis.com/fantasy/v2';

// Yahoo NBA display-only composite stat IDs (e.g. FGM/FGA, FTM/FTA)
const DISPLAY_ONLY_STAT_IDS = new Set(['9004003', '9007006']);

class YahooApiError extends Error {
  constructor(message, { status = 500, code = 'YAHOO_ERROR', detail = '', hint = '' } = {}) {
    super(message);
    this.name = 'YahooApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.hint = hint;
  }
}

function extractYahooError(err) {
  const status = err?.response?.status || 500;
  const data = err?.response?.data;
  let detail = '';
  let code = 'YAHOO_ERROR';

  if (typeof data === 'string') {
    const descMatch = data.match(/<description>([\s\S]*?)<\/description>/i);
    detail = descMatch ? descMatch[1].trim() : data.slice(0, 400);
  } else if (data && typeof data === 'object') {
    code = data.error || data.error_code || code;
    detail =
      data.error_description ||
      data.error?.description ||
      data.message ||
      JSON.stringify(data).slice(0, 400);
  } else {
    detail = err?.message || 'Unknown Yahoo API error';
  }

  let hint = '';
  const lower = `${code} ${detail}`.toLowerCase();
  if (status === 401 || lower.includes('token_expired') || lower.includes('invalid_token')) {
    hint = 'Your Yahoo session expired. Click "Sign in with Yahoo" to reconnect.';
  } else if (
    status === 403 ||
    lower.includes('not authorized') ||
    lower.includes('permission') ||
    lower.includes('scope')
  ) {
    hint =
      'Yahoo denied access to Fantasy Sports data (HTTP 403). Verify that your Yahoo Developer App has "Fantasy Sports: Read" enabled and approved by Yahoo.';
  } else if (lower.includes('redirect_uri')) {
    hint =
      'Redirect URI mismatch. Make sure REDIRECT_URI in .env exactly matches the Redirect URI registered in your Yahoo Developer App.';
  } else if (lower.includes('invalid_client')) {
    hint = 'Invalid Yahoo Client ID or Client Secret. Check YAHOO_CLIENT_ID and YAHOO_CLIENT_SECRET in .env.';
  }

  return new YahooApiError(`Yahoo API error (${status}): ${detail}`, { status, code, detail, hint });
}

function buildAuthUrl({ clientId, redirectUri, state, scope }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    language: 'en-us',
  });
  if (state) params.set('state', state);
  if (scope) params.set('scope', scope);
  return `${AUTH_URL}?${params.toString()}`;
}

async function exchangeCodeForTokens({ clientId, clientSecret, redirectUri, code, http = axios }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  }).toString();

  try {
    const res = await http.post(TOKEN_URL, body, {
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 30000,
    });
    const d = res.data || {};
    if (!d.access_token) {
      throw new YahooApiError('Yahoo token endpoint did not return an access_token.', {
        status: 502,
        detail: JSON.stringify(d).slice(0, 300),
      });
    }
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token || null,
      expiresAt: Date.now() + Number(d.expires_in || 3600) * 1000,
      tokenType: d.token_type || 'bearer',
    };
  } catch (err) {
    if (err instanceof YahooApiError) throw err;
    throw extractYahooError(err);
  }
}

async function refreshAccessToken({ clientId, clientSecret, redirectUri, refreshToken, http = axios }) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if (redirectUri) params.set('redirect_uri', redirectUri);

  try {
    const res = await http.post(TOKEN_URL, params.toString(), {
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 30000,
    });
    const d = res.data || {};
    if (!d.access_token) {
      throw new YahooApiError('Yahoo refresh endpoint did not return an access_token.', {
        status: 502,
        detail: JSON.stringify(d).slice(0, 300),
      });
    }
    return {
      accessToken: d.access_token,
      refreshToken: d.refresh_token || refreshToken,
      expiresAt: Date.now() + Number(d.expires_in || 3600) * 1000,
      tokenType: d.token_type || 'bearer',
    };
  } catch (err) {
    if (err instanceof YahooApiError) throw err;
    throw extractYahooError(err);
  }
}

// ---------- Yahoo XML-shaped JSON helpers ----------

function flat(x) {
  if (!x) return {};
  if (Array.isArray(x)) {
    const out = {};
    for (const item of x) {
      if (item && typeof item === 'object') {
        Object.assign(out, flat(item));
      }
    }
    return out;
  }
  if (typeof x === 'object') return x;
  return {};
}

function coll(c, key) {
  if (!c) return [];
  if (Array.isArray(c)) {
    return c.map((item) => (item && typeof item === 'object' && key in item ? item[key] : item)).filter(Boolean);
  }
  if (typeof c === 'object') {
    if ('count' in c) {
      const count = Number(c.count) || 0;
      const out = [];
      for (let i = 0; i < count; i += 1) {
        const entry = c[String(i)];
        if (entry !== undefined) {
          out.push(entry && typeof entry === 'object' && key in entry ? entry[key] : entry);
        }
      }
      return out;
    }
    if (key in c) {
      return Array.isArray(c[key]) ? c[key] : [c[key]];
    }
  }
  return [];
}

function findCollection(node, collectionName) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findCollection(item, collectionName);
      if (found) return found;
    }
    return null;
  }
  if (collectionName in node && node[collectionName] && typeof node[collectionName] === 'object') {
    const target = node[collectionName];
    if ('count' in target || Array.isArray(target)) return target;
  }
  for (const v of Object.values(node)) {
    const found = findCollection(v, collectionName);
    if (found) return found;
  }
  return null;
}

function parseCategories(settings) {
  const rawStats = settings?.stat_categories?.stats || [];
  const cats = [];
  for (const s of rawStats) {
    const st = s?.stat || s;
    if (!st) continue;
    const id = String(st.stat_id ?? '');
    if (!id) continue;
    if (String(st.enabled ?? '1') === '0') continue;
    if (String(st.is_only_display_stat ?? '0') === '1') continue;
    if (DISPLAY_ONLY_STAT_IDS.has(id)) continue;
    if (st.position_type === 'BN') continue;
    const name = st.display_name || st.name || id;
    cats.push({
      id,
      name,
      lower_better: String(st.sort_order ?? '1') === '0',
      pct: name.endsWith('%'),
    });
  }
  return cats;
}

function parsePlayer(item, cats, { divideByGp = false } = {}) {
  const p = item && typeof item === 'object' && 'player' in item ? item.player : item;
  const info = Array.isArray(p) ? flat(p[0]) : flat(p);
  const extra = Array.isArray(p) ? flat(p.slice(1)) : {};
  const idMap = new Map(cats.map((c) => [c.id, c]));

  const rawStatList = extra?.player_stats?.stats || [];
  let gp = 0;
  for (const s of rawStatList) {
    const st = s?.stat || s;
    if (st && String(st.stat_id) === '0') {
      gp = num(st.value, 0);
      break;
    }
  }

  const stats = {};
  for (const s of rawStatList) {
    const st = s?.stat || s;
    if (!st) continue;
    const cat = idMap.get(String(st.stat_id));
    if (!cat) continue;
    let val = num(st.value, 0);
    if (divideByGp && gp > 0 && !cat.pct) {
      val = val / gp;
    }
    stats[cat.name] = val;
  }

  const nm = info.name;
  const fullName = nm && typeof nm === 'object' ? (nm.full || `${nm.first || ''} ${nm.last || ''}`.trim()) : String(nm || '');
  return {
    id: String(info.player_key || info.player_id || fullName),
    name: fullName,
    pos: info.display_position || '',
    team: info.editorial_team_abbr || '',
    status: info.status || '',
    injury: info.injury_note || '',
    _gp: gp,
    _stats: stats,
  };
}

function parsePlayers(json, cats, opts = {}) {
  const c = findCollection(json, 'players');
  if (!c) return [];
  return coll(c, 'player').map((item) => parsePlayer(item, cats, opts)).filter((p) => p.name);
}

function mergePlayerStats(seasonList, recentList) {
  const recentMap = new Map(recentList.map((p) => [p.id, p._stats]));
  return seasonList.map((p) => {
    const { _stats, _gp, ...rest } = p;
    const rec = recentMap.get(p.id);
    const hasRecent = rec && Object.values(rec).some((v) => v !== 0);
    return {
      ...rest,
      season: _stats || {},
      recent: hasRecent ? rec : (_stats || {}),
    };
  });
}

function isTeamOwnedByCurrentUser(teamObj, ownedTeamKeys) {
  if (ownedTeamKeys && ownedTeamKeys.has(teamObj.team_key)) return true;
  if (String(teamObj.is_owned_by_current_login ?? '0') === '1') return true;
  const managers = Array.isArray(teamObj.managers)
    ? teamObj.managers
    : coll(teamObj.managers, 'manager');
  for (const m of managers) {
    const mgr = m?.manager || m;
    if (mgr && String(mgr.is_current_login ?? '0') === '1') return true;
  }
  return false;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx;
      idx += 1;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function createYahooClient({ getTokens, onTokensRefreshed, clientId, clientSecret, redirectUri, http = axios }) {
  async function ensureToken() {
    let tokens = getTokens();
    if (!tokens || !tokens.accessToken) {
      throw new YahooApiError('Not signed in to Yahoo.', {
        status: 401,
        code: 'NOT_AUTHENTICATED',
        hint: 'Click "Sign in with Yahoo" to authorize your account.',
      });
    }
    if (tokens.refreshToken && tokens.expiresAt && Date.now() >= tokens.expiresAt - 60000) {
      tokens = await refreshAccessToken({
        clientId,
        clientSecret,
        redirectUri,
        refreshToken: tokens.refreshToken,
        http,
      });
      if (onTokensRefreshed) onTokensRefreshed(tokens);
    }
    return tokens;
  }

  async function apiGet(apiPath) {
    const sep = apiPath.includes('?') ? '&' : '?';
    const url = `${FANTASY_BASE}${apiPath}${sep}format=json`;
    let refreshedOnce = false;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const tokens = await ensureToken();
      try {
        const res = await http.get(url, {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          timeout: 30000,
        });
        return res.data;
      } catch (err) {
        const status = err?.response?.status;
        if (status === 401 && !refreshedOnce && tokens.refreshToken) {
          refreshedOnce = true;
          const next = await refreshAccessToken({
            clientId,
            clientSecret,
            redirectUri,
            refreshToken: tokens.refreshToken,
            http,
          });
          if (onTokensRefreshed) onTokensRefreshed(next);
          continue;
        }
        if ([429, 500, 502, 503, 504].includes(status) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw extractYahooError(err);
      }
    }
    throw new YahooApiError(`Failed to fetch ${apiPath}`, { status: 502 });
  }

  async function fetchOwnedTeamKeys() {
    const keys = new Set();
    try {
      const j = await apiGet('/users;use_login=1/games;game_codes=nba/teams');
      const user = coll(j?.fantasy_content?.users, 'user')[0];
      if (!user) return keys;
      const games = coll(flat(Array.isArray(user) ? user.slice(1) : user).games, 'game');
      for (const g of games) {
        const gm = flat(g);
        for (const t of coll(gm.teams, 'team')) {
          const team = flat(t);
          if (team.team_key) keys.add(team.team_key);
        }
      }
    } catch {
      // Non-fatal; fallback to standings metadata & MY_TEAM match
    }
    return keys;
  }

  async function fetchGamesWithLeagues() {
    let j = await apiGet('/users;use_login=1/games;game_codes=nba/leagues');
    let user = coll(j?.fantasy_content?.users, 'user')[0];
    let games = user ? coll(flat(Array.isArray(user) ? user.slice(1) : user).games, 'game').map(flat) : [];

    // Fallback to game_keys=nba (current active NBA season) if game_codes returned no leagues
    const hasAnyLeague = games.some((g) => coll(g.leagues, 'league').length > 0);
    if (!hasAnyLeague) {
      j = await apiGet('/users;use_login=1/games;game_keys=nba/leagues');
      user = coll(j?.fantasy_content?.users, 'user')[0];
      games = user ? coll(flat(Array.isArray(user) ? user.slice(1) : user).games, 'game').map(flat) : [];
    }
    return { games, raw: j };
  }

  async function fetchRosterPlayers(teamKey, cats) {
    let seasonList = [];
    try {
      const jAvg = await apiGet(`/team/${teamKey}/roster/players/stats;type=average_season`);
      seasonList = parsePlayers(jAvg, cats);
    } catch {
      // Fallback to season totals (normalized by GP if Yahoo returns stat_id 0)
      try {
        const jTot = await apiGet(`/team/${teamKey}/roster/players/stats;type=season`);
        seasonList = parsePlayers(jTot, cats, { divideByGp: true });
      } catch {
        const jBasic = await apiGet(`/team/${teamKey}/roster/players`);
        seasonList = parsePlayers(jBasic, cats);
      }
    }

    let recentList = [];
    try {
      const jRec = await apiGet(`/team/${teamKey}/roster/players/stats;type=lastmonth`);
      recentList = parsePlayers(jRec, cats, { divideByGp: true });
    } catch {
      recentList = [];
    }
    return mergePlayerStats(seasonList, recentList);
  }

  async function fetchAvailablePlayers(leagueKey, cats) {
    const seen = new Set();
    const out = [];

    const fetchStatusPages = async (status, maxStart) => {
      for (let start = 0; start < maxStart; start += 25) {
        const base = `/league/${leagueKey}/players;status=${status};sort=AR;count=25;start=${start}`;
        let a = [];
        try {
          a = parsePlayers(await apiGet(`${base}/stats;type=average_season`), cats);
        } catch {
          try {
            a = parsePlayers(await apiGet(`${base}/stats;type=season`), cats, { divideByGp: true });
          } catch {
            break;
          }
        }
        if (!a.length) break;

        let b = [];
        try {
          b = parsePlayers(await apiGet(`${base}/stats;type=lastmonth`), cats, { divideByGp: true });
        } catch {
          b = [];
        }
        for (const p of mergePlayerStats(a, b)) {
          if (!seen.has(p.id)) {
            seen.add(p.id);
            out.push(p);
          }
        }
        if (a.length < 25) break;
      }
    };

    // status=A fetches both Free Agents (FA) and Waivers (W) in one stream
    await fetchStatusPages('A', 100);
    if (!out.length) {
      await fetchStatusPages('FA', 75);
      await fetchStatusPages('W', 50);
    }
    return out;
  }

  async function fetchLeague(lg, season, ownedTeamKeys) {
    const lk = lg.league_key;
    const jSet = await apiGet(`/league/${lk}/settings`);
    const leagueArr = jSet?.fantasy_content?.league;
    const settingsContainer = Array.isArray(leagueArr) ? flat(leagueArr.slice(1)).settings : leagueArr?.settings;
    const settings = flat(settingsContainer);
    const cats = parseCategories(settings);
    const scoringType = settings.scoring_type || lg.scoring_type || 'head';
    const points = scoringType === 'headpoint' || scoringType === 'point';

    const weights = {};
    if (points) {
      for (const m of settings?.stat_modifiers?.stats || []) {
        const st = m?.stat || m;
        if (st) weights[String(st.stat_id)] = num(st.value, 0);
      }
    }

    let teamsRaw = [];
    try {
      const jSt = await apiGet(`/league/${lk}/standings`);
      teamsRaw = coll(findCollection(jSt, 'teams'), 'team');
    } catch {
      teamsRaw = [];
    }
    if (!teamsRaw.length) {
      const jTm = await apiGet(`/league/${lk}/teams`);
      teamsRaw = coll(findCollection(jTm, 'teams'), 'team');
    }

    const parsedTeams = teamsRaw.map((raw) => {
      const t = flat(raw);
      const ot = t?.team_standings?.outcome_totals || {};
      const wins = ot.wins ?? 0;
      const losses = ot.losses ?? 0;
      const ties = ot.ties ?? 0;
      return {
        key: t.team_key,
        name: t.name || t.team_key,
        mine: isTeamOwnedByCurrentUser(t, ownedTeamKeys),
        rank: parseInt(t?.team_standings?.rank, 10) || null,
        record: `${wins}-${losses}-${ties}`,
        players: [],
      };
    });

    // Fallback to MY_TEAM name matching only if Yahoo ownership flags didn't identify any team
    if (!parsedTeams.some((t) => t.mine) && MY_TEAM) {
      const target = norm(MY_TEAM);
      for (const t of parsedTeams) {
        if (norm(t.name) === target) {
          t.mine = true;
          break;
        }
      }
    }

    // Fetch rosters with bounded concurrency so multi-league sync stays fast
    await mapLimit(parsedTeams, 4, async (team) => {
      team.players = await fetchRosterPlayers(team.key, cats);
    });

    const fa = await fetchAvailablePlayers(lk, cats);

    const league = {
      league_key: lk,
      name: lg.name || lk,
      season: String(season),
      scoring_type: scoringType,
      points,
      categories: cats,
      teams: parsedTeams,
      free_agents: fa,
    };

    if (points) {
      league.categories = [{ id: 'fpts', name: 'FPTS', lower_better: false, pct: false }];
      const idByName = new Map(cats.map((c) => [c.name, c.id]));
      const allPlayers = parsedTeams.flatMap((t) => t.players).concat(fa);
      for (const p of allPlayers) {
        for (const statKey of ['season', 'recent']) {
          let total = 0;
          for (const [catName, val] of Object.entries(p[statKey] || {})) {
            total += (weights[idByName.get(catName)] || 0) * val;
          }
          p[statKey] = { FPTS: Math.round(total * 100) / 100 };
        }
      }
    }

    return league;
  }

  async function fetchAll({ season = null } = {}) {
    const [{ games }, ownedTeamKeys] = await Promise.all([
      fetchGamesWithLeagues(),
      fetchOwnedTeamKeys(),
    ]);

    const gamesWithLeagues = games.filter((g) => coll(g.leagues, 'league').length > 0);
    const availableSeasons = [...new Set(gamesWithLeagues.map((g) => String(g.season)).filter(Boolean))]
      .sort((a, b) => Number(b) - Number(a));

    if (!availableSeasons.length) {
      throw new YahooApiError('Signed in to Yahoo, but no NBA Fantasy leagues were found on this account.', {
        status: 404,
        code: 'NO_LEAGUES_FOUND',
        detail: `Yahoo returned ${games.length} NBA game record(s) with 0 leagues.`,
        hint: 'Check that you signed in with the exact Yahoo account that owns your NBA Fantasy leagues.',
      });
    }

    const activeSeason = season && availableSeasons.includes(String(season))
      ? String(season)
      : availableSeasons[0];

    const rawLeagues = [];
    for (const g of gamesWithLeagues) {
      if (String(g.season) !== activeSeason) continue;
      for (const lg of coll(g.leagues, 'league')) {
        rawLeagues.push(flat(lg));
      }
    }

    const leagues = [];
    for (const lg of rawLeagues) {
      leagues.push(await fetchLeague(lg, activeSeason, ownedTeamKeys));
    }

    return {
      leagues,
      activeSeason,
      availableSeasons,
      ownedTeamCount: ownedTeamKeys.size,
    };
  }

  async function probe() {
    const { games } = await fetchGamesWithLeagues();
    const ownedTeamKeys = await fetchOwnedTeamKeys();
    return {
      ok: true,
      owned_team_keys: [...ownedTeamKeys],
      games: games.map((g) => ({
        game_key: g.game_key,
        season: g.season,
        code: g.code,
        name: g.name,
        leagues: coll(g.leagues, 'league').map((l) => {
          const fl = flat(l);
          return {
            league_key: fl.league_key,
            name: fl.name,
            num_teams: fl.num_teams,
            scoring_type: fl.scoring_type,
          };
        }),
      })),
    };
  }

  return { apiGet, fetchAll, probe };
}

module.exports = {
  AUTH_URL,
  TOKEN_URL,
  FANTASY_BASE,
  YahooApiError,
  extractYahooError,
  buildAuthUrl,
  exchangeCodeForTokens,
  refreshAccessToken,
  flat,
  coll,
  findCollection,
  parseCategories,
  parsePlayer,
  parsePlayers,
  mergePlayerStats,
  isTeamOwnedByCurrentUser,
  createYahooClient,
};
