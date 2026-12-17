"use strict";
/* Fantasy Hoops Hub – interactive front-end.
   Connects to server.js for live Yahoo OAuth2 sign-in & team analysis,
   and falls back gracefully to static data/latest.json when hosted statically. */
const UI = {
  title: { en: "Fantasy Hoops Hub", zh: "籃球夢幻中心" },
  rank: { en: "Team ranking", zh: "球隊排名" },
  team: { en: "Team analysis", zh: "球隊分析" },
  trades: { en: "My trades", zh: "交易建議" },
  waiver: { en: "Waiver top 10", zh: "撿人 Top 10" },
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
const TABS = ["rank", "team", "trades", "waiver", "articles", "setup"];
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

async function submitManualImport(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    S.error = { error: `Invalid JSON: ${err.message}` };
    render();
    return;
  }
  S.syncing = true;
  S.error = null;
  render();
  try {
    const r = await fetch("/api/import", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed),
    });
    const j = await r.json();
    if (!r.ok) {
      S.error = { error: j.error || "Import failed" };
    } else {
      S.data = j;
      S.li = 0;
      S.team = null;
      S.notice = L(`Imported ${j.leagues.length} league(s) successfully.`, `已成功匯入 ${j.leagues.length} 個聯盟。`);
      S.tab = "rank";
      location.hash = "rank";
    }
  } catch (err) {
    S.error = { error: err.message };
  } finally {
    S.syncing = false;
    await fetchStatus();
    syncLeagueControls();
    render();
  }
}

async function load() {
  S.lang = ["en", "zh", "both"].includes(store.get("lang")) ? store.get("lang") : "en";
  document.querySelectorAll("#lang button").forEach(b => b.onclick = () => {
    S.lang = b.dataset.lang;
    store.set("lang", S.lang);
    render();
  });
  const h = location.hash.slice(1);
  if (TABS.includes(h)) S.tab = h;

  // Read OAuth redirect result from URL query string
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
    parts.push(`<div class="banner"><div><span class="spinner"></span> <b>${L("Syncing with Yahoo Fantasy…", "正在同步 Yahoo 夢幻籃球數據…")}</b> ${L("Fetching your NBA leagues, rosters, stats & free agents.", "正在讀取你的 NBA 聯盟、陣容、數據與自由球員。")}</div></div>`);
  }
  if (S.error) {
    parts.push(`<div class="banner err">
      <div>
        <b>${L("Yahoo sign-in / team loading issue", "Yahoo 登入或載入球隊失敗")}:</b> ${esc(S.error.error)}
        ${S.error.hint ? `<div class="muted" style="margin-top:4px">${esc(S.error.hint)}</div>` : ""}
      </div>
      <div class="banner-actions">
        ${S.serverMode && S.status?.authenticated ? `<button class="btn" id="btnBannerRetry">${L("Retry Sync", "重新同步")}</button><button class="btn" id="btnBannerProbe">${L("Run Diagnostic", "診斷檢查")}</button>` : ""}
        ${S.serverMode && !S.status?.authenticated ? `<a class="btn yahoo" href="/auth/yahoo">${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>` : ""}
      </div>
    </div>`);
  }
  if (S.notice && !S.syncing) {
    parts.push(`<div class="banner ok"><div>✓ ${S.notice}</div></div>`);
  }
  if (S.data?.demo && !S.syncing) {
    parts.push(`<div class="banner">
      <div><b>DEMO DATA</b> – ${L("synthetic players and stats. Sign in with Yahoo to load your real leagues & teams.", "示範用模擬數據。請登入 Yahoo 以載入你的真實聯盟與球隊。")}</div>
      ${S.serverMode && !S.status?.authenticated ? `<div class="banner-actions"><a class="btn yahoo" href="/auth/yahoo">Y! ${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a></div>` : ""}
    </div>`);
  }
  const el = document.getElementById("banner");
  el.innerHTML = parts.join("");
  const retryBtn = document.getElementById("btnBannerRetry");
  if (retryBtn) retryBtn.onclick = () => syncLive();
  const probeBtn = document.getElementById("btnBannerProbe");
  if (probeBtn) probeBtn.onclick = () => { S.tab = "setup"; location.hash = "setup"; runProbe(); };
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
    v.innerHTML = `<div class="card"><span class="spinner"></span> ${L("Loading your Yahoo leagues…", "正在載入你的 Yahoo 聯盟…")}</div>`;
    return;
  }
  if (!d) {
    v.innerHTML = vSetup();
    bindSetupEvents();
    return;
  }

  v.innerHTML = { rank: vRank, team: vTeam, trades: vTrades, waiver: vWaiver, articles: vArticles, setup: vSetup }[S.tab]();
  if (S.tab === "team") {
    const s = document.getElementById("teamsel");
    if (s) s.onchange = () => { S.team = s.value; render(); };
  }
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
        ${st ? `<div><b>${L("Yahoo OAuth credentials (.env)", "Yahoo OAuth 金鑰 (.env)")}:</b> ${st.configured ? `<span style="color:var(--good)">✓ ${L("Configured", "已設定")}</span>` : `<span style="color:var(--bad)">✗ ${L("Missing YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET", "尚未設定 YAHOO_CLIENT_ID / YAHOO_CLIENT_SECRET")}</span>`}</div>
        <div><b>${L("Callback Redirect URI", "回呼網址 (Redirect URI)")}:</b> <code>${esc(st.redirectUri)}</code></div>` : ""}
        ${d ? `<div><b>${L("Current data", "目前數據")}:</b> ${esc(d.source)} · ${esc(d.generated_hkt)} · ${d.leagues.length} ${L("league(s)", "個聯盟")}</div>` : ""}
      </div>
      <div class="row">
        ${S.serverMode ? (st?.authenticated
          ? `<button class="btn primary" id="btnSetupSync" ${S.syncing ? "disabled" : ""}>↻ ${L("Sync Yahoo Teams", "同步 Yahoo 球隊")}</button>
             <button class="btn" id="btnSetupProbe" ${S.probing ? "disabled" : ""}>${S.probing ? `<span class="spinner"></span> ` : "🔍 "}${L("Run Yahoo Probe", "測試 Yahoo API")}</button>
             <button class="btn ghost" id="btnSetupLogout">${L("Sign out", "登出")}</button>`
          : `<a class="btn yahoo" href="/auth/yahoo">Y! ${L("Sign in with Yahoo", "使用 Yahoo 登入")}</a>`) : ""}
      </div>
    </div>
    ${d?.feed_errors?.length ? `<div class="muted" style="margin-top:8px">${L("Unreachable RSS feeds", "無法讀取的新聞來源")}: ${esc(d.feed_errors.join(" | "))}</div>` : ""}
  </div>

  ${S.probeResult ? `<div class="card"><h3>${L("Yahoo API Diagnostic Probe", "Yahoo API 診斷結果")}</h3><pre>${esc(JSON.stringify(S.probeResult, null, 2))}</pre></div>` : ""}

  <div class="card">
    <h3>${L("Yahoo Developer App setup checklist", "Yahoo 開發者 App 設定步驟")}</h3>
    <ol>
      <li>${L("Open", "前往")} <a href="https://developer.yahoo.com/apps/" target="_blank" rel="noopener">developer.yahoo.com/apps</a> → ${L("Create / edit your Confidential Client app with permission", "建立或編輯 Confidential Client 應用程式，勾選權限")} <b>Fantasy Sports → Read</b>.</li>
      <li>${L("Set the app's Redirect URI to match", "將 Redirect URI 設定為完全一致")}: <code>${esc(st?.redirectUri || "https://your-domain/callback")}</code></li>
      <li>${L("Copy", "複製")} <code>.env.example</code> → <code>.env</code> ${L("and fill in", "並填入")} <code>YAHOO_CLIENT_ID</code>, <code>YAHOO_CLIENT_SECRET</code>, <code>REDIRECT_URI</code>.</li>
      <li>${L("Run", "執行")} <code>npm start</code> ${L("and click", "並點擊")} <b>Sign in with Yahoo</b>.</li>
    </ol>
  </div>

  ${S.serverMode ? `<div class="card">
    <h3>${L("Manual League JSON Import (optional)", "手動匯入聯盟 JSON（選用）")}</h3>
    <p class="muted">${L("Paste a leagues JSON array (matching data/import/leagues.example.json) to analyze immediately without Yahoo API access.", "如暫時未能存取 Yahoo API，可貼上符合 data/import/leagues.example.json 格式的 JSON 立即分析。")}</p>
    <textarea id="importJson" class="importbox" placeholder='[{"league_key":"...","name":"My League","categories":[...],"teams":[...],"free_agents":[...]}]'></textarea>
    <button class="btn" id="btnImport">${L("Analyze Imported JSON", "分析匯入數據")}</button>
  </div>` : ""}`;
}

function bindSetupEvents() {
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

load();
