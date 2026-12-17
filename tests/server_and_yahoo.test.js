'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const yahoo = require('../lib/yahoo');
const analysis = require('../lib/analysis');
const articles = require('../lib/articles');
const { createApp } = require('../server');

function makeYahooPlayer(key, name, pos, stats, status = '') {
  return {
    player: [
      [
        { player_key: key },
        { player_id: key.split('.').pop() },
        { name: { full: name } },
        { editorial_team_abbr: 'LAL' },
        { display_position: pos },
        { status },
      ],
      {
        player_stats: {
          coverage_type: 'season',
          stats: Object.entries(stats).map(([stat_id, value]) => ({ stat: { stat_id, value: String(value) } })),
        },
      },
    ],
  };
}

function buildMockYahooHttp({ failWith403 = false, expireOnce = false } = {}) {
  let tokenRefreshes = 0;
  let expiredTriggered = false;

  const team1Players = [
    makeYahooPlayer('454.p.1', 'Nikola Jokic', 'C', { 5: '.580', 12: '28.5', 15: '12.4', 16: '9.8', 19: '3.1' }),
    makeYahooPlayer('454.p.2', 'Jalen Brunson', 'PG', { 5: '.485', 12: '26.2', 15: '3.4', 16: '7.1', 19: '2.3' }),
    makeYahooPlayer('454.p.3', 'Mikal Bridges', 'SG,SF', { 5: '.470', 12: '18.1', 15: '4.2', 16: '3.5', 19: '1.6' }),
    makeYahooPlayer('454.p.4', 'Brook Lopez', 'C', { 5: '.480', 12: '12.5', 15: '5.3', 16: '1.5', 19: '1.1' }),
    makeYahooPlayer('454.p.5', 'Bench Guy', 'SG', { 5: '.420', 12: '8.0', 15: '2.5', 16: '1.8', 19: '1.5' }),
  ];
  const team2Players = [
    makeYahooPlayer('454.p.10', 'Shai Gilgeous-Alexander', 'PG', { 5: '.535', 12: '31.2', 15: '5.5', 16: '6.2', 19: '2.2' }),
    makeYahooPlayer('454.p.11', 'Anthony Davis', 'PF,C', { 5: '.555', 12: '25.1', 15: '12.2', 16: '3.4', 19: '2.1' }),
    makeYahooPlayer('454.p.12', 'Desmond Bane', 'SG,SF', { 5: '.465', 12: '20.4', 15: '4.6', 16: '5.1', 19: '2.4' }),
    makeYahooPlayer('454.p.13', 'Jarrett Allen', 'C', { 5: '.640', 12: '15.2', 15: '10.6', 16: '2.2', 19: '1.4' }),
    makeYahooPlayer('454.p.14', 'Role Player', 'SF', { 5: '.440', 12: '10.2', 15: '4.1', 16: '2.0', 19: '1.2' }),
  ];
  const faPlayers = [
    makeYahooPlayer('454.p.99', 'Reed Sheppard', 'PG,SG', { 5: '.495', 12: '15.4', 15: '3.8', 16: '5.2', 19: '1.3' }),
    makeYahooPlayer('454.p.98', 'Tari Eason', 'SF,PF', { 5: '.505', 12: '13.2', 15: '7.1', 16: '1.8', 19: '1.2' }),
  ];
  // Simulate Yahoo lastmonth returning 30-day totals (10 games) WITHOUT stat_id=0 GP
  const faRecentTotals = [
    makeYahooPlayer('454.p.99', 'Reed Sheppard', 'PG,SG', { 5: '.510', 12: '180', 15: '42', 16: '60', 19: '14' }),
    makeYahooPlayer('454.p.98', 'Tari Eason', 'SF,PF', { 5: '.490', 12: '125', 15: '68', 16: '15', 19: '11' }),
  ];

  const packPlayers = (arr) => {
    const out = { count: arr.length };
    arr.forEach((p, i) => { out[String(i)] = p; });
    return out;
  };

  return {
    getRefreshCount: () => tokenRefreshes,
    async post(url, body, config) {
      assert.equal(url, yahoo.TOKEN_URL);
      assert.ok(config.headers.Authorization.startsWith('Basic '));
      const params = new URLSearchParams(body);
      if (params.get('grant_type') === 'authorization_code') {
        assert.equal(params.get('code'), 'valid-auth-code');
        return {
          data: {
            access_token: 'access-tok-1',
            refresh_token: 'refresh-tok-1',
            expires_in: 3600,
            token_type: 'bearer',
          },
        };
      }
      if (params.get('grant_type') === 'refresh_token') {
        tokenRefreshes += 1;
        return {
          data: {
            access_token: 'access-tok-2',
            refresh_token: 'refresh-tok-2',
            expires_in: 3600,
            token_type: 'bearer',
          },
        };
      }
      throw new Error(`Unexpected grant_type: ${params.get('grant_type')}`);
    },
    async get(url, config) {
      if (failWith403) {
        const err = new Error('Forbidden');
        err.response = {
          status: 403,
          data: { error: { description: 'This application is not authorized to access Fantasy Sports API.' } },
        };
        throw err;
      }
      if (expireOnce && !expiredTriggered) {
        expiredTriggered = true;
        const err = new Error('Unauthorized');
        err.response = { status: 401, data: { error: 'token_expired', error_description: 'Token expired' } };
        throw err;
      }
      assert.ok(config.headers.Authorization.startsWith('Bearer access-tok-'));

      if (url.includes('/users;use_login=1/games;game_codes=nba/leagues')) {
        return {
          data: {
            fantasy_content: {
              users: {
                0: {
                  user: [
                    { guid: 'USER1' },
                    {
                      games: {
                        0: {
                          game: [
                            { game_key: '428', season: '2025', code: 'nba', name: 'Basketball' },
                            {
                              leagues: {
                                0: { league: [{ league_key: '428.l.100', name: 'Old Season League', scoring_type: 'head' }] },
                                count: 1,
                              },
                            },
                          ],
                        },
                        1: {
                          game: [
                            { game_key: '454', season: '2026', code: 'nba', name: 'Basketball' },
                            {
                              leagues: {
                                0: { league: [{ league_key: '454.l.1', name: 'NBAFBHKG', scoring_type: 'head' }] },
                                1: { league: [{ league_key: '454.l.2', name: 'Points League', scoring_type: 'headpoint' }] },
                                count: 2,
                              },
                            },
                          ],
                        },
                        count: 2,
                      },
                    },
                  ],
                },
                count: 1,
              },
            },
          },
        };
      }

      if (url.includes('/users;use_login=1/games;game_codes=nba/teams')) {
        return {
          data: {
            fantasy_content: {
              users: {
                0: {
                  user: [
                    { guid: 'USER1' },
                    {
                      games: {
                        0: {
                          game: [
                            { game_key: '454', season: '2026' },
                            {
                              teams: {
                                0: { team: [[{ team_key: '454.l.1.t.1' }, { name: 'My Custom Name' }]] },
                                1: { team: [[{ team_key: '454.l.2.t.2' }, { name: 'Another Team Name' }]] },
                                count: 2,
                              },
                            },
                          ],
                        },
                        count: 1,
                      },
                    },
                  ],
                },
                count: 1,
              },
            },
          },
        };
      }

      if (url.includes('/league/454.l.1/settings')) {
        return {
          data: {
            fantasy_content: {
              league: [
                { league_key: '454.l.1', name: 'NBAFBHKG', scoring_type: 'head' },
                {
                  settings: [
                    {
                      scoring_type: 'head',
                      stat_categories: {
                        stats: [
                          { stat: { stat_id: 9004003, display_name: 'FGM/A', enabled: '1', is_only_display_stat: '1' } },
                          { stat: { stat_id: 5, display_name: 'FG%', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 12, display_name: 'PTS', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 15, display_name: 'REB', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 16, display_name: 'AST', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 19, display_name: 'TO', sort_order: '0', enabled: '1' } },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          },
        };
      }

      if (url.includes('/league/454.l.2/settings')) {
        return {
          data: {
            fantasy_content: {
              league: [
                { league_key: '454.l.2', name: 'Points League', scoring_type: 'headpoint' },
                {
                  settings: [
                    {
                      scoring_type: 'headpoint',
                      stat_categories: {
                        stats: [
                          { stat: { stat_id: 12, display_name: 'PTS', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 15, display_name: 'REB', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 16, display_name: 'AST', sort_order: '1', enabled: '1' } },
                          { stat: { stat_id: 19, display_name: 'TO', sort_order: '0', enabled: '1' } },
                        ],
                      },
                      stat_modifiers: {
                        stats: [
                          { stat: { stat_id: 12, value: '1' } },
                          { stat: { stat_id: 15, value: '1.2' } },
                          { stat: { stat_id: 16, value: '1.5' } },
                          { stat: { stat_id: 19, value: '-1' } },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          },
        };
      }

      if (url.includes('/standings')) {
        const lk = url.includes('454.l.2') ? '454.l.2' : '454.l.1';
        return {
          data: {
            fantasy_content: {
              league: [
                { league_key: lk },
                {
                  standings: [
                    {
                      teams: {
                        0: {
                          team: [
                            [
                              { team_key: `${lk}.t.1` },
                              { name: lk === '454.l.1' ? 'My Custom Name' : 'Rival One' },
                              { managers: [{ manager: { is_current_login: lk === '454.l.1' ? '1' : '0' } }] },
                            ],
                            { team_standings: { rank: '1', outcome_totals: { wins: '5', losses: '2', ties: '0' } } },
                          ],
                        },
                        1: {
                          team: [
                            [
                              { team_key: `${lk}.t.2` },
                              { name: lk === '454.l.2' ? 'Another Team Name' : 'Rival Two' },
                            ],
                            { team_standings: { rank: '2', outcome_totals: { wins: '3', losses: '4', ties: '0' } } },
                          ],
                        },
                        count: 2,
                      },
                    },
                  ],
                },
              ],
            },
          },
        };
      }

      if (url.includes('/roster/players/stats')) {
        const isTeam1 = url.includes('.t.1/');
        return {
          data: {
            fantasy_content: {
              team: [
                [{ team_key: isTeam1 ? '454.l.1.t.1' : '454.l.1.t.2' }],
                { roster: { 0: { players: packPlayers(isTeam1 ? team1Players : team2Players) } } },
              ],
            },
          },
        };
      }

      if (url.includes('/players;status=A')) {
        const isLastMonth = url.includes('type=lastmonth');
        return {
          data: {
            fantasy_content: {
              league: [
                { league_key: '454.l.1' },
                { players: packPlayers(isLastMonth ? faRecentTotals : faPlayers) },
              ],
            },
          },
        };
      }

      throw new Error(`Unexpected mock GET URL: ${url}`);
    },
  };
}

function request(server, method, reqPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: reqPath,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let chunks = '';
        res.on('data', (c) => { chunks += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(chunks); } catch { /* non-json */ }
          resolve({ status: res.statusCode, headers: res.headers, text: chunks, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('parseCategories skips display-only NBA stats like FGM/A', () => {
  const cats = yahoo.parseCategories({
    stat_categories: {
      stats: [
        { stat: { stat_id: 9004003, display_name: 'FGM/A', enabled: '1', is_only_display_stat: '1' } },
        { stat: { stat_id: 9007006, display_name: 'FTM/A', enabled: '1' } },
        { stat: { stat_id: 5, display_name: 'FG%', sort_order: '1', enabled: '1' } },
        { stat: { stat_id: 19, display_name: 'TO', sort_order: '0', enabled: '1' } },
      ],
    },
  });
  assert.deepEqual(cats.map((c) => c.name), ['FG%', 'TO']);
  assert.equal(cats[0].pct, true);
  assert.equal(cats[1].lower_better, true);
});

test('Yahoo client loads multiple leagues, detects owned teams across different names, and auto-refreshes expired token', async () => {
  const mockHttp = buildMockYahooHttp({ expireOnce: true });
  let tokens = { accessToken: 'access-tok-1', refreshToken: 'refresh-tok-1', expiresAt: Date.now() + 3600_000 };

  const client = yahoo.createYahooClient({
    clientId: 'cid',
    clientSecret: 'csec',
    redirectUri: 'http://localhost:3000/callback',
    http: mockHttp,
    getTokens: () => tokens,
    onTokensRefreshed: (next) => { tokens = next; },
  });

  const res = await client.fetchAll();
  assert.equal(mockHttp.getRefreshCount(), 1);
  assert.equal(tokens.accessToken, 'access-tok-2');
  assert.equal(res.activeSeason, '2026');
  assert.deepEqual(res.availableSeasons, ['2026', '2025']);
  assert.equal(res.leagues.length, 2);

  // League 1 (H2H categories): owned team detected via team_key & managers.is_current_login
  const h2h = res.leagues[0];
  assert.equal(h2h.name, 'NBAFBHKG');
  assert.deepEqual(h2h.categories.map((c) => c.name), ['FG%', 'PTS', 'REB', 'AST', 'TO']);
  assert.equal(h2h.teams.find((t) => t.mine).name, 'My Custom Name');

  // League 2 (Points): owned team detected even with completely different team name, FPTS calculated
  const pts = res.leagues[1];
  assert.equal(pts.points, true);
  assert.deepEqual(pts.categories.map((c) => c.name), ['FPTS']);
  assert.equal(pts.teams.find((t) => t.mine).name, 'Another Team Name');
  assert.ok(pts.teams[0].players[0].season.FPTS > 40);

  // Run analysis engine and verify recent z-scores don't explode when lastmonth returns totals
  const analysed = analysis.analyseAll(res.leagues, {});
  assert.equal(analysed.length, 2);
  const topPickup = analysed[0].waiver_top10[0];
  assert.ok(topPickup, 'Should recommend at least one free agent pickup');
  assert.ok(Math.abs(topPickup.score) < 25, `Pickup score should stay properly scaled, got ${topPickup.score}`);
  assert.ok(['A+', 'A', 'B+', 'B', 'C+', 'C', 'D'].includes(topPickup.grade));
});

test('RSS feed parser & buzz scorer handles RSS and Atom feeds', async () => {
  const rss = `<rss><channel><item><title>Reed Sheppard must-add pickup after breakout</title><link>https://example.com/1</link><pubDate>Thu, 17 Dec 2026 08:00:00 GMT</pubDate><description>Reed Sheppard starts tonight.</description></item></channel></rss>`;
  const items = await articles.parseFeed(rss, 'TestFeed', 1.2);
  assert.equal(items.length, 1);
  const buzz = articles.scoreBuzz(items, ['Reed Sheppard']);
  assert.equal(buzz['reed sheppard'].mentions, 1);
  assert.ok(buzz['reed sheppard'].score > 1.0);
});

test('Express OAuth flow -> live sync -> probe -> logout + static file security', async () => {
  const mockHttp = buildMockYahooHttp();
  const app = createApp({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    redirectUri: 'http://127.0.0.1/callback',
    http: mockHttp,
    skipArticles: true,
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    // 1. Security: backend source / .env must not be exposed
    const envRes = await request(server, 'GET', '/.env');
    assert.equal(envRes.status, 404);
    const srvRes = await request(server, 'GET', '/server.js');
    assert.equal(srvRes.status, 404);

    // 2. Start OAuth flow
    const authRes = await request(server, 'GET', '/auth/yahoo');
    assert.equal(authRes.status, 302);
    const location = new URL(authRes.headers.location);
    assert.equal(location.origin, 'https://api.login.yahoo.com');
    assert.equal(location.searchParams.get('client_id'), 'test-client-id');
    const state = location.searchParams.get('state');
    assert.ok(state);
    const cookie = (authRes.headers['set-cookie'] || [])[0].split(';')[0];

    // 3. Complete OAuth callback
    const cbRes = await request(server, 'GET', `/callback?code=valid-auth-code&state=${state}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.location, '/?auth=success');

    // 4. Status reports authenticated
    const statusRes = await request(server, 'GET', '/api/status', { headers: { Cookie: cookie } });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.authenticated, true);
    assert.equal(statusRes.json.configured, true);

    // 5. Sync live teams & analysis
    const syncRes = await request(server, 'POST', '/api/sync', { headers: { Cookie: cookie }, body: {} });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.source, 'yahoo');
    assert.equal(syncRes.json.demo, false);
    assert.equal(syncRes.json.leagues.length, 2);
    assert.equal(syncRes.json.leagues[0].name, 'NBAFBHKG');
    assert.equal(syncRes.json.leagues[0].teams.find((t) => t.mine).name, 'My Custom Name');

    // 6. Diagnostic probe works
    const probeRes = await request(server, 'GET', '/api/yahoo/probe', { headers: { Cookie: cookie } });
    assert.equal(probeRes.status, 200);
    assert.equal(probeRes.json.ok, true);
    assert.equal(probeRes.json.owned_team_keys.length, 2);

    // 7. Logout clears auth state
    const outRes = await request(server, 'POST', '/auth/logout', { headers: { Cookie: cookie } });
    assert.equal(outRes.status, 200);
    const postOutStatus = await request(server, 'GET', '/api/status', { headers: { Cookie: cookie } });
    assert.equal(postOutStatus.json.authenticated, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Express returns actionable 403 error message when Yahoo denies Fantasy Sports API permission', async () => {
  const mockHttp = buildMockYahooHttp({ failWith403: true });
  const app = createApp({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    redirectUri: 'http://127.0.0.1/callback',
    http: mockHttp,
    skipArticles: true,
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const authRes = await request(server, 'GET', '/auth/yahoo');
    const state = new URL(authRes.headers.location).searchParams.get('state');
    const cookie = (authRes.headers['set-cookie'] || [])[0].split(';')[0];
    await request(server, 'GET', `/callback?code=valid-auth-code&state=${state}`, { headers: { Cookie: cookie } });

    const syncRes = await request(server, 'POST', '/api/sync', { headers: { Cookie: cookie }, body: {} });
    assert.equal(syncRes.status, 403);
    assert.match(syncRes.json.error, /not authorized/i);
    assert.match(syncRes.json.hint, /Fantasy Sports: Read/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
