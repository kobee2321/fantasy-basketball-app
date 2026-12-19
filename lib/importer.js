'use strict';

const { num } = require('./common');

const NBA_TEAMS = new Set([
  'ATL', 'BOS', 'BKN', 'BRK', 'CHA', 'CHO', 'CHI', 'CLE', 'DAL', 'DEN', 'DET',
  'GSW', 'GS', 'HOU', 'IND', 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN',
  'NOP', 'NO', 'NYK', 'NY', 'OKC', 'ORL', 'PHI', 'PHX', 'PHO', 'POR',
  'SAC', 'SAS', 'SA', 'TOR', 'UTA', 'UTH', 'WAS', 'WSH',
]);

const ROSTER_SLOTS = new Set(['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'UTIL', 'BN', 'IL', 'IL+', 'IR', 'IR+']);
const INJURY_STATUSES = new Set(['INJ', 'O', 'OUT', 'GTD', 'DTD', 'IL', 'IL+', 'NA', 'SUSP', 'Q']);

const DEFAULT_9CAT = [
  { id: '5', name: 'FG%', lower_better: false, pct: true },
  { id: '8', name: 'FT%', lower_better: false, pct: true },
  { id: '10', name: '3PTM', lower_better: false, pct: false },
  { id: '12', name: 'PTS', lower_better: false, pct: false },
  { id: '15', name: 'REB', lower_better: false, pct: false },
  { id: '16', name: 'AST', lower_better: false, pct: false },
  { id: '17', name: 'STL', lower_better: false, pct: false },
  { id: '18', name: 'BLK', lower_better: false, pct: false },
  { id: '19', name: 'TO', lower_better: true, pct: false },
];

const DEFAULT_8CAT = DEFAULT_9CAT.filter((c) => c.name !== 'TO');

const DEFAULT_POINTS = [
  { id: 'fpts', name: 'FPTS', lower_better: false, pct: false },
];

const STAT_ALIASES = {
  'fg%': 'FG%',
  'fgpct': 'FG%',
  'fg pct': 'FG%',
  '投籃命中率': 'FG%',
  'ft%': 'FT%',
  'ftpct': 'FT%',
  'ft pct': 'FT%',
  '罰球命中率': 'FT%',
  '3p%': '3P%',
  '3pt%': '3P%',
  '三分命中率': '3P%',
  '3ptm': '3PTM',
  '3pm': '3PTM',
  '3pt': '3PTM',
  '3s': '3PTM',
  'tpm': '3PTM',
  '三分球': '3PTM',
  '三分命中': '3PTM',
  'pts': 'PTS',
  'points': 'PTS',
  '得分': 'PTS',
  'reb': 'REB',
  'trb': 'REB',
  'rebounds': 'REB',
  '籃板': 'REB',
  'ast': 'AST',
  'assists': 'AST',
  '助攻': 'AST',
  'stl': 'STL',
  'steals': 'STL',
  '抄截': 'STL',
  '搶斷': 'STL',
  'blk': 'BLK',
  'blocks': 'BLK',
  '阻攻': 'BLK',
  '火鍋': 'BLK',
  'to': 'TO',
  'tov': 'TO',
  'turnovers': 'TO',
  '失誤': 'TO',
  'oreb': 'OREB',
  'dreb': 'DREB',
  'fgm': 'FGM',
  'ftm': 'FTM',
  'a/t': 'A/T',
  'ast/to': 'A/T',
  'dd': 'DD',
  'td': 'TD',
  'fpts': 'FPTS',
  'fan pts': 'FPTS',
  'fantasy points': 'FPTS',
  'fp': 'FPTS',
  '總得分': 'FPTS',
};

const SKIP_HEADERS = new Set([
  'gp', 'g', 'mpg', 'min', 'mins', 'minutes',
  '% ros', '%ros', '% owned', '%owned', '% start', '%start', 'ros', 'own', 'owned',
  'pre-season', 'preseason', 'current', 'rank', 'rk', 'o-rank', 'orank', 'proj', 'avg',
  'opp', 'opponent', 'action', 'actions', 'add/drop', 'pos', 'position', '位置',
  'positions', 'elig', 'team', 'nba', 'pro team', 'status', 'player', 'players', 'name', 'offense', '球員',
  'fgm/a', 'fgm/fga', 'ftm/a', 'ftm/fta', '3pm/a', '3ptm/a', 'fga', 'fta',
]);

const STAT_AREA_START_HEADERS = new Set([
  'gp', 'mpg', 'min', '% ros', '%ros', '% owned', '% start', 'pre-season', 'current',
  'o-rank', 'rank', 'proj', 'fgm/a', 'fgm/fga', 'ftm/a', 'ftm/fta',
]);

function normalizeHeader(raw) {
  return String(raw || '')
    .trim()
    .replace(/\*+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parsePctValue(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '-' || s === '--') return 0;
  if (s.includes('/')) {
    const [m, a] = s.split('/').map((x) => num(x, 0));
    return a > 0 ? Math.round((m / a) * 1000) / 1000 : 0;
  }
  const hasPercentSign = s.endsWith('%');
  const v = num(s.replace('%', ''), 0);
  if (hasPercentSign || v > 1.05) {
    return Math.round((v / 100) * 1000) / 1000;
  }
  return Math.round(v * 1000) / 1000;
}

function splitCsvLine(line, delimiter) {
  if (delimiter === '\t') return line.split('\t').map((s) => s.trim());
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function stripYahooNotes(text) {
  return String(text || '')
    .replace(/\s*(?:No new player Notes?|New Player Note|Player Note|Video Forecast|暫無新球員動態|球員動態)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYahooTeamPos(text) {
  const cleaned = stripYahooNotes(text);
  // Matches patterns like "Nikola Jokic Den - C", "OKC - PG, SG", "Anthony Davis INJ LAL - PF, C", "LAL - SF, PF INJ"
  const m = cleaned.match(
    /^(.*?)\s*\b([A-Za-z]{2,3})\s*[-–—•·]\s*([A-Z]{1,2}(?:\s*,\s*[A-Z]{1,2})*)(?:\s+(INJ|OUT|O|GTD|DTD|IL\+?|NA|SUSP|Q))?\s*$/i
  );
  if (!m) return null;
  const teamUpper = m[2].toUpperCase();
  if (!NBA_TEAMS.has(teamUpper)) return null;

  let namePart = m[1].trim();
  let status = m[4] ? m[4].toUpperCase() : '';
  // Check if injury badge appeared right after the player name (before NBA team), e.g. "Anthony Davis INJ LAL - PF,C"
  const leadStatus = namePart.match(/^(.*?)\s+(INJ|OUT|O|GTD|DTD|IL\+?|NA|SUSP|Q)$/i);
  if (leadStatus) {
    namePart = leadStatus[1].trim();
    if (!status) status = leadStatus[2].toUpperCase();
  }

  return {
    namePart,
    team: teamUpper,
    pos: m[3].toUpperCase().replace(/\s*,\s*/g, ','),
    status,
  };
}

function isStatToken(tok) {
  const s = String(tok || '').trim();
  if (!s) return false;
  if (s === '-' || s === '--') return true;
  if (/^\d+(?:\.\d+)?\/\d+(?:\.\d+)?$/.test(s)) return true; // e.g. 9.2/16.5
  if (/^-?(?:\d+\.?\d*|\.\d+)%?$/.test(s)) return true; // e.g. .580, 28.5, 58.0%
  return false;
}

function detectHeaderColumns(lines) {
  // Scan the entire pasted text (Yahoo full-page Ctrl+A copies often have 60-200 nav lines before the table)
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const parts = line.includes('\t')
      ? line.split('\t').map((s) => s.trim()).filter(Boolean)
      : line.includes(',')
        ? splitCsvLine(line, ',').filter(Boolean)
        : line.trim().split(/\s+/);

    if (parts.length > 40) continue;

    let statHits = 0;
    const cols = [];
    for (const p of parts) {
      const h = normalizeHeader(p);
      if (STAT_ALIASES[h]) {
        statHits += 1;
        cols.push({ kind: 'stat', key: STAT_ALIASES[h], raw: h });
      } else if (h === 'fgm/a' || h === 'fgm/fga') {
        cols.push({ kind: 'ratio', key: 'FG%', raw: h });
      } else if (h === 'ftm/a' || h === 'ftm/fta') {
        cols.push({ kind: 'ratio', key: 'FT%', raw: h });
      } else if (h === 'player' || h === 'players' || h === 'name' || h === 'offense' || h === '球員') {
        cols.push({ kind: 'name', raw: h });
      } else if (h === 'pos' || h === 'position' || h === 'positions' || h === 'elig' || h === '位置') {
        cols.push({ kind: 'pos', raw: h });
      } else if (h === 'team' || h === 'nba' || h === 'pro team') {
        cols.push({ kind: 'team', raw: h });
      } else if (h === 'status' || h === 'inj' || h === 'injury') {
        cols.push({ kind: 'status', raw: h });
      } else if (SKIP_HEADERS.has(h) || h.includes('%')) {
        cols.push({ kind: 'skip', raw: h });
      } else {
        cols.push({ kind: 'other', raw: h });
      }
    }
    if (statHits >= 3 || (statHits >= 1 && cols.some((c) => c.key === 'FPTS'))) {
      return { headerIdx: idx, cols, delimiter: line.includes('\t') ? '\t' : line.includes(',') ? ',' : 'ws' };
    }
  }
  return null;
}

function parseTabular(lines, headerInfo, catNames) {
  const { headerIdx, cols, delimiter } = headerInfo;
  const nameCol = cols.findIndex((c) => c.kind === 'name');
  const posCol = cols.findIndex((c) => c.kind === 'pos');
  const teamCol = cols.findIndex((c) => c.kind === 'team');
  const statusCol = cols.findIndex((c) => c.kind === 'status');
  const statCols = cols.map((c, i) => ({ ...c, idx: i })).filter((c) => c.kind === 'stat' || c.kind === 'ratio');

  if (nameCol === -1) return null;
  const players = [];

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const cells = delimiter === 'ws' ? line.split(/\s+/) : splitCsvLine(line, delimiter);
    if (cells.length < Math.max(nameCol + 1, 3)) continue;

    let rawName = cells[nameCol] || '';
    let team = teamCol >= 0 ? (cells[teamCol] || '') : '';
    let pos = posCol >= 0 ? (cells[posCol] || '') : '';
    let status = statusCol >= 0 ? (cells[statusCol] || '') : '';

    // Handle Yahoo combined name cell like "Nikola Jokic Den - C"
    const embedded = extractYahooTeamPos(rawName);
    if (embedded && embedded.namePart) {
      rawName = embedded.namePart;
      if (!team) team = embedded.team;
      if (embedded.pos) pos = embedded.pos;
      if (!status && embedded.status) status = embedded.status;
    }

    const name = stripYahooNotes(rawName);
    if (!name || name.length < 3 || isStatToken(name)) continue;

    const season = {};
    let populated = 0;
    for (const sc of statCols) {
      const cell = cells[sc.idx];
      if (cell === undefined) continue;
      if (sc.kind === 'ratio') {
        if (season[sc.key] === undefined && cell.includes('/')) {
          season[sc.key] = parsePctValue(cell);
          populated += 1;
        }
      } else {
        const val = sc.key.endsWith('%') ? parsePctValue(cell) : num(cell, 0);
        season[sc.key] = val;
        if (val !== 0) populated += 1;
      }
    }

    if (populated === 0) continue;
    const filtered = {};
    for (const c of catNames) {
      filtered[c] = season[c] ?? 0;
    }

    players.push({
      id: `imp.${players.length + 1}.${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
      name,
      pos: pos.toUpperCase(),
      team: team.toUpperCase(),
      status: status.toUpperCase(),
      injury: '',
      season: filtered,
      recent: { ...filtered },
    });
  }

  return players.length ? players : null;
}

function mapTokensToStats(tokens, statHeaderCols, catNames) {
  const season = {};
  const clean = tokens.filter((t) => isStatToken(t));
  if (!clean.length) return { stats: null, hasNonZero: false };

  if (statHeaderCols && statHeaderCols.length) {
    // Align from the right (Yahoo stat columns are always the rightmost columns of each row)
    const n = statHeaderCols.length;
    const slice = clean.length >= n ? clean.slice(clean.length - n) : clean;
    const offset = n - slice.length;
    for (let i = 0; i < slice.length; i += 1) {
      const col = statHeaderCols[i + offset];
      if (!col) continue;
      if (col.kind === 'ratio') {
        if (season[col.key] === undefined && slice[i].includes('/')) {
          season[col.key] = parsePctValue(slice[i]);
        }
      } else if (col.kind === 'stat') {
        season[col.key] = col.key.endsWith('%') ? parsePctValue(slice[i]) : num(slice[i], 0);
      }
    }
  } else {
    // Fallback without headers: strip leading ownership % (e.g. "99%") and ratio columns (e.g. "8.5/16.2")
    const ratios = clean.filter((t) => t.includes('/'));
    const plain = clean.filter((t) => !t.includes('/') && !/^\d{1,3}%$/.test(t));
    const expected = catNames.length;
    const slice = plain.length >= expected ? plain.slice(plain.length - expected) : plain;
    for (let i = 0; i < Math.min(slice.length, expected); i += 1) {
      const c = catNames[i];
      season[c] = c.endsWith('%') ? parsePctValue(slice[i]) : num(slice[i], 0);
    }
    if (!season['FG%'] && ratios[0]) season['FG%'] = parsePctValue(ratios[0]);
    if (!season['FT%'] && ratios[1]) season['FT%'] = parsePctValue(ratios[1]);
  }

  const out = {};
  let hasNonZero = false;
  for (const c of catNames) {
    out[c] = season[c] ?? 0;
    if (out[c] !== 0) hasNonZero = true;
  }
  return { stats: out, hasNonZero };
}

function isNoiseLine(line) {
  const l = line.trim();
  if (!l) return true;
  if (ROSTER_SLOTS.has(l.toUpperCase())) return true;
  if (/^(player note|no new player notes?|new player note|video forecast|add player|drop player|trade|empty|暫無新球員動態|球員動態)$/i.test(l)) return true;
  if (/^(@|vs\.?\s)[A-Z]{2,3}\b/i.test(l)) return true;
  if (/^(final|mon|tue|wed|thu|fri|sat|sun)\b/i.test(l) && /\d/.test(l)) return true;
  if (/^\d{1,2}:\d{2}\s*(am|pm)/i.test(l)) return true;
  return false;
}

function parseYahooMultiline(lines, headerInfo, catNames) {
  let statHeaderCols = null;
  if (headerInfo) {
    const firstStatIdx = headerInfo.cols.findIndex(
      (c) => c.kind === 'stat' || c.kind === 'ratio' || STAT_AREA_START_HEADERS.has(c.raw)
    );
    if (firstStatIdx >= 0) {
      statHeaderCols = headerInfo.cols.slice(firstStatIdx);
    }
  }

  const playersWithStats = [];
  const allDetectedPlayers = [];
  let current = null;
  let lastCandidateName = '';
  let lastCandidateStatus = '';

  const flush = () => {
    if (!current) return;
    const { stats, hasNonZero } = mapTokensToStats(current.tokens, statHeaderCols, catNames);
    const zeroStats = Object.fromEntries(catNames.map((c) => [c, 0]));
    const entry = {
      id: `imp.${allDetectedPlayers.length + 1}.${current.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
      name: current.name,
      pos: current.pos,
      team: current.team,
      status: current.status,
      injury: '',
      season: hasNonZero ? stats : zeroStats,
      recent: hasNonZero ? { ...stats } : { ...zeroStats },
    };
    allDetectedPlayers.push(entry);
    if (hasNonZero) playersWithStats.push(entry);
    current = null;
  };

  const startIdx = headerInfo ? headerInfo.headerIdx + 1 : 0;
  for (let i = startIdx; i < lines.length; i += 1) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    // Stop if Yahoo totals row or page footer starts after roster players
    if (/^(starting lineup totals|totals|bench totals)\b/i.test(rawLine) && (allDetectedPlayers.length >= 1 || current)) {
      break;
    }
    if (/^(copyright|yahoo sports|privacy|terms)\b/i.test(rawLine) && allDetectedPlayers.length >= 3) {
      break;
    }

    const tabParts = rawLine.split('\t').map((s) => s.trim()).filter(Boolean);

    let matchedPlayer = null;
    let trailingTokens = [];
    for (let k = 0; k < Math.min(tabParts.length, 4); k += 1) {
      const m = extractYahooTeamPos(tabParts[k]);
      if (m) {
        matchedPlayer = m;
        if (!matchedPlayer.namePart && k > 0 && !ROSTER_SLOTS.has(tabParts[k - 1].toUpperCase())) {
          matchedPlayer.namePart = stripYahooNotes(tabParts[k - 1]);
        }
        trailingTokens = tabParts.slice(k + 1).flatMap((p) => p.split(/\s+/));
        break;
      }
    }

    if (matchedPlayer) {
      flush();
      const name = (matchedPlayer.namePart || lastCandidateName || '').trim();
      if (name && name.length >= 3) {
        current = {
          name,
          team: matchedPlayer.team,
          pos: matchedPlayer.pos,
          status: matchedPlayer.status || lastCandidateStatus,
          tokens: [],
        };
        for (const tok of trailingTokens) {
          if (INJURY_STATUSES.has(tok.toUpperCase()) && !current.status) {
            current.status = tok.toUpperCase();
          } else if (isStatToken(tok)) {
            current.tokens.push(tok);
          }
        }
      }
      lastCandidateName = '';
      lastCandidateStatus = '';
      continue;
    }

    if (isNoiseLine(rawLine)) continue;

    if (INJURY_STATUSES.has(rawLine.toUpperCase())) {
      if (current && !current.status && current.tokens.length === 0) {
        current.status = rawLine.toUpperCase();
      } else if (lastCandidateName && !lastCandidateStatus) {
        lastCandidateStatus = rawLine.toUpperCase();
      }
      continue;
    }

    const words = rawLine.split(/\s+/);
    const statCount = words.filter(isStatToken).length;

    if (current && statCount > 0 && statCount >= words.length * 0.6) {
      // If a single line already holds a complete Yahoo stat row (>= 5 stat tokens), prefer it cleanly
      if (statCount >= 5 && current.tokens.length > 0 && current.tokens.length < 4) {
        current.tokens = [];
      }
      for (const w of words) {
        if (isStatToken(w)) current.tokens.push(w);
      }
      continue;
    }

    // Looks like a standalone player name (e.g. "Nikola Jokic", "Shai Gilgeous-Alexander") before "OKC - PG" on next line
    const cleanedCandidate = stripYahooNotes(rawLine);
    if (/^[A-Za-zÀ-ÿ'’.-]+(?:\s+[A-Za-zÀ-ÿ'’.-]+){1,3}$/.test(cleanedCandidate) && statCount === 0) {
      lastCandidateName = cleanedCandidate;
      lastCandidateStatus = '';
    }
  }

  flush();
  return { playersWithStats, allDetectedPlayers };
}

function getCategoriesForPreset(preset = '9cat', customCategories = null) {
  if (Array.isArray(customCategories) && customCategories.length) {
    return customCategories.map((c, idx) =>
      typeof c === 'string'
        ? { id: String(idx), name: c, lower_better: c === 'TO', pct: c.endsWith('%') }
        : c
    );
  }
  if (preset === '8cat') return DEFAULT_8CAT.map((c) => ({ ...c }));
  if (preset === 'points') return DEFAULT_POINTS.map((c) => ({ ...c }));
  return DEFAULT_9CAT.map((c) => ({ ...c }));
}

function parsePastedPlayers(rawText, { preset = '9cat', categories = null } = {}) {
  const cats = getCategoriesForPreset(preset, categories);
  const catNames = cats.map((c) => c.name);
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return { players: [], categories: cats, format: 'empty', warnings: ['Paste player rows or upload a CSV/TSV first.'] };
  }

  // Helpful error if user pasted a Yahoo URL instead of the copied page text
  if (/^https?:\/\/\S+$/i.test(text)) {
    return {
      players: [],
      categories: cats,
      format: 'url',
      warnings: [
        'You pasted a Yahoo URL — because private Yahoo leagues require your browser login, open that URL in Yahoo, switch Stats to "Season (Avg)", press Ctrl+A then Ctrl+C to copy the page, and paste the copied text here.',
      ],
    };
  }

  const lines = text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  const headerInfo = detectHeaderColumns(lines);
  const warnings = [];

  if (headerInfo && headerInfo.delimiter !== 'ws') {
    const tabular = parseTabular(lines, headerInfo, catNames);
    if (tabular && tabular.length) {
      return { players: tabular, categories: cats, format: 'tabular', warnings };
    }
  }

  const { playersWithStats, allDetectedPlayers } = parseYahooMultiline(lines, headerInfo, catNames);
  if (playersWithStats.length) {
    return { players: playersWithStats, categories: cats, format: 'yahoo-paste', warnings };
  }

  if (allDetectedPlayers.length) {
    warnings.push(
      `Detected ${allDetectedPlayers.length} player(s) on your roster, but all stats were "-" or 0 (you likely copied the default "Today's Games" view). On Yahoo, switch the Stats dropdown to "Season (Avg)" and copy again so we get per-game averages!`
    );
    return { players: allDetectedPlayers, categories: cats, format: 'yahoo-names-only', warnings };
  }

  warnings.push(
    'Could not detect players with stats. On Yahoo Fantasy, switch the view to Stats → Season (Avg), press Ctrl+A then Ctrl+C (or highlight the table with headers), and paste here.'
  );
  return { players: [], categories: cats, format: 'unrecognized', warnings };
}

module.exports = {
  DEFAULT_9CAT,
  DEFAULT_8CAT,
  DEFAULT_POINTS,
  getCategoriesForPreset,
  parsePastedPlayers,
  parsePctValue,
  extractYahooTeamPos,
};
