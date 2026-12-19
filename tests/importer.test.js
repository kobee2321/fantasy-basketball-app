'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { parsePastedPlayers } = require('../lib/importer');
const { createApp } = require('../server');

test('parses Yahoo Fantasy Basketball tab-separated roster table with FGM/A and embedded Team - Pos', () => {
  const sample = `Pos\tPlayer\tGP*\tFGM/A*\tFG%\tFTM/A*\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
C\tNikola Jokic Den - C\t24\t11.2/19.3\t.580\t5.1/6.2\t.823\t1.9\t29.4\t12.6\t9.9\t1.5\t0.8\t3.2
PG\tJalen Brunson NYK - PG\t25\t9.1/18.7\t.487\t5.4/6.3\t.857\t2.6\t26.2\t3.3\t7.4\t0.9\t0.2\t2.4
PF\tChet Holmgren OKC - PF,C INJ\t12\t6.5/12.1\t.537\t3.1/3.8\t.816\t1.7\t17.8\t8.9\t2.1\t0.8\t2.6\t1.8`;

  const res = parsePastedPlayers(sample, { preset: '9cat' });
  assert.equal(res.players.length, 3);
  assert.equal(res.players[0].name, 'Nikola Jokic');
  assert.equal(res.players[0].team, 'DEN');
  assert.equal(res.players[0].pos, 'C');
  assert.equal(res.players[0].season['FG%'], 0.58);
  assert.equal(res.players[0].season.PTS, 29.4);
  assert.equal(res.players[0].season.TO, 3.2);
  assert.equal(res.players[2].status, 'INJ');
  assert.equal(res.players[2].pos, 'PF,C');
});

test('parses multi-line Yahoo Ctrl+A browser copy-paste with notes, opponents, and % Ros', () => {
  const sample = `
Pos  Players  % Ros  FGM/A*  FG%  FTM/A*  FT%  3PTM  PTS  REB  AST  STL  BLK  TO
PG
Shai Gilgeous-Alexander
OKC - PG
No new player Notes
@LAL 7:30 pm
100% 10.8/20.2 53.5% 8.1/9.1 89.0% 2.1 31.8 5.6 6.4 2.0 1.0 2.3
SF
Franz Wagner
ORL - SF,PF
New Player Note
GTD
98% 8.4/17.5 .480 4.5/5.2 .865 1.8 23.1 5.8 5.2 1.4 0.5 2.1
`;
  const res = parsePastedPlayers(sample, { preset: '9cat' });
  assert.equal(res.format, 'yahoo-paste');
  assert.equal(res.players.length, 2);
  assert.equal(res.players[0].name, 'Shai Gilgeous-Alexander');
  assert.equal(res.players[0].team, 'OKC');
  assert.equal(res.players[0].season['FG%'], 0.535);
  assert.equal(res.players[0].season['FT%'], 0.89);
  assert.equal(res.players[0].season.PTS, 31.8);
  assert.equal(res.players[1].name, 'Franz Wagner');
  assert.equal(res.players[1].status, 'GTD');
  assert.equal(res.players[1].season.AST, 5.2);
});

test('parses Yahoo copy-paste with spaced multi-positions (SF, PF) and inline Player Note text', () => {
  const sample = `Pos\tPlayer\tFG%\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
SF\tLeBron James LAL - SF, PF No new player Notes\t.512\t.765\t2.2\t24.5\t7.8\t8.9\t0.9\t0.6\t3.5
SG\tAustin Reaves LAL • PG, SG Player Note\t.465\t.850\t2.4\t18.2\t4.4\t5.6\t1.1\t0.3\t2.1`;
  const res = parsePastedPlayers(sample, { preset: '9cat' });
  assert.equal(res.players.length, 2);
  assert.equal(res.players[0].name, 'LeBron James');
  assert.equal(res.players[0].pos, 'SF,PF');
  assert.equal(res.players[0].team, 'LAL');
  assert.equal(res.players[1].name, 'Austin Reaves');
  assert.equal(res.players[1].pos, 'PG,SG');
});

test('handles full-page Ctrl+A Yahoo paste with 80+ header/nav lines before the roster table', () => {
  const navNoise = Array.from({ length: 85 }, (_, i) => `Yahoo Sports Nav Item ${i + 1}`).join('\n');
  const sample = `${navNoise}
Pos\tPlayers\tAction\tOpp\tPre-Season\tCurrent\t% Ros\tMPG\tFGM/A*\tFG%\tFTM/A*\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
PG
No new player Notes
Shai Gilgeous-Alexander OKC - PG
@LAL 7:30 pm
\t-\t1\t1\t100%\t34.2\t10.8/20.2\t.535\t8.1/9.1\t.890\t2.1\t31.8\t5.6\t6.4\t2.0\t1.0\t2.3
C
Player Note
Anthony Davis INJ LAL - PF, C
vs BOS 8:00 pm
\t-\t6\t4\t99%\t35.1\t9.5/17.1\t.556\t6.2/7.8\t.795\t0.7\t25.9\t12.3\t3.5\t1.3\t2.2\t2.1
Starting Lineup Totals\t\t\t\t\t\t\t\t\t.545\t\t.842\t2.8\t57.7\t17.9\t9.9\t3.3\t3.2\t4.4`;

  const res = parsePastedPlayers(sample, { preset: '9cat' });
  assert.equal(res.players.length, 2);
  assert.equal(res.players[0].name, 'Shai Gilgeous-Alexander');
  assert.equal(res.players[0].season.PTS, 31.8);
  assert.equal(res.players[0].season.TO, 2.3);
  assert.equal(res.players[1].name, 'Anthony Davis');
  assert.equal(res.players[1].status, 'INJ');
  assert.equal(res.players[1].pos, 'PF,C');
  assert.equal(res.players[1].season.BLK, 2.2);
});

test('returns clear guidance when user pastes a Yahoo URL or Today-view all-dash stats', () => {
  const urlRes = parsePastedPlayers('https://basketball.fantasysports.yahoo.com/nba/35406/12/', { preset: '9cat' });
  assert.equal(urlRes.format, 'url');
  assert.equal(urlRes.players.length, 0);
  assert.match(urlRes.warnings[0], /Season \(Avg\)/i);

  const dashRes = parsePastedPlayers(`Pos\tPlayers\tFG%\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
PG
Tyrese Haliburton IND - PG, SG
-\t-\t-\t-\t-\t-\t-\t-\t-`, { preset: '9cat' });
  assert.equal(dashRes.format, 'yahoo-names-only');
  assert.equal(dashRes.players.length, 1);
  assert.equal(dashRes.players[0].name, 'Tyrese Haliburton');
  assert.match(dashRes.warnings[0], /Season \(Avg\)/i);
});

test('parses Traditional Chinese Yahoo Fantasy headers', () => {
  const zh = `位置\t球員\t投籃命中率\t罰球命中率\t三分球\t得分\t籃板\t助攻\t抄截\t阻攻\t失誤
C\tNikola Jokic DEN - C\t.580\t.820\t1.9\t29.4\t12.6\t9.9\t1.5\t0.8\t3.2`;
  const res = parsePastedPlayers(zh, { preset: '9cat' });
  assert.equal(res.players.length, 1);
  assert.equal(res.players[0].season.PTS, 29.4);
  assert.equal(res.players[0].season.STL, 1.5);
});

test('parses standard CSV for both 9-cat and Points leagues', () => {
  const csv9 = `Player,Pos,Team,FG%,FT%,3PM,PTS,REB,AST,STL,BLK,TO
"Stephen Curry",PG,GSW,46.5%,92.3%,4.5,24.8,4.9,6.2,1.1,0.4,2.8`;
  const r9 = parsePastedPlayers(csv9, { preset: '9cat' });
  assert.equal(r9.players.length, 1);
  assert.equal(r9.players[0].season['FG%'], 0.465);
  assert.equal(r9.players[0].season['3PTM'], 4.5);

  const csvPts = `Player,Pos,Team,Fan Pts
Victor Wembanyama,C,SAS,58.4`;
  const rPts = parsePastedPlayers(csvPts, { preset: 'points' });
  assert.equal(rPts.players.length, 1);
  assert.equal(rPts.players[0].season.FPTS, 58.4);
});

test('POST /api/parse-paste and POST /api/import analyze pasted leagues end-to-end', async () => {
  const app = createApp({ skipArticles: true });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const postJson = (reqPath, body, cookie = '') =>
    new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          path: reqPath,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            ...(cookie ? { Cookie: cookie } : {}),
          },
        },
        (res) => {
          let buf = '';
          res.on('data', (c) => { buf += c; });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, json: JSON.parse(buf) }));
        }
      );
      req.on('error', reject);
      req.write(payload);
      req.end();
    });

  try {
    const p1 = await postJson('/api/parse-paste', {
      preset: '9cat',
      text: `Player\tFG%\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
Nikola Jokic Den - C\t.580\t.820\t1.9\t29.4\t12.6\t9.9\t1.5\t0.8\t3.2
Jalen Brunson NYK - PG\t.487\t.857\t2.6\t26.2\t3.3\t7.4\t0.9\t0.2\t2.4`,
    });
    assert.equal(p1.status, 200);
    assert.equal(p1.json.players.length, 2);

    const imp = await postJson('/api/import', [
      {
        league_key: 'custom.l.1',
        name: 'My Real League',
        season: '2026',
        points: false,
        categories: p1.json.categories,
        teams: [
          { key: 'custom.l.1.t.1', name: 'shatin happy milan', mine: true, players: p1.json.players },
          {
            key: 'custom.l.1.t.2',
            name: 'Rival Squad',
            mine: false,
            players: [
              {
                id: 'r1', name: 'Anthony Davis', pos: 'PF,C', team: 'LAL', status: '',
                season: { 'FG%': 0.55, 'FT%': 0.80, '3PTM': 0.7, PTS: 26.0, REB: 12.1, AST: 3.4, STL: 1.3, BLK: 2.3, TO: 2.1 },
                recent: { 'FG%': 0.55, 'FT%': 0.80, '3PTM': 0.7, PTS: 26.0, REB: 12.1, AST: 3.4, STL: 1.3, BLK: 2.3, TO: 2.1 },
              },
            ],
          },
        ],
        free_agents: [
          {
            id: 'fa1', name: 'Tari Eason', pos: 'SF,PF', team: 'HOU', status: '',
            season: { 'FG%': 0.50, 'FT%': 0.78, '3PTM': 1.2, PTS: 13.0, REB: 7.0, AST: 1.6, STL: 1.9, BLK: 1.1, TO: 1.2 },
            recent: { 'FG%': 0.50, 'FT%': 0.78, '3PTM': 1.2, PTS: 13.0, REB: 7.0, AST: 1.6, STL: 1.9, BLK: 1.1, TO: 1.2 },
          },
        ],
      },
    ]);
    assert.equal(imp.status, 200);
    assert.equal(imp.json.source, 'manual');
    assert.equal(imp.json.demo, false);
    assert.equal(imp.json.leagues[0].name, 'My Real League');
    assert.equal(imp.json.leagues[0].waiver_top10[0].name, 'Tari Eason');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
