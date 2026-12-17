'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.dirname(__dirname);
const DATA_DIR = path.join(ROOT, 'data');
const IMPORT_DIR = path.join(DATA_DIR, 'import');

const MY_TEAM = process.env.MY_TEAM_NAME || 'shatin happy milan';

const CAT_ZH = {
  PTS: '得分',
  REB: '籃板',
  AST: '助攻',
  STL: '搶斷',
  BLK: '阻攻',
  '3PTM': '三分球',
  '3PM': '三分球',
  'FG%': '投籃命中率',
  'FT%': '罰球命中率',
  '3P%': '三分命中率',
  TO: '失誤',
  FPTS: '總得分',
  OREB: '進攻籃板',
  DREB: '防守籃板',
  FGM: '投籃命中',
  FTM: '罰球命中',
  'A/T': '助攻失誤比',
  DD: '雙雙',
  TD: '三雙',
};

function catLabel(c, lang) {
  return lang === 'zh' ? (CAT_ZH[c] || c) : c;
}

function catList(cats, lang) {
  const sep = lang === 'zh' ? '、' : ', ';
  return (cats || []).map((c) => catLabel(c, lang)).join(sep);
}

function norm(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-.'’]/g, (m) => (m === '-' ? ' ' : ''))
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function num(x, fallback = 0.0) {
  if (x === null || x === undefined || x === '' || x === '-') return fallback;
  const n = Number(x);
  return Number.isFinite(n) ? n : fallback;
}

function formatHkt(date = new Date()) {
  const hktMs = date.getTime() + 8 * 60 * 60 * 1000;
  const d = new Date(hktMs);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} HKT`;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

module.exports = {
  ROOT,
  DATA_DIR,
  IMPORT_DIR,
  MY_TEAM,
  CAT_ZH,
  catLabel,
  catList,
  norm,
  num,
  formatHkt,
  readJsonSafe,
};
