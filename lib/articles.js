'use strict';

const axios = require('axios');
const xml2js = require('xml2js');
const { norm } = require('./common');

const DEFAULT_FEEDS = [
  { name: 'RotoWire', url: 'https://www.rotowire.com/rss/news.php?sport=NBA', weight: 1.3 },
  { name: 'Yahoo Sports', url: 'https://sports.yahoo.com/nba/rss.xml', weight: 1.2 },
  { name: 'ESPN', url: 'https://www.espn.com/espn/rss/nba/news', weight: 1.0 },
  { name: 'CBS Sports', url: 'https://www.cbssports.com/rss/headlines/nba/', weight: 1.0 },
  { name: 'NBA.com', url: 'https://www.nba.com/rss/nba_rss.xml', weight: 0.8 },
];

const POS_WORDS = [
  'waiver', 'pick up', 'pickup', 'add ', 'stash', 'breakout', 'starting', 'starter',
  'expanded role', 'more minutes', 'surge', 'career-high', 'career high', 'triple-double',
  'returns', 'back in', 'extension', 'sleeper', 'hot', 'trending up', 'must-add', 'streaming',
];

const NEG_WORDS = [
  'out for', 'ruled out', 'sidelined', 'injury', 'injured', 'surgery', 'benched',
  'suspended', 'minutes restriction', 'doubtful', 'drop', 'trending down', 'fall', 'miss',
];

const WINDOW_DAYS = 3;

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDate(s) {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function textOf(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'object') {
    if (typeof node._ === 'string') return node._;
    if (node.$ && typeof node.$.href === 'string') return node.$.href;
  }
  return '';
}

async function parseFeed(xmlText, source, weight = 1.0) {
  const parser = new xml2js.Parser({ explicitArray: true, ignoreAttrs: false });
  const parsed = await parser.parseStringPromise(xmlText);
  const out = [];

  // RSS 2.0
  const rssItems = parsed?.rss?.channel?.[0]?.item || [];
  for (const it of rssItems) {
    out.push({
      source,
      weight,
      title: stripHtml(textOf(it.title?.[0])),
      link: textOf(it.link?.[0]).trim(),
      date: parseDate(textOf(it.pubDate?.[0]) || textOf(it.date?.[0])),
      text: stripHtml(textOf(it.description?.[0]) || textOf(it['content:encoded']?.[0])),
    });
  }

  // Atom
  const atomEntries = parsed?.feed?.entry || [];
  for (const it of atomEntries) {
    const linkNode = it.link?.[0];
    const link = (linkNode && linkNode.$ && linkNode.$.href) || textOf(linkNode);
    out.push({
      source,
      weight,
      title: stripHtml(textOf(it.title?.[0])),
      link: String(link || '').trim(),
      date: parseDate(textOf(it.updated?.[0]) || textOf(it.published?.[0])),
      text: stripHtml(textOf(it.summary?.[0]) || textOf(it.content?.[0])),
    });
  }

  return out;
}

async function fetchArticles(feeds = DEFAULT_FEEDS, { now = new Date(), http = axios, timeoutMs = 6000 } = {}) {
  const cutoff = now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const items = [];
  const errors = [];

  await Promise.all(
    feeds.map(async (f) => {
      try {
        const res = await http.get(f.url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (fantasy-basketball-app)' },
          timeout: timeoutMs,
          responseType: 'text',
        });
        const parsed = await parseFeed(res.data, f.name, f.weight ?? 1.0);
        for (const it of parsed) {
          if (!it.date || it.date.getTime() >= cutoff) {
            items.push(it);
          }
        }
      } catch (err) {
        errors.push(`${f.name}: ${err.message}`);
      }
    })
  );

  return { items, errors };
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scoreBuzz(items, playerNames) {
  const buzz = {};
  const patterns = new Map();
  for (const rawName of playerNames || []) {
    const nm = norm(rawName);
    if (nm.length > 5 && !patterns.has(nm)) {
      patterns.set(nm, new RegExp(`\\b${escapeRegex(nm)}\\b`));
    }
  }

  for (const it of items || []) {
    const text = norm(`${it.title} . ${it.text}`);
    const low = `${it.title} ${it.text}`.toLowerCase();
    const pos = POS_WORDS.reduce((acc, w) => acc + (low.includes(w) ? 1 : 0), 0);
    const neg = NEG_WORDS.reduce((acc, w) => acc + (low.includes(w) ? 1 : 0), 0);

    for (const [nm, pat] of patterns.entries()) {
      if (pat.test(text)) {
        if (!buzz[nm]) {
          buzz[nm] = { score: 0, mentions: 0, pos: 0, neg: 0, links: [] };
        }
        const b = buzz[nm];
        b.mentions += 1;
        b.pos += pos;
        b.neg += neg;
        b.score += (it.weight ?? 1.0) * (0.6 + 0.5 * pos - 0.4 * neg);
        if (it.link && b.links.length < 3) {
          b.links.push({ title: it.title.slice(0, 120), url: it.link, source: it.source });
        }
      }
    }
  }

  for (const b of Object.values(buzz)) {
    b.score = Math.max(0, Math.round(b.score * 100) / 100);
  }
  return buzz;
}

async function fetchAndScoreBuzz(playerNames, opts = {}) {
  const { items, errors } = await fetchArticles(DEFAULT_FEEDS, opts);
  const buzz = scoreBuzz(items, playerNames);
  const brief = items
    .map((i) => ({
      source: i.source,
      title: i.title,
      link: i.link,
      date: i.date ? i.date.toISOString() : null,
    }))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 40);

  return {
    buzz,
    errors,
    articlesPayload: {
      generated: new Date().toISOString(),
      window_days: WINDOW_DAYS,
      count: items.length,
      errors,
      articles: brief,
    },
  };
}

module.exports = {
  DEFAULT_FEEDS,
  parseFeed,
  fetchArticles,
  scoreBuzz,
  fetchAndScoreBuzz,
};
