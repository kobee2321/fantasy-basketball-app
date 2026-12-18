"use strict";
/* Fantasy Hoops Hub – interactive front-end.
   Supports live Yahoo OAuth2 sync (via server.js), interactive Yahoo page copy-paste / CSV import,
   and static fallback to data/latest.json. */
const UI = {
  title: { en: "Fantasy Hoops Hub", zh: "籃球夢幻中心" },
  rank: { en: "Team ranking", zh: "球隊排名" },
  team: { en: "Team analysis", zh: "球隊分析" },
  trades: { en: "My trades", zh: "交易建議" },
  waiver: { en: "Waiver top 10", zh: "撿人 Top 10" },
  import: { en: "Import Yahoo", zh: "匯入球隊" },
  articles: { en: "Articles", zh: "專家文章" },
  setup: { en: "Setup & status", zh: "設定與狀態" },
};
const CAT_ZH = {
  PTS: "得分", REB: "籃板", AST: "助攻", STL: "搶斷", BLK: "阻攻",
  "3PTM": "三分球", "3PM": "三分球", "FG%": "投籃命中率", "FT%": "罰球命中率",
  "3P%": "三分命中率", TO: "失誤", FPTS: "總得分", OREB: "進攻籃板",
  DREB: "防守籃板", FGM: "投籃命中", FTM: "罰球命中", "A/T": "助攻失誤比",
  DD: "雙雙", TD: "三雙",
};
const PRESET_CATS = {
  "9cat": [
    { id: "5", name: "FG%", lower_better: false, pct: true },
    { id: "8", name: "FT%", lower_better: false, pct: true },
    { id: "10", name: "3PTM", lower_better: false, pct: false },
    { id: "12", name: "PTS", lower_better: false, pct: false },
    { id: "15", name: "REB", lower_better: false, pct: false },
    { id: "16", name: "AST", lower_better: false, pct: false },
    { id: "17", name: "STL", lower_better: false, pct: false },
    { id: "18", name: "BLK", lower_better: false, pct: false },
    { id: "19", name: "TO", lower_better: true, pct: false },
  ],
  "8cat": [
    { id: "5", name: "FG%", lower_better: false, pct: true },
    { id: "8", name: "FT%", lower_better: false, pct: true },
    { id: "10", name: "3PTM", lower_better: false, pct: false },
    { id: "12", name: "PTS", lower_better: false, pct: false },
    { id: "15", name: "REB", lower_better: false, pct: false },
    { id: "16", name: "AST", lower_better: false, pct: false },
    { id: "17", name: "STL", lower_better: false, pct: false },
    { id: "18", name: "BLK", lower_better: false, pct: false },
  ],
  points: [{ id: "fpts", name: "FPTS", lower_better: false, pct: false }],
};
const SAMPLE_YAHOO_PASTE = `Pos\tPlayer\tGP*\tFGM/A*\tFG%\tFTM/A*\tFT%\t3PTM\tPTS\tREB\tAST\tSTL\tBLK\tTO
C\tNikola Jokic Den - C\t24\t11.2/19.3\t.580\t5.1/6.2\t.823\t1.9\t29.4\t12.6\t9.9\t1.5\t0.8\t3.2
PG\tJalen Brunson NYK - PG\t25\t9.1/18.7\t.487\t5.4/6.3\t.857\t2.6\t26.2\t3.3\t7.4\t0.9\t0.2\t2.4
SG\tDerrick White Bos - PG,SG\t24\t5.8/12.5\t.464\t2.4/2.7\t.889\t3.1\t17.1\t4.5\t4.9\t1.1\t1.2\t1.5
SF\tMikal Bridges NYK - SG,SF\t25\t7.2/15.1\t.477\t2.0/2.4\t.833\t2.4\t18.8\t4.1\t3.6\t1.1\t0.5\t1.6
PF\tJaren Jackson Jr. Mem - PF,C\t22\t8.1/16.2\t.500\t4.2/5.3\t.792\t1.8\t22.2\t6.1\t2.0\t1.3\t1.9\t2.1`;

const WORKSPACE_KEY = "fhh_import_v1";
const TABS = ["rank", "team", "trades", "waiver", "import", "articles", "setup"];
const S = {
  data: null,
  articles: null,
  status: null,
  serverMode: false,
  syncing: false,
  error: null,
  notice: null,
  probeResult: null,
  probing: false,
  li: 0,
  tab: "rank",
  lang: "en",
  team: null,
  ws: null,
  wsLeagueIdx: 0,
  wsTarget: "t:0", // "t:<idx>" or "fa"
  pasteText: "",
  preview: null,
  parsing: false,
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };
const T = o => S.lang === "both" ? `${esc(o.en)}<span class="zh blk">${esc(o.zh)}</span>` : esc(o[S.lang]);
const I = o => S.lang === "both" ? `${esc(o.en)}<span class="zh il">${esc(o.zh)}</span>` : esc(o[S.lang]);
const L = (en, zh) => I({ en, zh });
const cat = c => S.lang === "zh" ? (CAT_ZH[c] || c) : S.lang === "both" ? (CAT_ZH[c] ? `${c} ${CAT_ZH[c]}` : c) : c;
const fmt = (v, c) => c.endsWith("%") ? Number(v).toFixed(3).replace(/^0/, "") : Number(v).toFixed(1);
const lg = () => S.data?.leagues?.[S.li] || S.data?.leagues?.[0] || null;
const me = l => l.teams.find(t => t.mine) || l.teams[0];

function defaultWorkspace() {
  return {
    leagues: [
      {
        league_key: "custom.l.1",
        name: "My Yahoo League 1",
        season: "2026",
        preset: "9cat",
        points: false,
        categories: PRESET_CATS["9cat"].map(c => ({ ...c })),
        teams: [
          { key: "custom.l.1.t.1", name: "shatin happy milan", mine: true, rank: 1, record: "", players: [] },
          { key: "custom.l.1.t.2", name: "Opponent Team 2", mine: false, rank: 2, record: "", players: [] },
        ],
        free_agents: [],
      },
    ],
  };
}

function loadWorkspace() {
  try {
    const raw = store.get(WORKSPACE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.leagues) && parsed.leagues.length) return parsed;
    }
  } catch { /* ignore */ }
  return defaultWorkspace();
}

function saveWorkspace() {
  store.set(WORKSPACE_KEY, JSON.stringify(S.ws));
}

function workspaceHasPlayers(ws) {
  return (ws?.leagues || []).some(
    l => (l.teams || []).some(t => (t.players || []).length > 0) || (l.free_agents || []).length > 0
  );
}

function gradeFor(val, existing) {
  if (existing) return existing;
  if (val >= 6.5) return "A+";
  if (val >= 4.0) return "A";
  if (val >= 2.0) return "B+";
  if (val >= 0.3) return "B";
  if (val >= -1.2) return "C+";
  if (val >= -3.0) return "C";
  return "D";
}

function gradeBadge(grade) {
  const cls = grade.startsWith("A") ? "top" : grade.startsWith("B") ? "mid" : "low";
  return `<span class="grade ${cls}">${esc(grade)}</span>`;
}

function syncLeagueControls() {
  const sel = document.getElementById("league");
  const leagues = S.data?.leagues || [];
  if (S.li >= leagues.length) S.li = 0;
  sel.innerHTML = leagues.map((l, i) => {
    const myTeam = l.teams.find(t => t.mine);
    const suffix = myTeam ? ` · ${myTeam.name}` : "";
    return `<option value="${i}" ${i === S.li ? "selected" : ""}>${esc(l.name + suffix)}</option>`;
  }).join("");
  sel.hidden = !leagues.length;
  sel.onchange = () => { S.li = +sel.value; S.team = null; render(); };

  const seasonSel = document.getElementById("season");
  const seasons = S.data?.available_seasons || S.status?.availableSeasons || [];
  const active = S.data?.season || S.status?.activeSeason || "";
  if (S.serverMode && S.status?.authenticated && seasons.length > 1) {
    seasonSel.hidden = false;
    seasonSel.innerHTML = seasons.map(y => `<option value="${esc(y)}" ${String(y) === String(active) ? "selected" : ""}>${esc(y)} NBA</option>`).join("");
    seasonSel.onchange = () => syncLive(seasonSel.value);
  } else {
    seasonSel.hidden = true;
  }
}

async function fetchStatus() {
  try {
    const r = await fetch("/api/status", { credentials: "same-origin" });
    if (!r.ok) return null;
    const j = await r.json();
    if (j && j.mode === "server") {
      S.serverMode = true;
      S.status = j;
      return j;
    }
  } catch { /* static hosting */ }
  S.serverMode = false;
  S.status = null;
  return null;
}

async function fetchArticles() {
  const url = S.serverMode ? "/api/articles" : ("data/articles.json?" + Date.now());
  try {
    const r = await fetch(url, { credentials: "same-origin" });
    if (r.ok) S.articles = await r.json();
  } catch { /* ignore */ }
}

async function fetchFallbackStaticData() {
  try {
    const r = await fetch("data/latest.json?" + Date.now());
    if (r.ok) S.data = await r.json();
  } catch { /* ignore */ }
}

async function syncLive(season = null) {
  if (!S.serverMode) return;
  S.syncing = true;
  S.error = null;
  S.notice = null;
  render();

  try {
    const r = await fetch("/api/sync", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(season ? { season } : {}),
    });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) {
      S.error = {
        status: r.status,
        error: j.error || `Sync failed (HTTP ${r.status})`,
        detail: j.detail || "",
        hint: j.hint || "",
      };
      if (!S.data) await fetchFallbackStaticData();
    } else {
      S.data = j;
      S.li = 0;
      S.team = null;
      S.notice = L(
        `Loaded ${j.leagues.length} Yahoo league(s) for the ${j.season} season.`,
        `已成功載入 ${j.season} 球季共 ${j.leagues.length} 個 Yahoo 聯盟。`
      );
      await fetchArticles();
    }
  } catch (err) {
    S.error = { error: err.message || "Network error while syncing Yahoo leagues." };
    if (!S.data) await fetchFallbackStaticData();
  } finally {
    S.syncing = false;
    await fetchStatus();
    syncLeagueControls();
    render();
  }
}

async function signOut() {
  try {
    await fetch("/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch { /* ignore */ }
  S.error = null;
  S.notice = null;
  S.probeResult = null;
  await fetchStatus();
  await fetchFallbackStaticData();
  await fetchArticles();
  S.li = 0;
  S.team = null;
  syncLeagueControls();
  render();
}

async function runProbe() {
  if (!S.serverMode) return;
  S.probing = true;
  S.probeResult = null;
  render();
  try {
    const r = await fetch("/api/yahoo/probe", { credentials: "same-origin" });
    S.probeResult = await r.json();
  } catch (err) {
    S.probeResult = { ok: false, error: err.message };
  } finally {
    S.probing = false;
    render();
  }
}

async function analyzeLeaguesPayload(leagues, { silent = false, switchTab = true } = {}) {
  const validLeagues = (leagues || []).filter(
    l => (l.teams || []).some(t => (t.players || []).length > 0)
  );
  if (!validLeagues.length) {
    if (!silent) {
      S.error = { error: L("Add players to at least one team before running analysis.", "請先在至少一支球隊匯入球員再進行分析。") };
      render();
    }
    return false;
  }

  // Ensure each league sent for analysis only includes teams with players
  const cleaned = validLeagues.map(l => {
    const nonEmptyTeams = (l.teams || []).filter(t => (t.players || []).length > 0);
    if (!nonEmptyTeams.some(t => t.mine) && nonEmptyTeams[0]) nonEmptyTeams[0].mine = true;
    return {
      league_key: l.league_key,
      name: l.name,
      season: l.season || "2026",
      points: l.preset === "points" || Boolean(l.points),
      categories: l.categories || PRESET_CATS[l.preset || "9cat"],
      teams: nonEmptyTeams,
      free_agents: l.free_agents || [],
    };
  });

  if (!silent) {
    S.syncing = true;
    S.error = null;
    render();
  }
  try {
    const r = await fetch("/api/import", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cleaned),
    });
    const j = await r.json();
    if (!r.ok) {
      if (!silent) S.error = { error: j.error || "Import analysis failed" };
      return false;
    }
    S.data = j;
    S.li = 0;
    S.team = null;
    if (!silent) {
      S.notice = L(
        `Analyzed ${j.leagues.length} imported Yahoo league(s) successfully!`,
        `已成功分析 ${j.leagues.length} 個匯入的 Yahoo 聯盟！`
      );
      if (switchTab) {
        S.tab = "rank";
        location.hash = "rank";
      }
    }
    await fetchArticles();
    return true;
  } catch (err) {
    if (!silent) S.error = { error: err.message };
    return false;
  } finally {
    S.syncing = false;
    await fetchStatus();
    syncLeagueControls();
    render();
  }
}

async function submitManualImport(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    S.error = { error: `Invalid JSON: ${err.message}` };
    render();
    return;
  }
  const leagues = Array.isArray(parsed) ? parsed : parsed?.leagues;
  if (!Array.isArray(leagues) || !leagues.length) {
    S.error = { error: "JSON must be a non-empty array of leagues." };
    render();
    return;
  }
  S.ws = { leagues };
  S.wsLeagueIdx = 0;
  S.wsTarget = "t:0";
  saveWorkspace();
  await analyzeLeaguesPayload(leagues);
}

async function parseCurrentPaste() {
  const box = document.getElementById("wsPaste");
  if (box) S.pasteText = box.value;
  const curLeague = S.ws.leagues[S.wsLeagueIdx];
  if (!S.pasteText.trim()) {
    S.preview = { players: [], warnings: ["Paste your Yahoo roster or Free Agents table above first."] };
    render();
    return;
  }
  if (!S.serverMode) {
    S.preview = {
      players: [],
      warnings: ["Static GitHub Pages cannot run the parser backend. Please open your live app at https://fantasy-hoops-hub.cloud.run/#import instead."],
    };
    render();
    return;
  }
  S.parsing = true;
  render();
  try {
    const r = await fetch("/api/parse-paste", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: S.pasteText,
        preset: curLeague.preset || "9cat",
        categories: curLeague.categories,
      }),
    });
    if (!r.ok) throw new Error(`Parser error (HTTP ${r.status})`);
    S.preview = await r.json();
  } catch (err) {
    S.preview = { players: [], warnings: [err.message] };
  } finally {
    S.parsing = false;
    render();
  }
}

function savePreviewToTarget({ append = false } = {}) {
  const players = S.preview?.players || [];
  if (!players.length) return;
  const curLeague = S.ws.leagues[S.wsLeagueIdx];
  if (S.wsTarget === "fa") {
    if (append) {
      const seen = new Set((curLeague.free_agents || []).map(p => p.name.toLowerCase()));
      curLeague.free_agents = (curLeague.free_agents || []).concat(
        players.filter(p => !seen.has(p.name.toLowerCase()))
      );
    } else {
      curLeague.free_agents = players;
    }
  } else {
    const idx = Number(S.wsTarget.split(":")[1]);
    const team = curLeague.teams[idx];
    if (team) {
      if (append) {
        const seen = new Set((team.players || []).map(p => p.name.toLowerCase()));
        team.players = (team.players || []).concat(players.filter(p => !seen.has(p.name.toLowerCase())));
      } else {
        team.players = players;
      }
    }
  }
  saveWorkspace();
  const targetLabel = S.wsTarget === "fa"
    ? L("Free Agents / Waivers", "自由球員／撿人池")
    : esc(curLeague.teams[Number(S.wsTarget.split(":")[1])]?.name || "Team");
  S.notice = `${L("Saved", "已儲存")} ${players.length} ${L("player(s) to", "名球員至")} ${targetLabel}.`;
  S.pasteText = "";
  S.preview = null;
  render();
}

function downloadWorkspaceJson() {
  const blob = new Blob([JSON.stringify(S.ws.leagues, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "my-yahoo-leagues.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function load() {
  S.ws = loadWorkspace();
  S.lang = ["en", "zh", "both"].includes(store.get("lang")) ? store.get("lang") : "en";
  document.querySelectorAll("#lang button").forEach(b => b.onclick = () => {
    S.lang = b.dataset.lang;
    store.set("lang", S.lang);
    render();
  });
  const h = location.hash.slice(1);
  if (TABS.includes(h)) S.tab = h;

  const params = new URLSearchParams(location.search);
  const authState = params.get("auth");
  const authMsg = params.get("msg");
  if (authState) {
    history.replaceState({}, "", location.pathname + location.hash);
  }
  if (authState === "error") {
    S.error = { error: authMsg || "Yahoo sign-in failed." };
  }

  const status = await fetchStatus();
  if (status) {
    if (status.authenticated && (authState === "success" || !status.hasLiveData)) {
      await syncLive();
      return;
    }
    try {
      const r = await fetch("/api/data", { credentials: "same-origin" });
      const j = await r.json();
      if (r.ok) {
        S.data = j;
      } else {
        S.error = { status: r.status, error: j.error || `HTTP ${r.status}`, detail: j.detail || "", hint: j.hint || "" };
        await fetchFallbackStaticData();
      }
    } catch (err) {
      S.error = { error: err.message };
      await fetchFallbackStaticData();
    }

    // Auto-restore user's saved imported Yahoo leagues from localStorage if currently on demo data
    if (S.data?.demo && workspaceHasPlayers(S.ws)) {
      await analyzeLeaguesPayload(S.ws.leagues, { silent: true, switchTab: false });
      return;
    }
    await fetchArticles();
  } else {
    await fetchFallbackStaticData();
    await fetchArticles();
    if (!S.data) {
      document.getElementById("view").innerHTML = `<div class="card">Could not load data/latest.json.</div>`;
      return;
    }
  }

  syncLeagueControls();
  render();
}

function renderAuthBar() {
  const el = document.getElementById("authbar");
  if (!S.serverMode) {
    el.innerHTML = `<button class="btn" id="btnSetupHint">${L("Connect Yahoo", "連接 Yahoo")}</button>`;
    const btn = document.getElementById("btnSetupHint");
    if (btn) btn.onclick = () => { S.tab = "setup"; location.hash = "setup"; render(); };
    return;
  }
  if (S.status?.authenticated) {
    el.innerHTML = `
      <span class="badge ok"><span class="dot"></span>${L("Yahoo connected", "已連接 Yahoo")}</span>
      <button class="btn primary" id="btnSync" ${S.syncing ? "disabled" : ""}>${S.syncing ? `<span class="spinner"></span> ` : "↻ "}${L("Sync teams", "同步球隊")}</button>
      <button class="btn ghost" id="btnLogout" ${S.syncing ? "disabled" : ""}>${L("Sign out", "登出")}</button>`;
    document.getElementById("btnSync").onclick = () => syncLive();
    document.getElementById("btnLogout").onclick = () => signOut();
  } else {
    el.innerHTML = `<a class="btn yahoo" href="/auth/yahoo">Y! ${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>`;
  }
}

function renderBanners() {
  const parts = [];
  if (S.syncing) {
    parts.push(`<div class="banner"><div><span class="spinner"></span> <b>${L("Analyzing leagues…", "正在分析聯盟數據…")}</b> ${L("Computing rankings, player grades, waiver top 10 & trade ideas.", "正在計算球隊排名、球員評級、撿人建議與交易方案。")}</div></div>`);
  }
  if (S.error) {
    parts.push(`<div class="banner err">
      <div>
        <b>${L("Yahoo sign-in / team loading issue", "Yahoo 登入或載入球隊失敗")}:</b> ${esc(S.error.error)}
        ${S.error.hint ? `<div class="muted" style="margin-top:4px">${esc(S.error.hint)}</div>` : ""}
      </div>
      <div class="banner-actions">
        <button class="btn primary" id="btnBannerImport">📋 ${L("Import Yahoo Teams Now", "立即貼上匯入球隊")}</button>
        ${S.serverMode && S.status?.authenticated ? `<button class="btn" id="btnBannerRetry">${L("Retry Sync", "重新同步")}</button>` : ""}
        ${S.serverMode && !S.status?.authenticated ? `<a class="btn yahoo" href="/auth/yahoo">${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>` : ""}
      </div>
    </div>`);
  }
  if (S.notice && !S.syncing) {
    parts.push(`<div class="banner ok"><div>✓ ${S.notice}</div></div>`);
  }
  if (S.data?.demo && !S.syncing) {
    parts.push(`<div class="banner">
      <div><b>DEMO DATA</b> – ${L("synthetic stats shown. Paste your Yahoo rosters in Import Yahoo or sign in once Yahoo approves API access.", "目前為模擬數據。可立即到「匯入球隊」貼上 Yahoo 陣容開始分析，或等待 Yahoo 核准 API 後自動同步。")}</div>
      <div class="banner-actions">
        <button class="btn primary" id="btnDemoImport">📋 ${L("Import My Teams", "匯入我的球隊")}</button>
        ${S.serverMode && !S.status?.authenticated ? `<a class="btn yahoo" href="/auth/yahoo">Y! ${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>` : ""}
      </div>
    </div>`);
  }
  const el = document.getElementById("banner");
  el.innerHTML = parts.join("");
  const retryBtn = document.getElementById("btnBannerRetry");
  if (retryBtn) retryBtn.onclick = () => syncLive();
  const openImport = () => {
    S.tab = "import";
    location.hash = "import";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  for (const id of ["btnBannerImport", "btnDemoImport"]) {
    const b = document.getElementById(id);
    if (b) b.onclick = openImport;
  }
}

function render() {
  document.documentElement.lang = S.lang === "zh" ? "zh-Hant" : "en";
  document.querySelectorAll("#lang button").forEach(b => b.classList.toggle("on", b.dataset.lang === S.lang));
  document.querySelector("[data-i=title]").innerHTML = S.lang === "zh" ? UI.title.zh : UI.title.en;
  document.getElementById("tabs").innerHTML = TABS.map(t => `<button class="${t === S.tab ? "on" : ""}" data-t="${t}">${I(UI[t])}</button>`).join("");
  document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => { S.tab = b.dataset.t; location.hash = S.tab; render(); });

  renderAuthBar();
  renderBanners();

  const d = S.data;
  document.getElementById("foot").innerHTML = d
    ? `${L("Updated", "更新時間")}: ${esc(d.generated_hkt)} · ${L("source", "來源")}: ${esc(d.source)}${d.season ? ` · ${esc(d.season)} NBA` : ""}`
    : "";

  const v = document.getElementById("view");
  if (!d && S.syncing) {
    v.innerHTML = `<div class="card"><span class="spinner"></span> ${L("Loading your leagues…", "正在載入你的聯盟…")}</div>`;
    return;
  }

  v.innerHTML = {
    rank: vRank,
    team: vTeam,
    trades: vTrades,
    waiver: vWaiver,
    import: vImport,
    articles: vArticles,
    setup: vSetup,
  }[S.tab]();

  if (S.tab === "team") {
    const s = document.getElementById("teamsel");
    if (s) s.onchange = () => { S.team = s.value; render(); };
  }
  if (S.tab === "import") bindImportEvents();
  if (S.tab === "setup") bindSetupEvents();
}

function heat(z) {
  const a = Math.min(Math.abs(z) / 2, 1) * 0.35;
  return z >= 0 ? `rgba(15,138,75,${a})` : `rgba(198,40,40,${a})`;
}

function vRank() {
  const l = lg();
  if (!l) return `<div class="card">${L("No league loaded.", "尚未載入任何聯盟。")}</div>`;
  const cs = l.categories;
  const rows = [...l.teams].sort((a, b) => a.proj_rank - b.proj_rank).map(t => `
    <tr class="${t.mine ? "me" : ""}"><td>${t.proj_rank}</td><td class="l">${esc(t.name)}${t.mine ? " ⭐" : ""}</td>
    <td>${t.score.toFixed(1)}</td>${cs.map(c => `<td style="background:${heat(t.cat_z[c])}">${fmt(t.totals[c], c)}</td>`).join("")}
    <td>${esc(t.record || "")}</td></tr>`).join("");
  return `<h2>${L("Projected team ranking", "球隊預測排名")} – ${esc(l.name)}</h2>
  <p class="sub">${L("Each team's top-10 healthy players' projected per-game totals; green = better than league average, red = worse. Score = sum of category z-scores.", "以各隊最強10名健康球員的每場預測數據合計；綠色＝優於聯盟平均，紅色＝低於平均。分數為各項統計 z-score 總和。")}</p>
  <div class="tablewrap"><table><thead><tr><th>#</th><th class="l">${L("Team", "球隊")}</th><th>${L("Score", "分數")}</th>${cs.map(c => `<th>${cat(c)}</th>`).join("")}<th>${L("Record", "戰績")}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function catBars(t, cs) {
  return cs.map(c => {
    const z = t.cat_z[c];
    const w = Math.round(Math.min(Math.abs(z) / 2.5, 1) * 100);
    return `<div class="catrow"><span>${cat(c)}</span><div class="bar2"><i style="width:${w}%;background:${z >= 0 ? "var(--good)" : "var(--bad)"}"></i></div><span class="muted">#${t.cat_rank[c]}</span></div>`;
  }).join("");
}

function pickHtml(p, i) {
  const g = gradeFor(p.score, p.grade);
  return `<div class="pick"><span class="rk">${i + 1}</span>${gradeBadge(g)}<b>${esc(p.name)}</b> <span class="muted">${esc(p.pos)} ${esc(p.nba)} · ${L("Rating", "評分")}: ${Number(p.score).toFixed(1)}</span>
  ${(p.help || []).map(h => `<span class="pill g">${cat(h)}</span>`).join("")}
  <div>${T(p.reason)}</div>
  ${p.drop ? `<div class="muted">${L("Possible drop", "可考慮放棄")}: ${esc(p.drop)}</div>` : ""}
  ${(p.links || []).map(a => `<div class="muted">📰 <a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a> (${esc(a.source)})</div>`).join("")}</div>`;
}

function tradeHtml(t) {
  return `<div class="pick"><b>${esc(t.give)}</b> ⇄ <b>${esc(t.get)}</b> <span class="muted">· ${L("partner", "對象")}: ${esc(t.partner)}</span>
  <div>${T(t.reason)}</div>
  <div class="muted">${L("Your gain", "你的收益")}: +${t.my_gain.toFixed(2)} · ${L("their gain", "對方收益")}: ${t.their_gain >= 0 ? "+" : ""}${t.their_gain.toFixed(2)} ${L("(expected category wins/week)", "（預期每週多贏類別數）")}</div></div>`;
}

function vTeam() {
  const l = lg();
  if (!l) return `<div class="card">${L("No league loaded.", "尚未載入任何聯盟。")}</div>`;
  const cs = l.categories;
  const t = l.teams.find(x => x.key === S.team) || me(l);
  const opts = [...l.teams].sort((a, b) => a.proj_rank - b.proj_rank).map(x => `<option value="${esc(x.key)}" ${x.key === t.key ? "selected" : ""}>#${x.proj_rank} ${esc(x.name)}${x.mine ? " ⭐" : ""}</option>`).join("");
  const an = t.analysis;
  const list = o => `<ul class="clean">${o.en.map((_, i) => `<li>${T({ en: o.en[i], zh: o.zh[i] })}</li>`).join("") || "<li>–</li>"}</ul>`;
  return `<h2>${esc(t.name)} ${t.mine ? "⭐" : ""}</h2>
  <p class="sub"><select id="teamsel">${opts}</select></p>
  <div class="card">${T(an.summary)}</div>
  <div class="grid">
    <div class="card"><h3>${L("Advantages", "優勢")}</h3>${list(an.advantages)}</div>
    <div class="card"><h3>${L("Disadvantages", "劣勢")}</h3>${list(an.disadvantages)}</div>
    <div class="card"><h3>${L("Category strength (vs league)", "各項統計強弱（對比聯盟）")}</h3>${catBars(t, cs)}</div>
  </div>
  <div class="grid">
    <div class="card"><h3>${L("Waiver / free-agent suggestions", "撿人／自由球員建議")}</h3>${t.pickups.slice(0, t.mine ? 5 : 3).map((p, i) => pickHtml(p, i)).join("") || "–"}</div>
    <div class="card"><h3>${L("Trade suggestions", "交易建議")}</h3>${t.trades.map(tradeHtml).join("") || "–"}</div>
  </div>
  <h3>${L("Roster & player ratings", "陣容與球員評分")}</h3>
  <div class="tablewrap"><table><thead><tr><th class="l">${L("Player", "球員")}</th><th class="l">${L("Pos", "位置")}</th><th>${L("Grade", "評級")}</th><th>${L("Value", "價值")}</th>${cs.map(c => `<th>${cat(c)}</th>`).join("")}</tr></thead><tbody>
  ${t.roster.map(p => {
    const g = gradeFor(p.value, p.grade);
    return `<tr><td class="l">${esc(p.name)} ${p.status ? `<span class="pill b">${esc(p.status)}</span>` : ""}</td><td class="l">${esc(p.pos)}</td><td>${gradeBadge(g)}</td><td>${p.value.toFixed(1)}</td>${cs.map(c => `<td>${fmt(p.season[c] ?? 0, c)}</td>`).join("")}</tr>`;
  }).join("")}</tbody></table></div>`;
}

function vTrades() {
  return `<h2>${L("Trade suggestions across all leagues", "所有聯盟交易建議")}</h2>
  <p class="sub">${L("1-for-1 swaps that raise your expected weekly category wins while staying balanced for the partner. Always check injuries and roster slots before proposing.", "一換一交易：提升你每週預期贏的類別數，同時讓對方大致平衡。提出前請先確認傷病與陣容空位。")}</p>
  ${S.data.leagues.map(x => {
    const myTeam = me(x);
    return `<div class="card"><h3>${esc(x.name)} · ${esc(myTeam.name)} (#${myTeam.proj_rank}/${x.n_teams})</h3>${x.my_trades.map(tradeHtml).join("") || `<div class="muted">${L("No balanced 1-for-1 trade found right now.", "目前未找到雙方平衡的一換一交易。")}</div>`}</div>`;
  }).join("")}`;
}

function vWaiver() {
  const l = lg();
  if (!l) return `<div class="card">${L("No league loaded.", "尚未載入任何聯盟。")}</div>`;
  const myTeam = me(l);
  return `<h2>${L("Waiver & free-agent top 10", "撿人／自由球員 Top 10")} – ${esc(l.name)}</h2>
  <p class="sub">${L(`Tailored for ${myTeam.name}: ranked by season + recent 30-day form, your weak categories, and expert-article buzz.`, `針對 ${myTeam.name} 客製：按全季與近30天狀態、你的弱項統計及專家文章熱度排序。`)}</p>
  <div class="card">${l.waiver_top10.map((p, i) => pickHtml(p, i)).join("") || "–"}</div>`;
}

function vImport() {
  const leagues = S.ws.leagues;
  if (S.wsLeagueIdx >= leagues.length) S.wsLeagueIdx = 0;
  const cur = leagues[S.wsLeagueIdx];
  const preset = cur.preset || "9cat";
  const cats = (cur.categories || PRESET_CATS[preset]).map(c => c.name);

  let targetTeam = null;
  let targetPlayers = cur.free_agents || [];
  let targetTitle = L("Free Agents / Waivers", "自由球員／撿人池");
  if (S.wsTarget.startsWith("t:")) {
    const ti = Number(S.wsTarget.split(":")[1]);
    targetTeam = cur.teams[ti] || cur.teams[0];
    if (targetTeam) {
      S.wsTarget = `t:${cur.teams.indexOf(targetTeam)}`;
      targetPlayers = targetTeam.players || [];
      targetTitle = `${esc(targetTeam.name)}${targetTeam.mine ? " ⭐" : ""}`;
    }
  }

  const totalPopulatedTeams = leagues.reduce((acc, l) => acc + l.teams.filter(t => t.players.length > 0).length, 0);
  const totalPlayers = leagues.reduce(
    (acc, l) => acc + l.teams.reduce((a, t) => a + t.players.length, 0) + (l.free_agents?.length || 0),
    0
  );

  return `<h2>${L("Import Your Yahoo Fantasy Leagues (Copy-Paste / CSV)", "快速匯入你的 Yahoo 聯盟（複製貼上／CSV）")}</h2>
  <p class="sub">${L("Works immediately while waiting for Yahoo API approval. Your imported leagues are auto-saved in your browser.", "無須等待 Yahoo API 審核即可立即分析你的真實球隊。匯入的聯盟會自動儲存在瀏覽器中。")}</p>

  <div class="card">
    <div class="row" style="justify-content:space-between">
      <div class="row">
        <span class="stepnum">1</span>
        <b>${L("Select or add league", "選擇或新增聯盟")}:</b>
        <select id="wsLeagueSel">${leagues.map((l, i) => `<option value="${i}" ${i === S.wsLeagueIdx ? "selected" : ""}>${esc(l.name)} (${l.teams.filter(t => t.players.length).length}T)</option>`).join("")}</select>
        <input type="text" class="inp" id="wsLeagueName" value="${esc(cur.name)}" aria-label="League name" style="width:200px">
        <select id="wsPreset" aria-label="Scoring format">
          <option value="9cat" ${preset === "9cat" ? "selected" : ""}>9-Cat (H2H / Roto)</option>
          <option value="8cat" ${preset === "8cat" ? "selected" : ""}>8-Cat (No TO)</option>
          <option value="points" ${preset === "points" ? "selected" : ""}>Points (FPTS)</option>
        </select>
      </div>
      <div class="row">
        <button class="btn" id="btnAddLeague">+ ${L("Add League", "新增聯盟")}</button>
        ${leagues.length > 1 ? `<button class="btn ghost" id="btnDelLeague">${L("Remove League", "刪除聯盟")}</button>` : ""}
      </div>
    </div>

    <div style="margin-top:12px">
      <span class="stepnum">2</span><b>${L("Pick target team or Free Agents pool", "選擇要匯入的球隊或自由球員池")}:</b>
      <div class="chips">
        ${cur.teams.map((t, idx) => `<button class="chip ${S.wsTarget === `t:${idx}` ? "on" : ""}" data-target="t:${idx}">${t.mine ? "⭐ " : ""}${esc(t.name)} <span class="cnt">(${t.players.length})</span></button>`).join("")}
        <button class="chip ${S.wsTarget === "fa" ? "on" : ""}" data-target="fa">🔥 ${L("Free Agents / Waivers", "自由球員／撿人")} <span class="cnt">(${(cur.free_agents || []).length})</span></button>
        <button class="btn" id="btnAddTeam">+ ${L("Add Team", "新增對手球隊")}</button>
      </div>
      ${targetTeam ? `<div class="row" style="margin-top:8px">
        <input type="text" class="inp" id="wsTeamName" value="${esc(targetTeam.name)}" aria-label="Team name" style="width:210px">
        ${!targetTeam.mine ? `<button class="btn" id="btnSetMine">⭐ ${L("Mark as My Team", "設為我的球隊")}</button>` : `<span class="badge ok">⭐ ${L("My Team", "我的球隊")}</span>`}
        ${cur.teams.length > 1 ? `<button class="btn ghost" id="btnDelTeam">${L("Remove Team", "移除球隊")}</button>` : ""}
      </div>` : ""}
    </div>
  </div>

  <div class="card">
    <h3><span class="stepnum">3</span>${L("Paste from Yahoo Fantasy page or upload CSV into", "從 Yahoo 頁面複製貼上或上傳 CSV 至")}: ${targetTitle}</h3>
    <p class="muted">${L("On Yahoo Fantasy Basketball → open Roster or Players (Available) → choose Stats: Season (Avg) → highlight the table (including headers) or press Ctrl+A then Ctrl+C → paste below.", "在 Yahoo Fantasy Basketball 開啟球隊陣容（Roster）或自由球員（Players → Available）→ 統計切換為 Season (Avg) → 選取整個表格（含標題）或按 Ctrl+A、Ctrl+C → 貼在下方。")}</p>
    <textarea id="wsPaste" class="importbox" placeholder="${esc("Paste Yahoo Fantasy table text or CSV/TSV here...")}">${esc(S.pasteText)}</textarea>
    <div class="row" style="justify-content:space-between">
      <div class="row">
        <button class="btn primary" id="btnParsePaste" ${S.parsing ? "disabled" : ""}>${S.parsing ? `<span class="spinner"></span> ` : "⚡ "}${L("Parse & Preview", "解析預覽")}</button>
        <label class="btn" style="cursor:pointer">📄 ${L("Upload CSV / TSV", "上傳 CSV / TSV")}<input type="file" id="wsCsvFile" accept=".csv,.tsv,.txt" hidden></label>
        <button class="btn ghost" id="btnLoadSample">${L("Try Sample Paste", "載入示範貼上")}</button>
      </div>
      ${targetPlayers.length ? `<button class="btn ghost" id="btnClearTarget">${L("Clear", "清空")} (${targetPlayers.length})</button>` : ""}
    </div>

    ${S.preview ? `<div style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
      ${(S.preview.warnings || []).map(w => `<div class="banner err">${esc(w)}</div>`).join("")}
      ${S.preview.players?.length ? `
        <div class="row" style="justify-content:space-between;margin-bottom:8px">
          <b>✓ ${L("Detected", "成功解析")} ${S.preview.players.length} ${L("player(s)", "名球員")} (${esc(S.preview.format)})</b>
          <div class="row">
            <button class="btn primary" id="btnSaveReplace">${L("Save to", "儲存至")} ${targetTitle}</button>
            ${targetPlayers.length ? `<button class="btn" id="btnSaveAppend">+ ${L("Append to Existing", "附加至現有名單")}</button>` : ""}
          </div>
        </div>
        <div class="tablewrap"><table><thead><tr><th class="l">${L("Player", "球員")}</th><th class="l">${L("Pos", "位置")}</th><th class="l">NBA</th>${cats.map(c => `<th>${cat(c)}</th>`).join("")}</tr></thead><tbody>
        ${S.preview.players.slice(0, 15).map(p => `<tr><td class="l">${esc(p.name)} ${p.status ? `<span class="pill b">${esc(p.status)}</span>` : ""}</td><td class="l">${esc(p.pos)}</td><td class="l">${esc(p.team)}</td>${cats.map(c => `<td>${fmt(p.season[c] ?? 0, c)}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>
        ${S.preview.players.length > 15 ? `<div class="muted" style="margin-top:6px">… +${S.preview.players.length - 15} more</div>` : ""}
      ` : ""}
    </div>` : ""}
  </div>

  ${targetPlayers.length ? `<div class="card">
    <h3>${L("Currently saved in", "目前已儲存於")} ${targetTitle} (${targetPlayers.length})</h3>
    <div class="tablewrap"><table><thead><tr><th class="l">${L("Player", "球員")}</th><th class="l">${L("Pos", "位置")}</th><th class="l">NBA</th>${cats.map(c => `<th>${cat(c)}</th>`).join("")}</tr></thead><tbody>
    ${targetPlayers.map(p => `<tr><td class="l">${esc(p.name)} ${p.status ? `<span class="pill b">${esc(p.status)}</span>` : ""}</td><td class="l">${esc(p.pos)}</td><td class="l">${esc(p.team)}</td>${cats.map(c => `<td>${fmt(p.season[c] ?? 0, c)}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
  </div>` : ""}

  <div class="card">
    <div class="row" style="justify-content:space-between">
      <div>
        <b>${L("Ready to analyze", "準備開始分析")}:</b> ${leagues.length} ${L("league(s)", "個聯盟")} · ${totalPopulatedTeams} ${L("team(s) with players", "支有球員的球隊")} · ${totalPlayers} ${L("total players", "名球員")}
      </div>
      <div class="row">
        <button class="btn primary" id="btnAnalyzeWorkspace" ${S.syncing || totalPopulatedTeams === 0 ? "disabled" : ""}>🚀 ${L("Analyze My Leagues", "立即分析我的聯盟")}</button>
        <button class="btn" id="btnExportBackup">⬇ ${L("Export JSON Backup", "匯出 JSON 備份")}</button>
        <label class="btn" style="cursor:pointer">⬆ ${L("Load JSON Backup", "載入 JSON 備份")}<input type="file" id="wsJsonFile" accept=".json" hidden></label>
      </div>
    </div>
  </div>`;
}

function bindImportEvents() {
  const cur = S.ws.leagues[S.wsLeagueIdx];
  const leagueSel = document.getElementById("wsLeagueSel");
  if (leagueSel) leagueSel.onchange = () => { S.wsLeagueIdx = +leagueSel.value; S.wsTarget = "t:0"; S.preview = null; render(); };

  const leagueName = document.getElementById("wsLeagueName");
  if (leagueName) leagueName.onchange = () => { cur.name = leagueName.value.trim() || cur.name; saveWorkspace(); render(); };

  const presetSel = document.getElementById("wsPreset");
  if (presetSel) presetSel.onchange = () => {
    cur.preset = presetSel.value;
    cur.points = cur.preset === "points";
    cur.categories = PRESET_CATS[cur.preset].map(c => ({ ...c }));
    saveWorkspace();
    S.preview = null;
    render();
  };

  const addLeague = document.getElementById("btnAddLeague");
  if (addLeague) addLeague.onclick = () => {
    const n = S.ws.leagues.length + 1;
    S.ws.leagues.push({
      league_key: `custom.l.${Date.now()}`,
      name: `My Yahoo League ${n}`,
      season: "2026",
      preset: "9cat",
      points: false,
      categories: PRESET_CATS["9cat"].map(c => ({ ...c })),
      teams: [
        { key: `custom.l.${n}.t.1`, name: "shatin happy milan", mine: true, rank: 1, record: "", players: [] },
        { key: `custom.l.${n}.t.2`, name: "Opponent Team 2", mine: false, rank: 2, record: "", players: [] },
      ],
      free_agents: [],
    });
    S.wsLeagueIdx = S.ws.leagues.length - 1;
    S.wsTarget = "t:0";
    S.preview = null;
    saveWorkspace();
    render();
  };

  const delLeague = document.getElementById("btnDelLeague");
  if (delLeague) delLeague.onclick = () => {
    S.ws.leagues.splice(S.wsLeagueIdx, 1);
    S.wsLeagueIdx = 0;
    S.wsTarget = "t:0";
    S.preview = null;
    saveWorkspace();
    render();
  };

  document.querySelectorAll(".chip[data-target]").forEach(btn => {
    btn.onclick = () => { S.wsTarget = btn.dataset.target; S.preview = null; render(); };
  });

  const addTeam = document.getElementById("btnAddTeam");
  if (addTeam) addTeam.onclick = () => {
    const n = cur.teams.length + 1;
    cur.teams.push({ key: `${cur.league_key}.t.${Date.now()}`, name: `Opponent Team ${n}`, mine: false, rank: n, record: "", players: [] });
    S.wsTarget = `t:${cur.teams.length - 1}`;
    S.preview = null;
    saveWorkspace();
    render();
  };

  const teamName = document.getElementById("wsTeamName");
  if (teamName && S.wsTarget.startsWith("t:")) {
    const ti = Number(S.wsTarget.split(":")[1]);
    teamName.onchange = () => {
      if (cur.teams[ti]) {
        cur.teams[ti].name = teamName.value.trim() || cur.teams[ti].name;
        saveWorkspace();
        render();
      }
    };
  }

  const setMine = document.getElementById("btnSetMine");
  if (setMine && S.wsTarget.startsWith("t:")) {
    const ti = Number(S.wsTarget.split(":")[1]);
    setMine.onclick = () => {
      cur.teams.forEach((t, i) => { t.mine = i === ti; });
      saveWorkspace();
      render();
    };
  }

  const delTeam = document.getElementById("btnDelTeam");
  if (delTeam && S.wsTarget.startsWith("t:")) {
    const ti = Number(S.wsTarget.split(":")[1]);
    delTeam.onclick = () => {
      cur.teams.splice(ti, 1);
      if (!cur.teams.some(t => t.mine) && cur.teams[0]) cur.teams[0].mine = true;
      S.wsTarget = "t:0";
      S.preview = null;
      saveWorkspace();
      render();
    };
  }

  const pasteBox = document.getElementById("wsPaste");
  if (pasteBox) pasteBox.oninput = () => { S.pasteText = pasteBox.value; };

  const parseBtn = document.getElementById("btnParsePaste");
  if (parseBtn) parseBtn.onclick = () => parseCurrentPaste();

  const sampleBtn = document.getElementById("btnLoadSample");
  if (sampleBtn) sampleBtn.onclick = () => { S.pasteText = SAMPLE_YAHOO_PASTE; parseCurrentPaste(); };

  const csvFile = document.getElementById("wsCsvFile");
  if (csvFile) csvFile.onchange = async () => {
    const file = csvFile.files?.[0];
    if (!file) return;
    S.pasteText = await file.text();
    parseCurrentPaste();
  };

  const clearBtn = document.getElementById("btnClearTarget");
  if (clearBtn) clearBtn.onclick = () => {
    if (S.wsTarget === "fa") cur.free_agents = [];
    else {
      const ti = Number(S.wsTarget.split(":")[1]);
      if (cur.teams[ti]) cur.teams[ti].players = [];
    }
    saveWorkspace();
    render();
  };

  const saveReplace = document.getElementById("btnSaveReplace");
  if (saveReplace) saveReplace.onclick = () => savePreviewToTarget({ append: false });

  const saveAppend = document.getElementById("btnSaveAppend");
  if (saveAppend) saveAppend.onclick = () => savePreviewToTarget({ append: true });

  const analyzeBtn = document.getElementById("btnAnalyzeWorkspace");
  if (analyzeBtn) analyzeBtn.onclick = () => analyzeLeaguesPayload(S.ws.leagues);

  const exportBtn = document.getElementById("btnExportBackup");
  if (exportBtn) exportBtn.onclick = () => downloadWorkspaceJson();

  const jsonFile = document.getElementById("wsJsonFile");
  if (jsonFile) jsonFile.onchange = async () => {
    const file = jsonFile.files?.[0];
    if (!file) return;
    await submitManualImport(await file.text());
  };
}

function vArticles() {
  const a = S.articles;
  if (!a) return `<div class="card">${L("No article data yet.", "暫無文章數據。")}</div>`;
  return `<h2>${L("Expert articles & news (last 3 days)", "專家文章與新聞（近3日）")}</h2>
  <p class="sub">${a.count} ${L("items read", "篇已閱讀")}${a.errors.length ? ` · ${a.errors.length} ${L("feed(s) unreachable", "個來源無法讀取")}` : ""}</p>
  <div class="card">${a.articles.map(x => `<div class="pick"><a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(x.title)}</a> <span class="muted">${esc(x.source)} · ${esc((x.date || "").slice(0, 10))}</span></div>`).join("") || "–"}</div>`;
}

function vSetup() {
  const d = S.data;
  const st = S.status;
  return `<h2>${L("Yahoo Connection & Diagnostics", "Yahoo 連接與診斷")}</h2>
  <div class="card">
    <div class="row" style="justify-content:space-between">
      <div>
        <div><b>${L("Runtime mode", "執行模式")}:</b> ${S.serverMode ? L("Live Express backend (OAuth enabled)", "即時 Express 後端（已啟用 OAuth）") : L("Static preview (run npm start for live Yahoo sign-in)", "靜態模式（請執行 npm start 以啟用即時 Yahoo 登入）")}</div>
        ${st ? `<div><b>${L("Yahoo OAuth credentials", "Yahoo OAuth 金鑰")}:</b> ${st.configured ? `<span style="color:var(--good)">✓ ${L("Configured", "已設定")}</span>` : `<span style="color:var(--bad)">✗ ${L("Missing YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET", "尚未設定 YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET")}</span>`}</div>
        <div><b>${L("Callback Redirect URI", "回呼網址 (Redirect URI)")}:</b> <code>${esc(st.redirectUri)}</code></div>` : ""}
        ${d ? `<div><b>${L("Current data", "目前數據")}:</b> ${esc(d.source)} · ${esc(d.generated_hkt)} · ${d.leagues.length} ${L("league(s)", "個聯盟")}</div>` : ""}
      </div>
      <div class="row">
        <button class="btn primary" id="btnSetupGoImport">📋 ${L("Import Yahoo Teams", "貼上匯入球隊")}</button>
        ${S.serverMode ? (st?.authenticated
          ? `<button class="btn" id="btnSetupSync" ${S.syncing ? "disabled" : ""}>↻ ${L("Sync Yahoo API", "同步 Yahoo API")}</button>
             <button class="btn" id="btnSetupProbe" ${S.probing ? "disabled" : ""}>${S.probing ? `<span class="spinner"></span> ` : "🔍 "}${L("Run Yahoo Probe", "測試 Yahoo API")}</button>
             <button class="btn ghost" id="btnSetupLogout">${L("Sign out", "登出")}</button>`
          : `<a class="btn yahoo" href="/auth/yahoo">Y! ${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>`) : ""}
      </div>
    </div>
    ${d?.feed_errors?.length ? `<div class="muted" style="margin-top:8px">${L("Unreachable RSS feeds", "無法讀取的新聞來源")}: ${esc(d.feed_errors.join(" | "))}</div>` : ""}
  </div>

  ${S.probeResult ? `<div class="card"><h3>${L("Yahoo API Diagnostic Probe", "Yahoo API 診斷結果")}</h3><pre>${esc(JSON.stringify(S.probeResult, null, 2))}</pre></div>` : ""}

  <div class="card">
    <h3>${L("Yahoo API Approval Status (2026 Policy)", "Yahoo API 審核狀態（2026 新制）")}</h3>
    <ol>
      <li>${L("Apply for Yahoo Fantasy Sports API access at", "前往申請 Yahoo Fantasy Sports API 存取權限")}: <a href="https://sports.yahoo.com/developer" target="_blank" rel="noopener">sports.yahoo.com/developer</a></li>
      <li>${L("After Yahoo approves and enables your developer account, create a Confidential Client app with Redirect URI", "獲准後建立新的 Confidential Client App，Redirect URI 填")}: <code>${esc(st?.redirectUri || "https://fantasy-hoops-hub.cloud.run/callback")}</code></li>
      <li>${L("While waiting for Yahoo approval, use the", "等待 Yahoo 審核期間，請直接使用")} <b>Import Yahoo</b> ${L("tab to paste your rosters & free agents and get full analysis immediately.", "分頁貼上你的球隊陣容與自由球員，立即獲得完整分析。")}</li>
    </ol>
  </div>

  ${S.serverMode ? `<div class="card">
    <h3>${L("Raw JSON Import (advanced)", "原始 JSON 匯入（進階）")}</h3>
    <textarea id="importJson" class="importbox" placeholder='[{"league_key":"...","name":"My League","categories":[...],"teams":[...],"free_agents":[...]}]'></textarea>
    <button class="btn" id="btnImport">${L("Analyze JSON", "分析 JSON")}</button>
  </div>` : ""}`;
}

function bindSetupEvents() {
  const goImp = document.getElementById("btnSetupGoImport");
  if (goImp) goImp.onclick = () => { S.tab = "import"; location.hash = "import"; render(); };
  const syncBtn = document.getElementById("btnSetupSync");
  if (syncBtn) syncBtn.onclick = () => syncLive();
  const probeBtn = document.getElementById("btnSetupProbe");
  if (probeBtn) probeBtn.onclick = () => runProbe();
  const logoutBtn = document.getElementById("btnSetupLogout");
  if (logoutBtn) logoutBtn.onclick = () => signOut();
  const importBtn = document.getElementById("btnImport");
  if (importBtn) importBtn.onclick = () => {
    const val = document.getElementById("importJson")?.value?.trim();
    if (val) submitManualImport(val);
  };
}

window.addEventListener("hashchange", () => {
  const h = location.hash.slice(1);
  if (TABS.includes(h) && S.tab !== h) {
    S.tab = h;
    render();
  }
});

load();
