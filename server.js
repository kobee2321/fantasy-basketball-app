'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');
require('dotenv').config();

const { ROOT, DATA_DIR, formatHkt, readJsonSafe } = require('./lib/common');
const {
  YahooApiError,
  buildAuthUrl,
  exchangeCodeForTokens,
  createYahooClient,
} = require('./lib/yahoo');
const { analyseAll } = require('./lib/analysis');
const { fetchAndScoreBuzz } = require('./lib/articles');
const { parsePastedPlayers } = require('./lib/importer');

function getConfig(overrides = {}) {
  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3000),
    clientId: overrides.clientId ?? process.env.YAHOO_CLIENT_ID ?? '',
    clientSecret: overrides.clientSecret ?? process.env.YAHOO_CLIENT_SECRET ?? '',
    redirectUri: overrides.redirectUri ?? process.env.REDIRECT_URI ?? '',
    scope: overrides.scope ?? process.env.YAHOO_SCOPE ?? '',
    sessionSecret: overrides.sessionSecret ?? process.env.SESSION_SECRET ?? 'fantasy-hoops-hub-dev-secret',
    http: overrides.http,
    skipArticles: Boolean(overrides.skipArticles),
  };
}

function resolveRedirectUri(req, cfg) {
  if (cfg.redirectUri) return cfg.redirectUri;
  const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || req.protocol || 'http';
  return `${proto}://${req.get('host')}/callback`;
}

function createApp(overrides = {}) {
  const cfg = getConfig(overrides);
  const app = express();
  // In-memory per-session cache for analyzed payloads so session store stays lightweight
  const liveCache = new Map();

  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(
    session({
      secret: cfg.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production' && cfg.redirectUri.startsWith('https://'),
        maxAge: 7 * 24 * 60 * 60 * 1000,
      },
    })
  );

  const isConfigured = () => Boolean(cfg.clientId && cfg.clientSecret);

  const getCache = (req) => liveCache.get(req.sessionID) || {};
  const setCache = (req, patch) => {
    const prev = liveCache.get(req.sessionID) || {};
    liveCache.set(req.sessionID, { ...prev, ...patch });
  };

  function makeYahooClient(req) {
    return createYahooClient({
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUri: resolveRedirectUri(req, cfg),
      http: cfg.http,
      getTokens: () => req.session.yahooTokens || null,
      onTokensRefreshed: (nextTokens) => {
        req.session.yahooTokens = nextTokens;
      },
    });
  }

  async function runLiveSync(req, { season = null } = {}) {
    if (!req.session.yahooTokens?.accessToken) {
      throw new YahooApiError('Not signed in to Yahoo.', {
        status: 401,
        code: 'NOT_AUTHENTICATED',
        hint: 'Click "Sign in with Yahoo" to connect your account.',
      });
    }

    const client = makeYahooClient(req);
    const { leagues, activeSeason, availableSeasons, ownedTeamCount } = await client.fetchAll({ season });

    const playerNames = leagues.flatMap((lg) =>
      lg.teams.flatMap((t) => t.players.map((p) => p.name)).concat(lg.free_agents.map((p) => p.name))
    );

    let buzz = {};
    let feedErrors = [];
    let articlesPayload = readJsonSafe(path.join(DATA_DIR, 'articles.json'), null);

    if (!cfg.skipArticles) {
      try {
        const res = await fetchAndScoreBuzz(playerNames, { http: cfg.http });
        buzz = res.buzz;
        feedErrors = res.errors;
        articlesPayload = res.articlesPayload;
      } catch (err) {
        feedErrors = [`RSS: ${err.message}`];
      }
    }

    const analysedLeagues = analyseAll(leagues, buzz);
    const now = new Date();
    const payload = {
      generated: now.toISOString(),
      generated_hkt: formatHkt(now),
      source: 'yahoo',
      demo: false,
      season: activeSeason,
      available_seasons: availableSeasons,
      owned_team_count: ownedTeamCount,
      feed_errors: feedErrors,
      leagues: analysedLeagues,
    };

    setCache(req, {
      data: payload,
      articles: articlesPayload,
      activeSeason,
      availableSeasons,
      lastError: null,
    });

    return payload;
  }

  // ---------- Safe Static Frontend Files ----------
  app.get('/', (_req, res) => res.sendFile(path.join(ROOT, 'index.html')));
  app.get('/index.html', (_req, res) => res.sendFile(path.join(ROOT, 'index.html')));
  app.get('/app.js', (_req, res) => res.sendFile(path.join(ROOT, 'app.js')));
  app.get('/style.css', (_req, res) => res.sendFile(path.join(ROOT, 'style.css')));
  app.get('/data/latest.json', (_req, res) => res.sendFile(path.join(DATA_DIR, 'latest.json')));
  app.get('/data/articles.json', (_req, res) => res.sendFile(path.join(DATA_DIR, 'articles.json')));

  // ---------- OAuth 2.0 Routes ----------
  app.get('/auth/yahoo', (req, res) => {
    if (!isConfigured()) {
      const msg = encodeURIComponent(
        'Server is missing YAHOO_CLIENT_ID or YAHOO_CLIENT_SECRET in .env. See Setup & status.'
      );
      return res.redirect(`/?auth=error&msg=${msg}`);
    }
    const state = crypto.randomBytes(16).toString('hex');
    const redirectUri = resolveRedirectUri(req, cfg);
    req.session.oauthState = state;
    req.session.oauthRedirectUri = redirectUri;
    req.session.save(() => {
      const url = buildAuthUrl({
        clientId: cfg.clientId,
        redirectUri,
        state,
        scope: cfg.scope || undefined,
      });
      res.redirect(url);
    });
  });

  app.get('/callback', async (req, res) => {
    const { code, state, error, error_description: errorDesc } = req.query;
    if (error) {
      const msg = encodeURIComponent(`Yahoo declined authorization: ${error}${errorDesc ? ` — ${errorDesc}` : ''}`);
      return res.redirect(`/?auth=error&msg=${msg}`);
    }
    if (!code) {
      const msg = encodeURIComponent('Yahoo callback did not include an authorization code.');
      return res.redirect(`/?auth=error&msg=${msg}`);
    }
    if (req.session.oauthState && state && req.session.oauthState !== state) {
      const msg = encodeURIComponent('OAuth state mismatch. Please try signing in again.');
      return res.redirect(`/?auth=error&msg=${msg}`);
    }

    const redirectUri = req.session.oauthRedirectUri || resolveRedirectUri(req, cfg);
    try {
      const tokens = await exchangeCodeForTokens({
        clientId: cfg.clientId,
        clientSecret: cfg.clientSecret,
        redirectUri,
        code: String(code),
        http: cfg.http,
      });
      req.session.yahooTokens = tokens;
      delete req.session.oauthState;
      delete req.session.oauthRedirectUri;
      liveCache.delete(req.sessionID);

      req.session.save(() => {
        res.redirect('/?auth=success');
      });
    } catch (err) {
      const detail = err instanceof YahooApiError ? `${err.message}${err.hint ? ` (${err.hint})` : ''}` : err.message;
      res.redirect(`/?auth=error&msg=${encodeURIComponent(detail)}`);
    }
  });

  app.post('/auth/logout', (req, res) => {
    liveCache.delete(req.sessionID);
    delete req.session.yahooTokens;
    req.session.save(() => {
      res.json({ ok: true });
    });
  });

  // ---------- API Routes ----------
  app.get('/api/status', (req, res) => {
    const cache = getCache(req);
    const authenticated = Boolean(req.session.yahooTokens?.accessToken);
    res.json({
      mode: 'server',
      configured: isConfigured(),
      authenticated,
      hasLiveData: Boolean(cache.data),
      source: cache.data?.source || 'demo',
      lastSyncHkt: cache.data?.generated_hkt || null,
      activeSeason: cache.activeSeason || cache.data?.season || null,
      availableSeasons: cache.availableSeasons || cache.data?.available_seasons || [],
      lastError: cache.lastError || null,
      redirectUri: resolveRedirectUri(req, cfg),
    });
  });

  app.post('/api/sync', async (req, res) => {
    const season = req.body?.season || req.query?.season || null;
    try {
      const data = await runLiveSync(req, { season });
      res.json(data);
    } catch (err) {
      const status = err instanceof YahooApiError ? err.status : 500;
      const errObj = {
        status,
        code: err.code || 'SYNC_FAILED',
        error: err.message || 'Failed to sync Yahoo Fantasy data',
        detail: err.detail || '',
        hint: err.hint || '',
      };
      setCache(req, { lastError: errObj });
      res.status(status).json(errObj);
    }
  });

  app.get('/api/data', async (req, res) => {
    const authenticated = Boolean(req.session.yahooTokens?.accessToken);
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const season = req.query.season ? String(req.query.season) : null;
    const cache = getCache(req);

    if (authenticated) {
      const seasonChanged = season && cache.activeSeason && season !== cache.activeSeason;
      if (cache.data && !refresh && !seasonChanged) {
        return res.json(cache.data);
      }
      try {
        const data = await runLiveSync(req, { season });
        return res.json(data);
      } catch (err) {
        const status = err instanceof YahooApiError ? err.status : 500;
        const errObj = {
          status,
          code: err.code || 'SYNC_FAILED',
          error: err.message || 'Failed to load teams from Yahoo',
          detail: err.detail || '',
          hint: err.hint || '',
        };
        setCache(req, { lastError: errObj });
        return res.status(status).json(errObj);
      }
    }

    if (cache.data && cache.data.source === 'manual') {
      return res.json(cache.data);
    }

    const fallback = readJsonSafe(path.join(DATA_DIR, 'latest.json'), null);
    if (!fallback) {
      return res.status(404).json({ error: 'No data available. Sign in with Yahoo to load your leagues.' });
    }
    return res.json(fallback);
  });

  app.get('/api/articles', (req, res) => {
    const cache = getCache(req);
    if (cache.articles) return res.json(cache.articles);
    const fallback = readJsonSafe(path.join(DATA_DIR, 'articles.json'), null);
    if (!fallback) return res.json({ count: 0, errors: [], articles: [] });
    return res.json(fallback);
  });

  app.get('/api/yahoo/probe', async (req, res) => {
    if (!req.session.yahooTokens?.accessToken) {
      return res.status(401).json({
        ok: false,
        error: 'Not signed in to Yahoo.',
        hint: 'Click "Sign in with Yahoo" first, then run the diagnostic probe.',
      });
    }
    try {
      const client = makeYahooClient(req);
      const report = await client.probe();
      res.json(report);
    } catch (err) {
      const status = err instanceof YahooApiError ? err.status : 500;
      res.status(status).json({
        ok: false,
        status,
        code: err.code || 'PROBE_FAILED',
        error: err.message,
        detail: err.detail || '',
        hint: err.hint || '',
      });
    }
  });

  app.post('/api/parse-paste', (req, res) => {
    const { text, preset = '9cat', categories = null } = req.body || {};
    const result = parsePastedPlayers(text, { preset, categories });
    res.json(result);
  });

  app.post('/api/import', async (req, res) => {
    const leagues = Array.isArray(req.body) ? req.body : req.body?.leagues;
    if (!Array.isArray(leagues) || !leagues.length) {
      return res.status(400).json({ error: 'Provide a non-empty leagues JSON array.' });
    }
    try {
      const playerNames = leagues.flatMap((lg) =>
        (lg.teams || []).flatMap((t) => (t.players || []).map((p) => p.name)).concat((lg.free_agents || []).map((p) => p.name))
      );
      let buzz = {};
      let feedErrors = [];
      let articlesPayload = readJsonSafe(path.join(DATA_DIR, 'articles.json'), null);
      if (!cfg.skipArticles) {
        try {
          const r = await fetchAndScoreBuzz(playerNames, { http: cfg.http });
          buzz = r.buzz;
          feedErrors = r.errors;
          articlesPayload = r.articlesPayload;
        } catch (err) {
          feedErrors = [`RSS: ${err.message}`];
        }
      }
      const analysed = analyseAll(leagues, buzz);
      const now = new Date();
      const payload = {
        generated: now.toISOString(),
        generated_hkt: formatHkt(now),
        source: 'manual',
        demo: false,
        season: analysed[0]?.season || '',
        available_seasons: [],
        feed_errors: feedErrors,
        leagues: analysed,
      };
      setCache(req, { data: payload, articles: articlesPayload, lastError: null });
      res.json(payload);
    } catch (err) {
      res.status(400).json({ error: `Invalid league data: ${err.message}` });
    }
  });

  return app;
}

if (require.main === module) {
  const cfg = getConfig();
  const app = createApp();
  app.listen(cfg.port, () => {
    console.log(`Fantasy Hoops Hub running on http://localhost:${cfg.port}`);
    if (!cfg.clientId || !cfg.clientSecret) {
      console.warn('Warning: YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET not set in .env yet.');
    }
  });
}

module.exports = { createApp };
