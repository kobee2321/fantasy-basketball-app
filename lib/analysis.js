'use strict';

const { catLabel, catList, norm } = require('./common');

const CORE = 10; // top healthy players counted toward a team's weekly projection
const BIGS = ['C', 'PF'];

function mean(vals) {
  if (!vals.length) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function pstdev(vals) {
  if (vals.length <= 1) return 1;
  const m = mean(vals);
  const v = vals.reduce((acc, x) => acc + (x - m) ** 2, 0) / vals.length;
  return Math.sqrt(v) || 1;
}

// Abramowitz & Stegun approximation for erf(x), accurate to 1.5e-7
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax);
  return sign * y;
}

function phi(z) {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

function hasAnyStats(obj) {
  return obj && Object.values(obj).some((v) => Number(v) !== 0);
}

function zStats(pool, cats, key = 'season') {
  const out = {};
  for (const c of cats) {
    const vals = pool
      .filter((p) => hasAnyStats(p[key]))
      .map((p) => Number(p[key]?.[c.name] ?? 0));
    out[c.name] = [mean(vals), pstdev(vals)];
  }
  return out;
}

function zOf(p, c, zs, key = 'season') {
  const [m, s] = zs[c.name] || [0, 1];
  const v = Number(p?.[key]?.[c.name] ?? 0);
  const z = (v - m) / (s || 1);
  return c.lower_better ? -z : z;
}

function playerValue(p, cats, zs, key = 'season') {
  return cats.reduce((acc, c) => acc + zOf(p, c, zs, key), 0);
}

function isActive(p) {
  return !['INJ', 'O', 'NA'].includes(p.status) && hasAnyStats(p.season);
}

function gradeFromValue(v, nCats = 9) {
  // Normalize z-sum across category count so 9-cat and 1-cat points leagues share intuitive grades
  const scale = Math.max(1, Math.sqrt(Math.max(1, nCats)) / 3);
  const s = v / scale;
  if (s >= 6.5) return 'A+';
  if (s >= 4.0) return 'A';
  if (s >= 2.0) return 'B+';
  if (s >= 0.3) return 'B';
  if (s >= -1.2) return 'C+';
  if (s >= -3.0) return 'C';
  return 'D';
}

function teamTotals(players, cats) {
  const core = players
    .filter((p) => isActive(p))
    .sort((a, b) => b._v - a._v)
    .slice(0, CORE);

  const tot = {};
  for (const c of cats) {
    const vals = core.map((p) => Number(p.season?.[c.name] ?? 0));
    if (!vals.length) {
      tot[c.name] = 0;
    } else {
      tot[c.name] = c.pct ? mean(vals) : vals.reduce((a, b) => a + b, 0);
    }
  }
  return tot;
}

function teamScores(totalsByTeam, cats) {
  const keys = Object.keys(totalsByTeam);
  const scores = {};
  for (const k of keys) scores[k] = {};
  for (const c of cats) {
    const vals = keys.map((k) => totalsByTeam[k][c.name]);
    const m = mean(vals);
    const s = pstdev(vals);
    for (const k of keys) {
      const z = (totalsByTeam[k][c.name] - m) / s;
      scores[k][c.name] = c.lower_better ? -z : z;
    }
  }
  return scores;
}

function fmt(v, c) {
  return c.pct ? Number(v).toFixed(3) : Number(v).toFixed(1);
}

function round(v, digits = 2) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function faPicks(team, poolFa, cats, zsSeason, zsRecent, tz, n, buzz) {
  const w = {};
  for (const c of cats) {
    const zt = tz[c.name] ?? 0;
    w[c.name] = Math.max(0.4, 1.0 + 0.6 * Math.max(0, -zt) - 0.3 * Math.max(0, zt - 1.0));
  }

  const rosterSorted = [...team.players].sort((a, b) => a._v - b._v);
  const droppable = rosterSorted.filter((p) => !['INJ', 'O', 'NA'].includes(p.status));
  const cands = [];

  for (const p of poolFa) {
    if (!hasAnyStats(p.season) && !hasAnyStats(p.recent)) continue;
    if (['INJ', 'O', 'NA'].includes(p.status)) continue;

    const parts = {};
    for (const c of cats) {
      const zsS = zOf(p, c, zsSeason, 'season');
      const zsR = hasAnyStats(p.recent) ? zOf(p, c, zsRecent, 'recent') : zsS;
      parts[c.name] = (0.4 * zsS + 0.6 * zsR) * w[c.name];
    }
    const base = Object.values(parts).reduce((a, b) => a + b, 0);
    const b = buzz?.[norm(p.name)] || {};
    const bscore = Math.min(3.0, b.score || 0);
    cands.push({ score: base + 0.9 * bscore, p, parts, b, bscore });
  }

  cands.sort((a, b) => b.score - a.score);
  return cands.slice(0, n).map(({ score, p, parts, b, bscore }) => {
    const top = Object.keys(parts).sort((a, b2) => parts[b2] - parts[a]).slice(0, 2);
    const weakTop = top.filter((k) => (tz[k] ?? 0) < 0.3);
    const help = weakTop.length ? weakTop : top;
    const drop = droppable[0] || null;

    const previewCats = cats.slice(0, 4);
    const recEn = previewCats
      .map((c) => `${catLabel(c.name, 'en')} ${fmt(p.recent?.[c.name] ?? 0, c)}`)
      .join(', ');
    const recZh = previewCats
      .map((c) => `${catLabel(c.name, 'zh')} ${fmt(p.recent?.[c.name] ?? 0, c)}`)
      .join('，');

    let en = `Helps ${catList(help, 'en')}. Recent: ${recEn}.`;
    let zh = `補強${catList(help, 'zh')}。近期：${recZh}。`;
    if (b.mentions) {
      const positive = (b.pos || 0) > (b.neg || 0);
      en += ` Mentioned in ${b.mentions} expert article(s) in the last 3 days${positive ? ' (positive buzz).' : '.'}`;
      zh += ` 近3日有${b.mentions}篇專家文章提及${positive ? '（正面）。' : '。'}`;
    }

    const recentOut = {};
    const seasonOut = {};
    for (const c of cats) {
      recentOut[c.name] = p.recent?.[c.name] ?? 0;
      seasonOut[c.name] = p.season?.[c.name] ?? 0;
    }

    return {
      name: p.name,
      pos: p.pos,
      nba: p.team,
      status: p.status || '',
      score: round(score, 2),
      grade: gradeFromValue(score, cats.length),
      buzz: round(bscore, 2),
      help,
      recent: recentOut,
      season: seasonOut,
      drop: drop ? drop.name : null,
      links: (b.links || []).slice(0, 2),
      reason: { en, zh },
    };
  });
}

function swapTotal(team, give, get, cats) {
  const nextPlayers = team.players.filter((p) => p.id !== give.id).concat(get);
  return teamTotals(nextPlayers, cats);
}

function catDelta(oldTot, newTot, totalsAll, c) {
  const vals = Object.values(totalsAll).map((t) => t[c.name]);
  const m = mean(vals);
  const s = pstdev(vals);
  const sign = c.lower_better ? -1 : 1;
  const zo = (sign * (oldTot[c.name] - m)) / s;
  const zn = (sign * (newTot[c.name] - m)) / s;
  return phi(zn) - phi(zo);
}

function totalDelta(oldTot, newTot, totalsAll, cats) {
  return cats.reduce((acc, c) => acc + catDelta(oldTot, newTot, totalsAll, c), 0);
}

function tradeIdeas(team, others, cats, totalsAll, n = 3) {
  const baseMe = totalsAll[team.key];
  const mine = [...team.players].sort((a, b) => b._v - a._v);
  const myPool = mine.slice(2, 9).filter((p) => isActive(p));
  const ideas = [];

  for (const o of others) {
    const their = [...o.players].sort((a, b) => b._v - a._v);
    const theirPool = their.slice(0, 8).filter((p) => isActive(p));
    let best = null;

    for (const a of myPool) {
      for (const b of theirPool) {
        if (b._v < a._v - 1.5 || b._v > a._v + 3.5) continue;
        const newMe = swapTotal(team, a, b, cats);
        const newOt = swapTotal(o, b, a, cats);
        const dMe = totalDelta(baseMe, newMe, totalsAll, cats);
        const dOt = totalDelta(totalsAll[o.key], newOt, totalsAll, cats);
        if (dMe <= 0.08 || dOt < -0.04) continue;
        const s = dMe + 0.5 * Math.min(dOt, 0.5);
        if (!best || s > best.s) {
          best = { s, a, b, dMe, dOt, newMe, newOt };
        }
      }
    }

    if (best) {
      const { s, a, b, dMe, dOt, newMe, newOt } = best;
      const gn = [...cats]
        .sort((c1, c2) => catDelta(baseMe, newMe, totalsAll, c2) - catDelta(baseMe, newMe, totalsAll, c1))
        .slice(0, 2)
        .filter((c) => catDelta(baseMe, newMe, totalsAll, c) > 0.01)
        .map((c) => c.name);
      const ls = [...cats]
        .sort((c1, c2) => catDelta(baseMe, newMe, totalsAll, c1) - catDelta(baseMe, newMe, totalsAll, c2))
        .slice(0, 1)
        .filter((c) => catDelta(baseMe, newMe, totalsAll, c) < -0.03)
        .map((c) => c.name);
      const theirGain = [...cats]
        .sort((c1, c2) => catDelta(totalsAll[o.key], newOt, totalsAll, c2) - catDelta(totalsAll[o.key], newOt, totalsAll, c1))
        .slice(0, 2)
        .filter((c) => catDelta(totalsAll[o.key], newOt, totalsAll, c) > 0.01)
        .map((c) => c.name);

      const en =
        `Ask ${o.name} for ${b.name} in exchange for ${a.name}. You gain ${catList(gn, 'en') || 'depth'}` +
        `${ls.length ? ` and give up a little ${catList(ls, 'en')}` : ''}. ` +
        `They receive ${catList(theirGain, 'en') || 'roster balance'}, keeping the deal roughly balanced.`;
      const zh =
        `向「${o.name}」索取 ${b.name}，用 ${a.name} 交換。你增加${catList(gn, 'zh') || '陣容深度'}` +
        `${ls.length ? `，略減${catList(ls, 'zh')}` : ''}。` +
        `對方獲得${catList(theirGain, 'zh') || '陣容平衡'}，交易大致平衡。`;

      ideas.push({
        partner: o.name,
        partner_key: o.key,
        give: a.name,
        get: b.name,
        give_pos: a.pos,
        get_pos: b.pos,
        my_gain: round(dMe, 2),
        their_gain: round(dOt, 2),
        gain_cats: gn,
        loss_cats: ls,
        reason: { en, zh },
        score: round(s, 2),
      });
    }
  }

  ideas.sort((a, b) => b.score - a.score);
  return ideas.slice(0, n);
}

function narrative(team, rank, n, sc, catRank, cats) {
  const order = [...cats].sort((a, b) => (sc[b.name] ?? 0) - (sc[a.name] ?? 0));
  const strong = order.slice(0, 3).filter((c) => (sc[c.name] ?? 0) > 0).map((c) => c.name);
  const weak = [...order].reverse().slice(0, 3).filter((c) => (sc[c.name] ?? 0) < 0).map((c) => c.name);

  const bigs = team.players.filter(
    (p) => isActive(p) && BIGS.some((b) => String(p.pos || '').split(',').includes(b))
  ).length;
  const inj = team.players.filter((p) => ['INJ', 'O'].includes(p.status)).map((p) => p.name);

  const advEn = [];
  const advZh = [];
  const disEn = [];
  const disZh = [];

  for (const c of strong) {
    advEn.push(`${catLabel(c, 'en')}: projected #${catRank[c]} of ${n} teams`);
    advZh.push(`${catLabel(c, 'zh')}：預測全聯盟第${catRank[c]}（共${n}隊）`);
  }
  for (const c of weak) {
    disEn.push(`${catLabel(c, 'en')}: only #${catRank[c]} of ${n} teams`);
    disZh.push(`${catLabel(c, 'zh')}：僅全聯盟第${catRank[c]}（共${n}隊）`);
  }
  if (bigs <= 3 && cats.length) {
    disEn.push(`Thin at centre/power forward (${bigs} healthy bigs)`);
    disZh.push(`中鋒／大前鋒人手單薄（健康內線僅${bigs}人）`);
  } else if (bigs >= 7) {
    advEn.push(`Deep frontcourt (${bigs} bigs) – a good source of trade chips`);
    advZh.push(`內線深度充足（${bigs}名內線），可作交易籌碼`);
  }
  if (inj.length) {
    disEn.push(`Injured / out: ${inj.slice(0, 4).join(', ')}`);
    disZh.push(`傷缺球員：${inj.slice(0, 4).join('、')}`);
  }

  const summaryEn = `Projected #${rank} of ${n}. Strong in ${catList(strong, 'en') || 'no category'}; weak in ${catList(weak, 'en') || 'no category'}.`;
  const summaryZh = `預測排名第${rank}（共${n}隊）。強項：${catList(strong, 'zh') || '無'}；弱項：${catList(weak, 'zh') || '無'}。`;

  return {
    strong,
    weak,
    summary: { en: summaryEn, zh: summaryZh },
    advantages: { en: advEn, zh: advZh },
    disadvantages: { en: disEn, zh: disZh },
  };
}

function analyseLeague(lg, buzz = {}) {
  const cats = lg.categories || [];
  const teams = (lg.teams || []).map((t) => ({
    ...t,
    players: (t.players || []).map((p) => ({ ...p })),
  }));
  const fa = (lg.free_agents || []).map((p) => ({ ...p }));

  const everyone = teams.flatMap((t) => t.players).concat(fa);
  const zsSeason = zStats(everyone, cats, 'season');
  const zsRecent = zStats(everyone, cats, 'recent');

  for (const p of everyone) {
    p._v = playerValue(p, cats, zsSeason, 'season');
  }

  const totals = {};
  for (const t of teams) {
    totals[t.key] = teamTotals(t.players, cats);
  }
  const scores = teamScores(totals, cats);
  const overall = {};
  for (const t of teams) {
    overall[t.key] = Object.values(scores[t.key] || {}).reduce((a, b) => a + b, 0);
  }

  const order = [...teams].sort((a, b) => overall[b.key] - overall[a.key]);
  const rankOf = {};
  order.forEach((t, i) => {
    rankOf[t.key] = i + 1;
  });

  const n = teams.length;
  const catRank = {};
  for (const c of cats) {
    catRank[c.name] = {};
    const srt = [...teams].sort((a, b) => (scores[b.key][c.name] ?? 0) - (scores[a.key][c.name] ?? 0));
    srt.forEach((t, i) => {
      catRank[c.name][t.key] = i + 1;
    });
  }

  const outTeams = [];
  let mine = null;

  for (const t of order) {
    const k = t.key;
    const others = teams.filter((o) => o.key !== k);
    const tz = scores[k] || {};
    const teamCatRank = {};
    const teamTotalsRounded = {};
    const teamCatZ = {};

    for (const c of cats) {
      teamCatRank[c.name] = catRank[c.name][k];
      teamTotalsRounded[c.name] = round(totals[k][c.name] ?? 0, 3);
      teamCatZ[c.name] = round(tz[c.name] ?? 0, 2);
    }

    const nar = narrative(t, rankOf[k], n, tz, teamCatRank, cats);
    const picks = faPicks(t, fa, cats, zsSeason, zsRecent, tz, t.mine ? 10 : 3, buzz);
    const trades = tradeIdeas(t, others, cats, totals, t.mine ? 5 : 2);
    const roster = [...t.players]
      .sort((a, b) => b._v - a._v)
      .map((p) => ({
        name: p.name,
        pos: p.pos,
        nba: p.team,
        status: p.status || '',
        injury: p.injury || '',
        value: round(p._v, 2),
        grade: gradeFromValue(p._v, cats.length),
        season: p.season || {},
        recent: p.recent || {},
      }));

    const entry = {
      key: k,
      name: t.name,
      mine: Boolean(t.mine),
      yahoo_rank: t.rank ?? null,
      record: t.record || '',
      proj_rank: rankOf[k],
      score: round(overall[k], 2),
      totals: teamTotalsRounded,
      cat_rank: teamCatRank,
      cat_z: teamCatZ,
      analysis: nar,
      pickups: picks,
      trades,
      roster,
    };
    outTeams.push(entry);
    if (entry.mine) mine = entry;
  }

  return {
    key: lg.league_key,
    name: lg.name,
    season: String(lg.season || ''),
    scoring_type: lg.scoring_type || (lg.points ? 'headpoint' : 'head'),
    categories: cats.map((c) => c.name),
    teams: outTeams,
    n_teams: n,
    mine: mine ? mine.key : null,
    waiver_top10: mine ? mine.pickups : (outTeams[0]?.pickups || []),
    my_trades: mine ? mine.trades : (outTeams[0]?.trades || []),
  };
}

function analyseAll(leagues, buzz = {}) {
  return (leagues || []).map((lg) => analyseLeague(lg, buzz));
}

module.exports = {
  zStats,
  playerValue,
  gradeFromValue,
  teamTotals,
  faPicks,
  tradeIdeas,
  analyseLeague,
  analyseAll,
};
