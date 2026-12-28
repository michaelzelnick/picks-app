// Picks: phone web app for the NBA and NFL paper-trading models.
// Display only. It reads app/app_data.json, which the GitHub autolog job rebuilds on the
// private repo's data branch using the same grading code as the Streamlit app.
"use strict";

const DEFAULT_REPO = "michaelzelnick/sports-models";
const DATA_PATH = "app/app_data.json";
const PUBLIC_URL = "https://raw.githubusercontent.com/michaelzelnick/picks-app/data/app_data.json";  // friends' copy (no key)
const ALERTS_URL = "https://picks-alerts.skimipicks.workers.dev";   // the Cloudflare helper's address (filled in once it exists)
const VAPID_PUBLIC = "BAAeekGsVyuuWSuBGneusgDmmwRsGIY7E35KIcOkHFmsfSHL5lodj-vPugp6DHbYHWJTdGKHfQSq9R5q9svplng";
const isAdmin = () => !!localStorage.getItem(NS + "token");
const BREAK_EVEN = 0.524;
const MIN_SIMILAR = 30;
const EDGE_BUCKETS = [[0, 4, "edges under 4 pts"], [4, 6, "4-6 pt edges"], [6, 999, "6+ pt edges"]];
const SECTIONS = { NBA: ["Picks", "Record", "Early lines", "Results"], NFL: ["Picks", "Record", "Early lines", "Results"] };
const CHECKPOINTS = { NBA: ["games", 300, "Next review"], NFL: ["weeks", 18, "Full review after the season"] };
const RESULT = { win: "✅ WIN", loss: "❌ LOSS", push: "➖ PUSH", upcoming: "🕒 Upcoming", live: "🔴 Live" };

let DATA = null;
// Sections only the test copy shows (Michael checks them there before anyone else sees them).
const DEV_SECTIONS = { NBA: ["+EV", "Points", "Shadow"], NFL: ["+EV", "Anytime TD"] };
const CLAUDE_SPORTS = { nba: "NBA", nfl: "NFL", cfb: "College FB", cbb: "College BB", nhl: "NHL" };
// Pills on the dev-only Claude tab: All, NBA, NFL, plus any other sport Claude has bet.
const claudePills = () => ["All", "NBA", "NFL", ...Object.keys(CLAUDE_SPORTS).filter((k) => !["nba", "nfl"].includes(k) &&
  (CLAUDE?.picks || []).some((x) => x.sport === k || (x.legs || []).some((l) => l.sport === k))).map((k) => CLAUDE_SPORTS[k])];
// Claude's own paper picks (made by a daily scheduled Claude session, saved on picks-app branch claude/picks).
const CLAUDE_URL = "https://raw.githubusercontent.com/michaelzelnick/picks-app/refs/heads/claude/picks/claude_picks.json";
let CLAUDE = null;
const CLAUDE_BANKROLL = 100;   // paper bankroll in units (1u = 1% of the starting roll)
// The test copy at /picks-app/dev/ keeps its own saved settings, so it can't disturb the real app.
const DEV = location.pathname.includes("/dev/");
const NS = DEV ? "dev:" : "";
const state = { tab: "NBA", view: { NBA: "Picks", NFL: "Picks" } };

// ---------- Small helpers ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const GRADED = new Set(["win", "loss", "push"]);
const OPEN = new Set(["upcoming", "live"]);
const graded = (p) => p.filter((x) => GRADED.has(x.status));
const sgn = (v, d = 2) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
const pct0 = (v) => (v == null ? "" : Math.round(v * 100) + "%");

function wl(items) {
  let w = 0, l = 0, p = 0;
  for (const x of items) { if (x.status === "win") w++; else if (x.status === "loss") l++; else if (x.status === "push") p++; }
  return [w, l, p];
}
function rec(items) { const [w, l, p] = wl(items); return w + l + p ? `${w}–${l}` + (p ? `–${p}` : "") : "—"; }
function pct(items) { const [w, l] = wl(items); return w + l ? ((100 * w) / (w + l)).toFixed(1) + "%" : "no picks yet"; }

function errors(games, market) {
  const g = games.filter((x) => x.market === market);
  if (!g.length) return null;
  const me = g.reduce((a, x) => a + x.model_err, 0) / g.length, be = g.reduce((a, x) => a + x.book_err, 0) / g.length;
  return { n: g.length, model: me, book: be, gap: me - be };
}

function gapSeries(games, market) {
  const by = new Map();
  for (const x of games.filter((x) => x.market === market)) {
    const d = by.get(x.date) || [0, 0, 0];
    d[0] += x.model_err; d[1] += x.book_err; d[2]++; by.set(x.date, d);
  }
  const days = [...by.keys()].sort(); let m = 0, b = 0, n = 0;
  return days.map((d) => { const v = by.get(d); m += v[0]; b += v[1]; n += v[2]; return [d, (m - b) / n]; });
}

function moveSummary(rows, key) {
  const m = rows.map((x) => x[key]).filter((v) => v != null);
  if (!m.length) return null;
  return { n: m.length, avg: m.reduce((a, v) => a + v, 0) / m.length, toward: m.filter((v) => v > 0).length,
           away: m.filter((v) => v < 0).length, flat: m.filter((v) => v === 0).length };
}

function nyNow() {   // today's date in Eastern time, as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
}
function parseLocal(s) { // "2026-12-17 21:00" (Eastern, as logged) -> parts for display
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T]?(\d\d)?:?(\d\d)?/.exec(String(s || ""));
  if (!m) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, h: m[4] != null ? +m[4] : null, min: m[5] != null ? +m[5] : 0,
           dow: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
           mon: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) };
}
function clock(t) { const h = t.h % 12 || 12; return `${h}:${String(t.min).padStart(2, "0")} ${t.h < 12 ? "AM" : "PM"}`; }
function startText(x) {
  const t = parseLocal(x.tip);
  if (t && t.h != null) return t.date === nyNow() ? clock(t) : `${t.dow} ${clock(t)}`;
  const d = parseLocal(x.date);
  return d ? `${d.dow} ${d.mon}` : "";
}
const md = (d) => String(d).slice(5, 10).replace("-", "/");
const when = (x) => String(x.date) + " " + (/^\d{4}/.test(x.tip || "") ? x.tip : "");

function table(rows, cls = "") {
  if (!rows.length) return `<p class="muted small">Nothing here yet.</p>`;
  const cols = Object.keys(rows[0]);
  return `<div class="tbl ${cls}"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${cols.map((c) => {
      const v = r[c]; const k = /WIN/.test(v) ? "win" : /LOSS/.test(v) ? "loss" : "";
      return `<td class="${k}">${esc(v)}</td>`; }).join("")}</tr>`).join("") + `</tbody></table></div>`;
}
const tile = (k, v, d = "") => `<div class="tile"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="d">${esc(d)}</div></div>`;
const note = (t) => `<p class="note">${t}</p>`;

// Line chart of the error gap over time (blue solid = spreads, orange dashed = totals).
function chart(series, labels = ["Spread", "Total"]) {
  const W = 340, H = 170, P = { l: 34, r: 8, t: 10, b: 20 };
  const all = series.flat(); if (!all.length) return `<p class="muted small">No graded games yet.</p>`;
  const dates = [...new Set(all.map((p) => p[0]))].sort();
  const ys = all.map((p) => p[1]);
  let lo = Math.min(0, ...ys), hi = Math.max(0, ...ys); const pad = (hi - lo) * 0.1 || 0.5; lo -= pad; hi += pad;
  const X = (d) => P.l + (dates.length < 2 ? 0 : (dates.indexOf(d) / (dates.length - 1)) * (W - P.l - P.r));
  const Y = (v) => P.t + ((hi - v) / (hi - lo)) * (H - P.t - P.b);
  const colors = ["#4CC2FF", "#FFA94D"], dash = ["", "6 4"];
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Error gap over time">`;
  const step = (hi - lo) > 3 ? 1 : 0.5;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    s += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? "#5A6474" : "#262C36"}" stroke-width="1"/>` +
         `<text x="${P.l - 5}" y="${Y(v) + 3}" fill="#9AA4B2" font-size="9" text-anchor="end">${v > 0 ? "+" : ""}${v}</text>`;
  }
  s += `<text x="${P.l}" y="${H - 5}" fill="#9AA4B2" font-size="9">${md(dates[0])}</text>` +
       `<text x="${W - P.r}" y="${H - 5}" fill="#9AA4B2" font-size="9" text-anchor="end">${md(dates[dates.length - 1])}</text>`;
  series.forEach((ser, i) => {
    if (!ser.length) return;
    s += `<polyline fill="none" stroke="${colors[i]}" stroke-width="2.2" stroke-dasharray="${dash[i]}" stroke-linejoin="round" ` +
         `vector-effect="non-scaling-stroke" points="${ser.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ")}"/>`;
  });
  s += `</svg><div class="legend"><span><i style="background:#4CC2FF"></i>${labels[0]} (solid)</span><span><i class="dash"></i>${labels[1]} (dashed)</span></div>`;
  return s;
}

// ---------- Verdicts (same rules as the Streamlit cards) ----------
function verdict(x, done) {
  const e = x.edge; if (e == null) return "";
  const [lo, hi, name] = EDGE_BUCKETS.find((b) => b[0] <= e && e < b[1]);
  const same = done.filter((g) => g.market === x.market && g.edge != null && lo <= g.edge && g.edge < hi);
  const [w, l] = wl(same); const n = w + l; const rate = n ? w / n : null;
  const hist = `${x.market} picks with ${name} so far: ${rec(same)}` + (n ? ` (${Math.round(rate * 100)}%)` : "");
  let head, why;
  if (x.big) { head = "🔎 Check the news first"; why = "The model is far from the books. That usually means the books know something the model doesn't, like an injury, a QB change or weather."; }
  else if (x.uncertain) { head = "⏳ Wait for injury news"; why = "Questionable players could swing this pick 2+ points."; }
  else if (n < MIN_SIMILAR) { head = "🤷 Too early to tell"; why = `Fewer than ${MIN_SIMILAR} graded picks like this, so the record can't say much yet.`; }
  else if (rate >= BREAK_EVEN) { head = "👍 Fits what's been working"; why = `Picks like this have won ${Math.round(rate * 100)}%, above the 52.4% break-even. Still a small sample.`; }
  else { head = "👎 Picks like this have been losing"; why = `They've won ${Math.round(rate * 100)}%, below the 52.4% break-even.`; }
  return `<div class="verdict"><b>${head}</b><span>${esc(why)}</span><span class="hist">${esc(hist)}</span></div>`;
}

function edgeBanner(sport, games, done) {
  const parts = [], ready = [];
  for (const m of ["Spread", "Total"]) {
    const e = errors(games, m); const [w, l] = wl(done.filter((x) => x.market === m));
    if (e) { parts.push(`${m.toLowerCase()}s ${sgn(e.gap)}`); if (e.gap <= 0.3 && w + l >= 150 && w / (w + l) >= 0.54) ready.push(m.toLowerCase()); }
  }
  if (ready.length) return `<div class="banner ok">✅ <b>${sport} ${ready.join(" and ")} meet the checkpoints</b> in your status file (error gap within 0.3, 150+ picks at 54%+). Small amounts only.</div>`;
  return `<div class="banner">🧪 <b>Is any of this a smart bet? Not proven yet.</b> Error gap vs the books: ${parts.join(", ") || "no graded games yet"} (needs +0.30 or lower), and ${done.length} graded picks (needs 150+ winning 54%+). Treat these as paper picks. The line on each card says how picks like it have done.</div>`;
}

function pickCards(items, done, sport, finished = false) {
  if (!items.length) return `<p class="muted">No open picks right now.</p>`;
  return `<div class="cards">` + items.map((x) => {
    const s = sport ? scoreFor(sport, x) : null;
    const res = finished ? (GRADED.has(x.status) ? x.status : resultFrom(x, s)) : null;
    const i = String(x.pick).indexOf(" ("); const pick = i < 0 ? x.pick : x.pick.slice(0, i);
    const price = i < 0 ? "" : x.pick.slice(i + 2).replace(/\)$/, "");
    const chips = [x.market, ...(x.edge != null ? [`Edge ${x.edge.toFixed(1)}`] : [])].map((c) => `<span class="chip">${esc(c)}</span>`).join("") +
      (x.big ? `<span class="chip big">🚩 Big disagreement</span>` : "") + (x.uncertain ? `<span class="chip unc">⚠️ Uncertain</span>` : "");
    const pctHtml = x.cover != null ? `<div class="card-pct">${pct0(x.cover)}<span>model's %</span></div>` : "";
    const bar = x.cover != null ? `<div class="bar"><div style="width:${pct0(x.cover)}"></div></div>` : "";
    const badge = finished ? (res === "win" ? `<span class="res win">✅ WON</span>` : res === "loss" ? `<span class="res loss">❌ LOST</span>` : `<span class="res">➖ PUSH</span>`)
      : s && s.state === "in" ? `<span class="live">● Live</span>` : x.status === "live" ? `<span class="live">● Live</span>` : `<span>Upcoming</span>`;
    return `<div class="card ${finished ? "done " + (res || "") : ""}"><div class="card-top"><span>${esc(x.matchup)} · ${esc(startText(x))}</span>` + badge + `</div>` + scoreLine(s) +
      `<div class="card-mid"><div><div class="card-pick">${esc(pick)}</div>${price ? `<div class="card-price">${esc(price)}</div>` : ""}</div>${pctHtml}</div>` +
      (finished ? `<div class="chips">${chips}</div></div>` : `${bar}<div class="chips">${chips}</div>${verdict(x, done)}</div>`);
  }).join("") + `</div>`;
}

// ---------- Sections ----------
// ---------- Live scores (straight from ESPN, refreshed every 15 seconds while games are on) ----------
const ESPN = { NBA: "basketball/nba", NFL: "football/nfl" };
const ESPN_ABBR = { NBA: { GS: "GSW", NY: "NYK", NO: "NOP", SA: "SAS", UTAH: "UTA", WSH: "WAS" }, NFL: { WSH: "WAS", LAR: "LA" } };
const SCORES = { NBA: {}, NFL: {} };
let scoresAt = 0;

function ymd(d) { return d.replace(/-/g, ""); }
function teamsOf(matchup) { const m = /^(\w+) @ (\w+)/.exec(matchup); return m ? [m[1], m[2]] : [null, null]; }

async function loadScores() {
  const today = nyNow(), y = new Date(Date.parse(today + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  const jobs = [];
  for (const sport of ["NBA", "NFL"]) {
    const urls = sport === "NBA" ? [`?dates=${ymd(y)}`, `?dates=${ymd(today)}`] : [""];   // NFL: the current week
    for (const q of urls) jobs.push(fetch(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[sport]}/scoreboard${q}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
        for (const e of (j && j.events) || []) {
          const c = e.competitions[0], st = e.status.type, side = {};
          for (const t of c.competitors) { const a = ESPN_ABBR[sport][t.team.abbreviation] || t.team.abbreviation; side[t.homeAway] = { team: a, score: +t.score || 0 }; }
          if (!side.home || !side.away) continue;
          SCORES[sport][`${side.away.team}@${side.home.team}`] = { state: st.state, detail: st.shortDetail || "", away: side.away, home: side.home };
        }
      }));
  }
  await Promise.all(jobs);
  scoresAt = Date.now();
}

function scoreFor(sport, x) { const [a, h] = teamsOf(x.matchup); return a ? SCORES[sport][`${a}@${h}`] : null; }

// Win/lose from a score: right now (live) or final (before the GitHub job has graded it).
function resultFrom(x, s) {
  if (!s || s.state === "pre") return null;
  const pick = String(x.pick).split(" (")[0].trim();
  let d;
  const tot = /^(OVER|UNDER) ([\d.]+)/i.exec(pick);
  if (tot) { const sum = s.away.score + s.home.score; d = (sum - +tot[2]) * (tot[1].toUpperCase() === "OVER" ? 1 : -1); }
  else {
    const m = /^(\w+) ([+-][\d.]+|PK|EVEN)/i.exec(pick); if (!m) return null;
    const mine = m[1] === s.home.team ? s.home : m[1] === s.away.team ? s.away : null; if (!mine) return null;
    const other = mine === s.home ? s.away : s.home; const line = /^[+-]/.test(m[2]) ? +m[2] : 0;
    d = mine.score + line - other.score;
  }
  return d > 0 ? "win" : d < 0 ? "loss" : "push";
}

function scoreLine(s) {
  if (!s || s.state === "pre") return "";
  const txt = `${s.away.team} ${s.away.score} · ${s.home.team} ${s.home.score}`;
  return `<div class="card-score"><b>${esc(txt)}</b><span>${s.state === "post" ? "Final" : esc(s.detail)}</span></div>`;
}

function picksView(sport, b) {
  const all = [...b.picks].sort((a, c) => (when(a) < when(c) ? -1 : 1));
  const done = graded(b.picks);
  // Finished tonight: graded picks (or games ESPN says are final) from today's slate, or from last night's late games.
  const recentCut = Date.now() - 14 * 3600e3;
  const finishedRecently = (x) => { const s = scoreFor(sport, x); return s && s.state === "post"; };
  const open = all.filter((x) => OPEN.has(x.status) && !finishedRecently(x));
  const ended = all.filter((x) => (GRADED.has(x.status) || (OPEN.has(x.status) && finishedRecently(x))) && scoreFor(sport, x) &&
    scoreFor(sport, x).state === "post" && (Date.parse(String(x.tip || x.date).replace(" ", "T")) || 0) > recentCut - 6 * 3600e3);
  let h = `<h2>Open picks (${open.length})</h2>`;
  if (open.length) h += edgeBanner(sport, b.games, done);
  h += pickCards(open, done, sport);
  if (ended.length) {
    const [w, l] = wl(ended.map((x) => ({ status: GRADED.has(x.status) ? x.status : resultFrom(x, scoreFor(sport, x)) })));
    h += `<h2>Finished tonight (${w}–${l})</h2>` + pickCards(ended, done, sport, true);
  }
  if (open.some((x) => x.uncertain)) h += note("⚠️ Uncertain = questionable players could move this pick 2+ points.");
  if (open.some((x) => x.big)) {
    const big = done.filter((x) => x.big);
    h += note(`🚩 Big disagreement = the model and the books are ${DATA.big_edge}+ pts apart. The books often know something the model doesn't, like injury news. Picks this big so far: spreads ${rec(big.filter((x) => x.market === "Spread"))}, totals ${rec(big.filter((x) => x.market === "Total"))}.`);
  }
  if (open.length) h += note("<b>Model's %</b> = the model's own chance the pick wins, based on how far off its predictions usually are. It assumes the model is as sharp as the books, which it isn't yet, so the real chance is lower. The Record section checks whether it holds up.");
  if (b.proj.length) {
    h += `<h2>Projected scores (${b.proj.length})</h2>` + table([...b.proj].sort((a, c) => (when(a) < when(c) ? -1 : 1)).map((x) => ({
      Game: x.matchup, "Projected score": x.proj, "Model spread": x.model_spread, "Book spread": x.book_spread,
      "Model total": x.model_total, "Book total": x.book_total, Status: x.started ? "🔴 Live" : "🕒 Upcoming" })));
    h += note("The model's margin and total split into a final score for each team. Typical miss is about 11 pts in the NBA and 10 in the NFL.");
  }
  if (b.last_log) {
    const nl = b.last_log.indexOf("\n"); const first = b.last_log.slice(0, nl).replace("LOGGED ", ""); const body = b.last_log.slice(nl + 1);
    const k = body.indexOf("PICKS SUMMARY");
    h += `<details><summary>Last log output · ${esc(first)}</summary>${k >= 0 ? `<pre>${esc(body.slice(k).trim())}</pre>` : ""}<pre>${esc(body.trim())}</pre></details>`;
  }
  return h;
}

function recordView(sport, b) {
  const done = graded(b.picks); const games = b.games;
  let h = `<h2>${sport} record</h2><div class="tiles">` + tile("Overall record", rec(done), pct(done));
  for (const m of ["Spread", "Total"]) { const it = done.filter((x) => x.market === m); h += tile(`${m} picks`, rec(it), pct(it)); }
  for (const m of ["Spread", "Total"]) {
    const e = errors(games, m);
    h += e ? tile(`${m} error gap`, sgn(e.gap), `${e.model.toFixed(2)} vs books ${e.book.toFixed(2)} · ${e.n} games`) : tile(`${m} error gap`, "—", "no games yet");
  }
  h += `</div>` + note("Error gap = how many points further off the model is than the books on average. Lower is better; 0 = as accurate as the books. Break-even on picks is 52.4%.");
  if (sport === "NBA") {
    const c = done.filter((x) => !x.uncertain), u = done.filter((x) => x.uncertain);
    h += `<p class="small"><b>Clean picks</b> ${rec(c)} (${pct(c)}) · <b>Uncertain picks</b> ${rec(u)} (${pct(u)})</p>`;
  }
  h += `<h2>Error gap over time</h2><div class="panel">${chart([gapSeries(games, "Spread"), gapSeries(games, "Total")])}</div>`;

  const key = sport === "NBA" ? "date" : "week";
  const groups = [...new Set(b.picks.map((x) => x[key]).filter((v) => v != null))].sort((a, c) => (a < c ? 1 : -1));
  h += `<h2>${sport === "NBA" ? "Night by night" : "Week by week"}</h2>` + table(groups.map((g) => {
    const sp = b.picks.filter((x) => x[key] === g && x.market === "Spread"), to = b.picks.filter((x) => x[key] === g && x.market === "Total");
    const d = parseLocal(g);
    return { [sport === "NBA" ? "Night" : "Week"]: sport === "NBA" ? `${d.dow} ${d.mon}` : `Week ${g}`,
             Spreads: rec(sp), Totals: rec(to), Overall: rec([...sp, ...to]), Open: [...sp, ...to].filter((x) => OPEN.has(x.status)).length || "" };
  }));

  const rows = [];
  for (const m of ["Spread", "Total"]) for (const [lo, hi, name] of [[0, 4, "under 4 pts"], [4, 6, "4–6 pts"], [6, 999, "6+ pts"]]) {
    const it = done.filter((x) => x.market === m && x.edge != null && lo <= x.edge && x.edge < hi);
    if (it.length) rows.push({ Market: m, Edge: name, Record: rec(it), "Win %": pct(it) });
  }
  h += `<h2>By edge size</h2>` + table(rows) + note("If bigger edges are real, they should win more often. Small groups swing a lot.");

  const cal = [];
  for (const [lo, hi, name] of [[0.5, 0.55, "50–55%"], [0.55, 0.6, "55–60%"], [0.6, 0.65, "60–65%"], [0.65, 1.01, "65%+"]]) {
    const it = done.filter((x) => x.cover != null && lo <= x.cover && x.cover < hi);
    if (it.length) cal.push({ "Model said": name, "Model's avg %": pct0(it.reduce((a, x) => a + x.cover, 0) / it.length), "Actually won": pct(it), Record: rec(it) });
  }
  const n = done.filter((x) => x.cover != null && x.status !== "push").length;
  h += `<h2>Does the model's % hold up?</h2>` + table(cal) + note(`If the model's % is honest, the last two columns should roughly match. Needs ~150 picks before this means much (${n} so far).`);

  const months = [...new Set([...done, ...games].map((x) => String(x.date).slice(0, 7)).filter((s) => /^\d{4}/.test(s)))].sort().reverse();
  h += `<h2>Month by month</h2>` + table(months.map((mo) => {
    const p = done.filter((x) => String(x.date).startsWith(mo)), g = games.filter((x) => String(x.date).startsWith(mo));
    const r = { Month: parseLocal(mo + "-01").mon.split(" ")[0] + " " + mo.slice(0, 4), Spreads: rec(p.filter((x) => x.market === "Spread")), Totals: rec(p.filter((x) => x.market === "Total")) };
    for (const m of ["Spread", "Total"]) { const e = errors(g, m); r[`${m} gap`] = e ? `${sgn(e.gap)} (${e.n} g)` : ""; }
    return r;
  })) + note("Books know the least early in the season, so if the model has an edge it may show up there first.");
  return h;
}

function earlyView(sport, b) {
  const early = b.early, moves = b.moves;
  let h = `<h2>Early lines</h2><p class="small muted">Every game's <b>first</b> logged pick, graded at the line you'd have gotten then, and how the line moved from there to <b>DraftKings' closing line</b>. Lines moving <i>toward</i> the pick is the best early sign of a real edge.</p><div class="tiles">`;
  for (const m of ["Spread", "Total"]) { const it = early.filter((x) => x.market === m && GRADED.has(x.status)); h += tile(`Early ${m.toLowerCase()} picks`, rec(it), pct(it)); }
  const moved = early.filter((x) => x.move != null);
  if (moved.length) {
    const avg = moved.reduce((a, x) => a + x.move, 0) / moved.length;
    h += tile("Line movement", `${sgn(avg)} pts`, `${moved.filter((x) => x.move > 0).length} of ${moved.length} moved toward the pick`);
  } else h += tile("Line movement", "—", "no moves yet");
  h += `</div>`;
  h += `<details><summary>Game by game (newest 60)</summary>` + table([...early].sort((a, c) => (a.date < c.date ? 1 : -1)).slice(0, 60).map((x) => {
    let mv = x.move == null ? "" : `${sgn(x.move, 1)} ` + (x.move > 0 ? "⬆️ toward" : x.move < 0 ? "⬇️ away" : "· none");
    if (x.move != null && x.move_to === "last log") mv += " (to last log)";
    return { Date: md(x.date), Game: x.matchup, "First pick": x.first_pick, "Open (DK)": x.dk_open ?? "", "First line": x.first_line,
             "Close (DK)": x.dk_close ?? "", Move: mv, Result: RESULT[x.status] || x.status };
  })) + `</details>`;

  h += `<h2>All games: does the line move toward the model?</h2><p class="small muted">Every finished game the model logged, <b>pick or not</b>. If the model knows something the market doesn't yet, lines should drift its way more often than not.</p>`;
  for (const m of ["Spread", "Total"]) {
    const rows = moves.filter((x) => x.market === m);
    const t = (label, r, key) => { const s = moveSummary(r, key); return s ? tile(label, `${sgn(s.avg)} pts`, `${s.toward} toward · ${s.away} away · ${s.flat} no move (${s.n})`) : tile(label, "—", "no games yet"); };
    h += `<h3 style="margin-top:12px">${m}s</h3><div class="tiles">` + t("First log → close", rows, "from_first") + t("DK open → close", rows, "from_open") +
         t("Non-pick games (first log → close)", rows.filter((x) => !x.pick), "from_first") + `</div>`;
  }
  const out = [];
  for (const m of ["Spread", "Total"]) for (const [lo, hi, name] of [[0, 1, "under 1 pt"], [1, 2, "1–2 pts"], [2, 4, "2–4 pts"], [4, 999, "4+ pts"]]) {
    const s = moveSummary(moves.filter((x) => x.market === m && lo <= x.gap_first && x.gap_first < hi), "from_first");
    if (s) out.push({ Market: m, "Model vs line": name, Games: s.n, "Avg move toward model": sgn(s.avg), "Toward / away / none": `${s.toward} / ${s.away} / ${s.flat}` });
  }
  if (out.length) h += `<h3 style="margin-top:14px">By how far apart the model and the line were</h3>` + table(out);
  h += note("Positive = the line moved toward the model's number (good sign). <b>First log → close</b> is the honest one: it only uses what the model knew when it ran. <b>Open → close</b> flatters the model, because injury news that moved the line was often already in the model's number too.");
  return h;
}

function resultsView(sport, b) {
  const done = graded(b.picks).sort((a, c) => (when(a) < when(c) ? 1 : -1));
  return `<h2>Graded picks (${done.length})</h2>` + table(done.slice(0, 120).map((x) => ({
    Date: md(x.date), Game: x.matchup, Market: x.market, Pick: x.pick + (x.uncertain ? "  ⚠️" : ""), Result: RESULT[x.status] })));
}

function tdView(sport, b) {
  const td = b.td;
  let h = `<div class="banner warn">🧪 <b>Testing only.</b> This checks whether our TD model beats DraftKings' anytime TD prices. It isn't proven yet, and DK takes a big cut on these bets, so don't bet them.</div>`;
  if (!td) return h + `<p class="muted">Nothing logged yet. DraftKings' anytime TD prices are logged automatically before each NFL game day.</p>`;
  const price = (v) => (v > 0 ? "+" : "") + v;
  h += `<h2>This week (${td.week.length} players)</h2>` + table(td.week.map((r) => ({ Player: r.player, Team: r.team || "", Game: r.game, DK: price(r.dk),
    "DK %": pct0(r.book_pct), "Model %": pct0(r.model_pct), Gap: r.gap == null ? "" : sgn(r.gap * 100, 0) })));
  h += note("<b>DK %</b> = the chance DraftKings' price implies (it includes DK's cut, so it runs high). <b>Gap</b> = model % minus DK %, in points. Big gaps deserve suspicion: DK may know about an injury or role change.");
  h += `<h2>Scorecard</h2>`;
  if (!td.score) return h + `<p class="muted small">No finished games yet.</p>`;
  const s = td.score;
  h += `<div class="tiles">` + tile("Players graded", s.players, `${s.games} games`) + tile("Model accuracy", s.model_ll.toFixed(3), "lower is better") +
       tile("DK accuracy", s.dk_ll.toFixed(3), "cut removed") + tile("Scored", pct0(s.scored), `DK said ${pct0(s.dk_said)}`) + `</div>`;
  h += table(td.groups.map((g) => ({ Group: g.group, Players: g.players, "Model %": pct0(g.model_pct), "DK %": pct0(g.book_pct),
    "Actually scored": pct0(g.scored), "$10 on each": (g.profit10 >= 0 ? "+$" : "−$") + Math.abs(Math.round(g.profit10)) })));
  return h + note("The model needs to beat DK's accuracy over a few hundred players before this means anything. <b>$10 on each</b> is paper profit at DK's price.");
}

function mlbView() {
  return `<div class="panel hl" style="text-align:center;padding:36px 18px">
    <div style="font-size:3rem">⚾</div><h2 style="margin:8px 0 4px">Coming soon</h2>
    <p class="muted small">MLB picks are on the way for the 2027 season. The model is being built and tested on past seasons first, and it only goes live once it holds up against the books.</p></div>`;
}

function pointsView(sport, b) {
  const pts = b.points;
  let h = `<div class="banner warn">🧪 <b>Testing only.</b> DraftKings' player points lines next to what players actually scored. There's no model here yet, so these aren't picks. It's a record to see where the lines tend to miss.</div>`;
  if (!pts) return h + `<p class="muted">Nothing logged yet. Lines are saved about an hour before each NBA game.</p>`;
  const price = (v) => (v == null ? "" : (v > 0 ? "+" : "") + v);
  h += `<h2>Tonight (${pts.tonight.length} players)</h2>` + table(pts.tonight.map((r) => ({ Time: startText({ tip: r.tip, date: r.tip }), Player: r.player, Game: r.game,
    Line: r.line, Over: price(r.over_price), Under: price(r.under_price), "DK over %": pct0(r.over_pct) })));
  h += note("<b>DK over %</b> = DraftKings' chance of the over with its cut removed.");
  h += `<h2>Scorecard</h2>`;
  const s = pts.score;
  if (!s) return h + `<p class="muted small">No finished games yet. Results fill in about 2 hours after tip.</p>`;
  const n = s.overs + s.unders;
  h += `<div class="tiles">` + tile("Lines graded", s.graded, `${s.games} games`) + tile("Went over", n ? pct0(s.overs / n) : "—", `DK said ${pct0(s.dk_over_pct)}`) +
       tile("Points vs line", sgn(s.avg_vs_line, 1), "average, + = scored more") + tile("Typical miss", s.avg_abs_miss.toFixed(1), "pts from the line") + `</div>`;
  h += note(`Overs ${s.overs}, unders ${s.unders}, pushes ${s.pushes}. Left out: ${s.voids} didn't play, ${s.no_match} name not matched.`);
  const cal = pts.calibration || [], strat = pts.strategies || [];
  h += `<h3 style="margin-top:14px">Does DK's % hold up?</h3>`;
  h += cal.length ? table(cal.map((x) => ({ "DK's over %": x.group, Lines: x.n, "DK said": pct0(x.dk_said), "Went over": pct0(x.went_over) })))
    : `<p class="muted small">Fills in at the next data update.</p>`;
  h += note("Lines grouped by how likely DK says the over is. If one group keeps going over (or under) more than DK said, over a few hundred lines, DK is mispricing that kind of line.");
  h += `<h3 style="margin-top:14px">Simple bets at DK's real prices</h3>`;
  h += strat.length ? table(strat.map((x) => ({ Strategy: x.name, Record: `${x.wins}–${x.losses}`,
      "$10 each": (x.profit10 >= 0 ? "+$" : "−$") + Math.abs(x.profit10).toFixed(0),
      "Return": sgn(x.roi * 100, 1) + "%" + (x.roi_range != null ? ` ± ${(x.roi_range * 100).toFixed(0)}%` : "") })))
    : `<p class="muted small">Fills in at the next data update.</p>`;
  h += note("Paper only. The ± range is how much luck could explain. If the range still crosses 0% (for example −4% ± 9%), there's no proof of an edge yet. A real edge needs the whole range above 0%.");
  h += `<details><summary>Recent results (newest 80)</summary>` + table(pts.recent.map((r) => ({ Date: md(r.date), Player: r.player, Game: r.game,
    Line: r.line, Scored: r.points ?? "", Result: r.result === "over" ? "⬆️ Over" : r.result === "under" ? "⬇️ Under" : "➖ Push" }))) + `</details>`;
  return h;
}

// ---------- Shadow model (paper only, dev only) ----------
// A test version of the NBA model built from which players play and their minutes. It logs right after
// every live log, on the same lines and injury news, so the two can be compared game by game.
function shadowView(sport, b) {
  const sh = b.shadow;
  const by = (r, m) => (m == null || m === "" ? "" : m >= 0 ? `${r.home} by ${(+m).toFixed(1)}` : `${r.away} by ${(-m).toFixed(1)}`);
  let h = `<div class="banner warn">🧪 <b>Shadow model, paper only.</b> A new version of the NBA model that rates teams by which players are playing and how many minutes they get. In past seasons it missed by less than the live model (and still a bit more than the books). It runs next to the live model on the same lines and injury news. The live picks don't change. Don't bet these.</div>`;
  if (!sh) return h + `<p class="muted">Nothing logged yet. The shadow logs right after the live model's next log.</p>`;
  h += `<h2>Tonight</h2>` + table(sh.tonight.map((r) => ({ Time: startText(r), Game: r.game, Book: by(r, r.line),
    Shadow: by(r, r.shadow_margin), Live: by(r, r.live_margin), "Shadow pick": r.pick || "—",
    Total: r.total_line ?? "", "Shadow tot": r.shadow_total != null ? (+r.shadow_total).toFixed(1) : "", "Live tot": r.live_total != null ? (+r.live_total).toFixed(1) : "",
    "Total pick": r.total_pick || "—", [`Home win %`]: pct0(r.home_win_pct) })));
  h += note("<b>Book</b> is the line when the shadow logged. A pick needs a 3+ point gap on spreads or 4.5+ on totals, same as the live model.");
  h += `<h2>Shadow vs live vs book</h2>`;
  const s = sh.score;
  if (!s) return h + `<p class="muted small">No finished games yet. Results fill in after each game ends.</p>`;
  const cmp = (m) => `<div class="tiles">` + tile("Shadow miss", m.shadow_miss.toFixed(2), "avg pts") + tile("Live miss", m.live_miss.toFixed(2), "avg pts") +
    tile("Book miss", m.book_miss.toFixed(2), "avg pts") + tile("Shadow closer", `${m.shadow_closer} of ${m.n}`, "games vs live") + `</div>` +
    note(`Shadow picks: ${m.wins}–${m.losses}${m.wins + m.losses ? ` (${(100 * m.wins / (m.wins + m.losses)).toFixed(1)}%)` : ""}. Break-even is 52.4%.`);
  h += `<h3>Spreads (${s.spread.n} games)</h3>` + cmp(s.spread) + `<h3>Totals (${s.total.n} games)</h3>` + cmp(s.total);
  h += note("Lower miss is better. The shadow earns a place only if it keeps missing by less than the live model over a few hundred games (the backtest said about 0.15 pts less on spreads), and gets close to the book.");
  h += `<details><summary>Recent games (newest 60)</summary>` + table(sh.recent.map((r) => ({ Date: md(r.date), Game: r.game,
    Final: `${r.away_pts}–${r.home_pts}`, Book: by(r, r.line), Shadow: by(r, r.shadow_margin), Live: by(r, r.live_margin),
    "Shadow pick": r.pick || "—", Total: `${r.away_pts + r.home_pts} (line ${r.total_line ?? "?"})` }))) + `</details>`;
  return h;
}

// ---------- +EV paper log (dev only): DraftKings' price vs Pinnacle's fair price ----------
const evPrice = (v) => (v == null ? "" : (v > 0 ? "+" : "") + v);
const evPct = (v) => (v == null ? "—" : sgn(v * 100, 1) + "%");
const EV_NOTE = { bet: "Paper bet", "old price": "Skipped: old price", "too big": "Skipped: too good to be true" };
function plusEvView(sport, b) {
  const h = `<div class="banner warn">🧪 <b>Paper only.</b> This looks for bets where DraftKings pays more than the fair price, using Pinnacle (a sharp book) to work out what's fair. It has nothing to do with the model's picks. Most days there will be none.</div>`;
  return sport === "NBA" ? h + `<h2>🏀 Player points</h2>` + evPointsView(b.plus_ev_points) + `<h2 style="margin-top:30px">🏀 Game lines</h2>` + evGamesView(sport, b.plus_ev) : h + evGamesView(sport, b.plus_ev);
}
// Player points: both books' lines are saved once, shortly before tip, so there's no separate closing check.
function evPointsView(e) {
  if (!e) return `<p class="muted small">No player points compared with Pinnacle yet. They're checked shortly before each game.</p>`;
  const open = e.list.filter((r) => r.result === "upcoming" || r.result === "live"), done = e.list.filter((r) => !open.includes(r));
  const n = e.wins + e.losses;
  let h = `<h3>Open paper bets (${open.length})</h3>`;
  h += open.length ? table(open.map((r) => ({ Bet: r.bet, Edge: evPct(r.ev), DK: evPrice(r.dk), Fair: evPrice(r.fair), Game: r.game, When: r.result === "live" ? "Started" : startText({ tip: r.tip, date: r.tip }) })))
    : `<p class="muted small">None right now.</p>`;
  h += `<div class="tiles" style="margin-top:10px">` + tile("Record", n ? `${e.wins}–${e.losses}${e.pushes ? `–${e.pushes}` : ""}` : "—", n ? `fair price expects ${e.expected_wins.toFixed(1)} wins` : "no finished bets yet") +
    tile("Units", n ? sgn(e.units, 1) : "—", "paper profit, 1 unit each") + tile("Paper bets", e.bets, `from ${e.same_number} player lines`) +
    tile("Average edge", evPct(e.avg_ev), "when found") + `</div>`;
  h += note(`Pinnacle had lines on ${e.players} players so far, ${e.same_number} at the same number as DraftKings. Only those can be compared.${e.set_aside ? ` ${e.set_aside} set aside as old or too good to be true.` : ""}`);
  h += note("The record is mostly luck until there are thousands of bets.");
  h += `<details><summary>Best prices, ${esc(md(e.day))}</summary>` + table(e.best.map((r) => ({ Bet: r.bet, Edge: evPct(r.ev), DK: evPrice(r.dk), Fair: evPrice(r.fair), Game: r.game, Note: EV_NOTE[r.status] || "" }))) + `</details>`;
  if (done.length) h += `<details><summary>Finished paper bets (newest ${done.length})</summary>` + table(done.map((r) => ({ Date: md(r.tip), Bet: r.bet, Scored: r.points,
    Result: RESULT[r.result] || "Void", DK: evPrice(r.dk), Edge: evPct(r.ev), Units: r.units == null ? "" : sgn(r.units, 2), Game: r.game }))) + `</details>`;
  return h;
}
function evGamesView(sport, e) {
  const price = evPrice, ev = evPct;
  let h = "";
  if (!e) return h + `<p class="muted">No ${sport} prices checked yet. It checks once a day, within 3 hours of the first game.</p>`;
  const open = e.list.filter((r) => r.result === "upcoming" || r.result === "live"), done = e.list.filter((r) => GRADED.has(r.result));
  h += `<h2>Open paper bets (${open.length})</h2>`;
  h += open.length ? `<div class="cards">` + open.map((r) => `<div class="card"><div class="card-top"><span>${esc(r.game)}</span><span>${r.result === "live" ? RESULT.live : esc(startText({ tip: r.tip, date: r.tip }))}</span></div>` +
      `<div class="card-mid"><div><div class="card-pick">${esc(r.bet)}</div><div class="card-price">DraftKings ${price(r.dk)} · fair price ${price(r.fair)}</div></div>` +
      `<div class="card-pct">${ev(r.ev)}<span>edge when found</span></div></div>` +
      `<div class="chips"><span class="chip">Pinnacle ${price(r.pin)}</span><span class="chip">${r.close_ev == null ? "Closing check: not yet" : `At the close: ${ev(r.close_ev)}`}</span></div></div>`).join("") + `</div>`
    : `<p class="muted small">None right now.</p>`;
  h += `<h2>Last check</h2>` + note(`${esc(startText({ tip: e.last_scan, date: e.last_scan }))}. The best DraftKings prices it found, best first.`);
  h += table(e.best.map((r) => ({ Bet: r.bet, Edge: ev(r.ev), DK: price(r.dk), Fair: price(r.fair), Game: r.game,
    Note: EV_NOTE[r.status] || "" })));
  h += note(`<b>Edge</b> is what you'd make or lose per $100 bet if Pinnacle's fair price is right. −4% means losing about $4. It logs a paper bet at +${(e.min_ev * 100).toFixed(0)}% or better.`);
  h += `<h2>Is it working?</h2><div class="tiles">` + tile("Edge at the close", ev(e.close_avg), e.closed ? `${e.close_good} of ${e.closed} still good` : "no closing checks yet") +
    tile("Paper bets", e.bets, `from ${e.compared} prices, ${e.games} game${e.games === 1 ? "" : "s"}`) +
    tile("Record", e.wins + e.losses + e.pushes ? `${e.wins}–${e.losses}${e.pushes ? `–${e.pushes}` : ""}` : "—", "1 unit each") +
    tile("Units", e.wins + e.losses + e.pushes ? sgn(e.units, 1) : "—", "paper profit") + `</div>`;
  h += note(`<b>Edge at the close</b> is the number to watch. It asks whether the bets still looked good at Pinnacle's last price before the game. The record is mostly luck until there are thousands of bets.${e.set_aside ? ` ${e.set_aside} price${e.set_aside === 1 ? " was" : "s were"} set aside as old or too good to be true.` : ""}`);
  h += `<h3 style="margin-top:14px">How good are DraftKings' prices?</h3>` + table(e.groups.map((g) => ({ "Compared with fair": g.group, Prices: g.n, Share: pct0(g.n / e.compared) })));
  if (done.length) h += `<details><summary>Finished paper bets (newest ${done.length})</summary>` + table(done.map((r) => ({ Date: md(r.tip.slice(0, 10)), Bet: r.bet, Result: RESULT[r.result],
    DK: price(r.dk), Edge: ev(r.ev), "At close": ev(r.close_ev) + (r.moved ? "*" : ""), Units: sgn(r.units, 2), Game: r.game }))) +
    note("* Pinnacle's number had moved by the close, so this edge is estimated.") + `</details>`;
  return h;
}

// ---------- Claude's own picks (paper test, dev only) ----------
async function loadClaude() {
  // GitHub's API has the newest copy right away; the raw link can lag up to 5 minutes, so it's only the backup.
  let r = await fetch(`https://api.github.com/repos/michaelzelnick/picks-app/contents/claude_picks.json?ref=claude/picks&t=${Date.now()}`,
    { cache: "no-store", headers: { Accept: "application/vnd.github.raw+json" } }).catch(() => null);
  if (!r || !r.ok) r = await fetch(`${CLAUDE_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (r.ok) CLAUDE = await r.json();
}
// Live scores for Claude's bets, keyed by ESPN event id (all five sports).
const CLAUDE_ESPN = { nba: "basketball/nba", nfl: "football/nfl", cfb: "football/college-football", cbb: "basketball/mens-college-basketball", nhl: "hockey/nhl" };
const CLAUDE_SB_EXTRA = { cfb: "&groups=80&limit=300", cbb: "&groups=50&limit=400" };
const CSCORES = {};
const claudeBets = () => (CLAUDE?.picks || []).flatMap((x) => (x.legs ? [x, ...x.legs] : [x]));
async function loadClaudeScores() {
  const cut = Date.now() - 30 * 3600e3, want = new Set();
  for (const x of claudeBets()) {
    if (!x.event || !x.tip || Date.parse(x.tip) < cut) continue;
    const day = new Date(x.tip).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replace(/-/g, "");
    want.add(`${x.sport}|${day}`);
  }
  await Promise.all([...want].map((k) => { const [sp, day] = k.split("|");
    return fetch(`https://site.api.espn.com/apis/site/v2/sports/${CLAUDE_ESPN[sp]}/scoreboard?dates=${day}${CLAUDE_SB_EXTRA[sp] || ""}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
        for (const e of (j && j.events) || []) {
          const c = e.competitions[0], side = {};
          for (const t of c.competitors) side[t.homeAway] = { team: t.team.abbreviation, score: +t.score || 0 };
          if (side.home && side.away) CSCORES[e.id] = { state: e.status.type.state, detail: e.status.type.shortDetail || "", away: side.away, home: side.home };
        }
      }); }));
}
// Win/lose right now (or final, before the next run grades it) for spreads, totals and moneylines.
function claudeLive(x) {
  const s = CSCORES[x.event]; if (!s || s.state === "pre" || !["spread", "total", "ml"].includes(x.market)) return null;
  let d;
  if (x.market === "total") d = (s.away.score + s.home.score - x.line) * (x.side === "over" ? 1 : -1);
  else { const me = s[x.side], them = x.side === "home" ? s.away : s.home; d = me.score + (x.market === "spread" ? x.line : 0) - them.score; }
  return d > 0 ? "win" : d < 0 ? "loss" : "push";
}
function parlayLive(x) {
  const r = x.legs.map((l) => l.result || claudeLive(l));
  if (r.includes("loss") && x.legs.some((l, i) => r[i] === "loss" && (l.result || CSCORES[l.event]?.state === "post"))) return "loss";
  return x.legs.every((l, i) => r[i] && (l.result || CSCORES[l.event]?.state === "post")) ? (r.every((v) => v === "push") ? "push" : "win") : null;
}
const amer = (v) => (v == null ? "" : (v > 0 ? "+" : "") + v);
const payout = (o) => (o > 0 ? o / 100 : 100 / -o);
function unitStats(items) {   // items: [{result, profit}]
  const g = items.filter((x) => GRADED.has(x.result));
  const n = g.length, u = g.reduce((a, x) => a + x.profit, 0), roi = n ? u / n : 0;
  const sd = n > 1 ? Math.sqrt(g.reduce((a, x) => a + (x.profit - roi) ** 2, 0) / (n - 1)) : 0;
  const w = g.filter((x) => x.result === "win").length, l = g.filter((x) => x.result === "loss").length, p = n - w - l;
  return { n, w, l, p, units: u, roi: roi * 100, luck: n ? (200 * sd) / Math.sqrt(n) : 0, rec: n ? `${w}–${l}` + (p ? `–${p}` : "") : "—" };
}
function claudeView(sport, b) {
  let h = `<div class="banner warn">🤖 <b>Claude's own picks, paper only.</b> Claude bets its own 100u paper bankroll: it picks NBA, NFL, college football, college basketball and NHL games on its own (no peeking at the model), sizes each bet, can use the whole DraftKings menu (props, parlays and more), locks everything before tip at DraftKings' price, and writes down why. It needs a few hundred picks before the record means anything, so don't bet these.</div>`;
  if (!CLAUDE) return h + `<p class="muted">No picks file yet. The first picks appear after Claude's first daily run.</p>`;
  const key = sport === "All" ? null : Object.keys(CLAUDE_SPORTS).find((k) => CLAUDE_SPORTS[k] === sport);
  const hasModel = !key || DATA.sports[sport];
  const inKey = (x) => !key || x.sport === key;
  const mine = CLAUDE.picks.filter((x) => inKey(x) || (x.type === "parlay" && x.legs.some((l) => l.sport === key)));
  // Pick quality = singles at a flat 1u. Bankroll = real stakes, parlays included.
  const flat = (list) => list.filter((x) => (x.type || "single") === "single").map((x) => ({ result: x.result, profit: x.flat ?? x.profit }));
  const c = unitStats(flat(mine.filter(inKey))), all = unitStats(flat(CLAUDE.picks));
  const real = CLAUDE.picks.reduce((a, x) => a + (x.profit || 0), 0);
  const parl = CLAUDE.picks.filter((x) => x.type === "parlay" && x.result);
  const extra = mine.filter((x) => ["prop", "other"].includes(x.type) && GRADED.has(x.result));
  // The model over the same days, at the prices it logged (−110 when no price is shown).
  const start = CLAUDE.picks.length ? CLAUDE.picks.map((x) => x.day).sort()[0] : "9999";
  const modelPicks = !hasModel ? [] : graded(sport === "All" ? [...DATA.sports.NBA.picks, ...DATA.sports.NFL.picks] : DATA.sports[sport].picks).filter((x) => String(x.date).slice(0, 10) >= start).map((x) => {
    const m = /\(([+-−]?\d+)\)\s*$/.exec(String(x.pick)); const o = m ? Number(m[1].replace("−", "-")) : -110;
    return { result: x.status, profit: x.status === "win" ? payout(o) : x.status === "loss" ? -1 : 0 };
  });
  const mod = unitStats(modelPicks);
  const roiTxt = (s) => (s.n ? `${sgn(s.roi, 1)}% ROI ± ${s.luck.toFixed(0)}` : "no graded picks yet");
  const atRisk = CLAUDE.picks.filter((x) => !x.result).reduce((a, x) => a + x.units, 0);
  h += `<div class="tiles">` +
    tile("Claude's bankroll", `${(CLAUDE_BANKROLL + real).toFixed(1)}u`, `started at ${CLAUDE_BANKROLL}u${atRisk ? ` · ${atRisk.toFixed(1)}u riding now` : ""}`) +
    tile(`Claude ${key ? sport + " " : ""}singles`, c.rec, `${sgn(c.units, 2)} u at 1u each · ${roiTxt(c)}`) +
    (hasModel ? tile(`Model ${key ? sport : "NBA + NFL"}, same days`, mod.rec, `${sgn(mod.units, 2)} u · ${roiTxt(mod)}`) : "") +
    (key ? tile("Claude singles, all sports", all.rec, `${sgn(all.units, 2)} u at 1u each · ${roiTxt(all)}`) : "") +
    (extra.length ? tile("Props & other bets", `${extra.filter((x) => x.result === "win").length}–${extra.filter((x) => x.result === "loss").length}`, `${sgn(extra.reduce((a, x) => a + x.profit, 0), 2)} u`) : "") +
    (parl.length ? tile("Parlays", `${parl.filter((x) => x.result === "win").length}–${parl.filter((x) => x.result === "loss").length}`, `${sgn(parl.reduce((a, x) => a + x.profit, 0), 2)} u`) : "");
  const st = (CLAUDE.stats || {})[key || "all"];
  if (st && st.clv_n) (h += tile("Beat the closing line", `${st.beat_close}/${st.clv_n}`, `avg ${sgn(st.clv_avg, 2)} pts vs DK close`));
  h += `</div>` + note("<b>Bankroll</b> counts Claude's real bet sizes and parlays. The <b>singles</b> tiles count every single as 1u, so they judge pick quality on its own, the same way as the model. <b>± luck range</b> = how far ROI could swing from luck alone (about 95% of the time). Until the range stops crossing 0, the record could be pure luck. Break-even at −110 is 52.4%. <b>Beat the closing line</b> = did Claude get a better number than where DK closed? Pros treat that as the best early sign of real skill.");
  const tipTxt = (x) => new Date(x.tip).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const gameState = (x) => (x.legs ? (x.legs.every((l) => l.result || CSCORES[l.event]?.state === "post") ? "post" : x.legs.some((l) => ["in", "post"].includes(CSCORES[l.event]?.state)) ? "in" : "pre") : CSCORES[x.event]?.state || "pre");
  const nowRes = (x) => x.result || (x.legs ? parlayLive(x) : claudeLive(x));
  const badge = (r) => (r === "win" ? `<span class="res win">✅ WON</span>` : r === "loss" ? `<span class="res loss">❌ LOST</span>` : r ? `<span class="res">➖ ${esc(r.toUpperCase())}</span>` : `<span class="res">Final</span>`);
  const card = (x, done) => {
    const s = x.legs ? null : CSCORES[x.event], st = gameState(x), r = done ? nowRes(x) : null, live = !done && st === "in";
    const lr = live && !x.legs ? claudeLive(x) : null;
    return `<div class="card ${done && r ? "done " + r : ""}"><div class="card-top"><span>${esc(x.game)} · ${esc(tipTxt(x))}</span>` +
      (done ? badge(r) : live ? `<span class="live">● Live${lr ? (lr === "win" ? " · winning" : lr === "loss" ? " · losing" : " · even") : ""}</span>` : `<span>Locked</span>`) + `</div>` +
      (s && s.state !== "pre" ? scoreLine(s) : done && x.final ? `<div class="card-score"><b>${esc(x.final)}</b><span>Final</span></div>` : "") +
      `<div class="card-mid"><div><div class="card-pick">${esc(x.type === "parlay" ? `${x.legs.length}-leg parlay` : x.pick)}</div><div class="card-price">${esc(amer(x.odds))} · ${esc(x.units)}u${done && x.profit != null ? ` · ${sgn(x.profit, 2)}u` : ""}${x.close_line != null && x.market !== "ml" ? ` · DK closed ${esc(x.close_line)}` : ""}</div></div>` +
      (x.confidence ? `<div class="card-pct">${esc(x.confidence)}%<span>Claude's %</span></div>` : "") + `</div>` +
      (x.price_check === "self-reported" ? `<p class="small muted" style="margin:6px 0 0">Price Claude found on DK (${esc(x.source || "")}), not auto-checked${x.actual != null ? ` · actual: ${esc(x.actual)}` : ""}${x.settle_note ? ` · ${esc(x.settle_note)}` : ""}</p>` : "") +
      (x.type === "parlay" ? `<p class="small" style="margin:6px 0 0">${x.legs.map((l) => { const lr2 = l.result || claudeLive(l), ls = CSCORES[l.event];
        const mark = lr2 === "win" ? "✅" : lr2 === "loss" ? "❌" : lr2 === "push" ? "➖" : "•";
        return `${ls && ls.state !== "pre" && !l.result ? (ls.state === "post" ? mark : "🔴") : l.result ? mark : "•"} ${esc(l.game)}: ${esc(l.pick)} (${esc(amer(l.odds))})${ls && ls.state !== "pre" ? ` · ${esc(ls.away.team)} ${ls.away.score}-${ls.home.score} ${esc(ls.home.team)}${ls.state === "in" ? " " + esc(ls.detail) : ""}` : ""}`; }).join("<br>")}</p>` : "") +
      `<p class="small" style="margin:6px 0 0">${esc(x.reason)}</p></div>`;
  };
  // Open = not graded and not finished yet. Finished tonight = game over (graded or not) in the last ~18 hours.
  const recent = Date.now() - 18 * 3600e3;
  const finishedUngraded = (x) => !x.result && gameState(x) === "post";
  const open = mine.filter((x) => !x.result && !finishedUngraded(x)).sort((a, z) => (a.tip < z.tip ? -1 : 1));
  const tonight = mine.filter((x) => (finishedUngraded(x) || (x.result && Date.parse(x.tip) > recent))).sort((a, z) => (a.tip < z.tip ? 1 : -1));
  const older = mine.filter((x) => x.result && !tonight.includes(x)).sort((a, z) => (a.tip < z.tip ? 1 : -1));
  h += `<h2>Open bets (${open.length})</h2>` + (open.length ? `<div class="cards">${open.map((x) => card(x, false)).join("")}</div>` : `<p class="muted">No open bets right now.</p>`);
  if (tonight.length) {
    const rs = tonight.map(nowRes); const w = rs.filter((r) => r === "win").length, l = rs.filter((r) => r === "loss").length;
    h += `<h2>Finished recently (${w}–${l})</h2><div class="cards">${tonight.map((x) => card(x, true)).join("")}</div>`;
  }
  if (older.length) h += `<h2>Earlier (${older.length})</h2>` + table(older.map((x) => ({ Day: md(x.day), Game: x.game, Pick: x.pick, Price: amer(x.odds), Stake: x.units + "u", Result: RESULT[x.result] || x.result, Units: sgn(x.profit, 2) })));
  if (CLAUDE.updated) h += note(`Claude's file updated ${new Date(CLAUDE.updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET.`);
  return h;
}

function statsView() {
  let h = `<p class="small muted">Error gap = how many points further off the model is than the books, on average. Below 0 means the model is beating the books. That's the main signal; pick records mean little under ~150 picks. Break-even on picks is 52.4%.</p><div class="two">`;
  for (const sport of ["NBA", "NFL"]) {
    const b = DATA.sports[sport]; const done = graded(b.picks);
    const sp = errors(b.games, "Spread"); const n = sp ? sp.n : 0;
    h += `<div class="panel"><h3>${sport === "NBA" ? "🏀 NBA" : "🏈 NFL"} · ${n} games graded</h3><div class="tiles">`;
    for (const m of ["Spread", "Total"]) {
      const e = errors(b.games, m);
      h += e ? tile(`${m} gap`, sgn(e.gap), e.gap < 0 ? "model closer" : "books closer") : tile(`${m} gap`, "—", "no games yet");
    }
    const [unit, target, label] = CHECKPOINTS[sport];
    const doneN = unit === "games" ? n : Math.max(0, ...b.picks.map((x) => x.week || 0));
    h += `</div><div class="progress"><div style="width:${Math.min(100, (100 * doneN) / target)}%"></div></div><div class="small muted">${label}: ${doneN} of ${target} ${unit}</div>`;
    h += chart([gapSeries(b.games, "Spread").slice(-60), gapSeries(b.games, "Total").slice(-60)], ["Spread gap", "Total gap"]);
    h += `<p class="small">Picks <b>${rec(done)}</b> (${pct(done)}) · spreads ${rec(done.filter((x) => x.market === "Spread"))} · totals ${rec(done.filter((x) => x.market === "Total"))}</p></div>`;
  }
  h += `</div>` + `<div class="banner">Before betting real money (even half-units): error gap within ~0.3 of the books, 150+ picks at 54%+, the totals issue fixed or tracked separately, and lines moving toward the picks.</div>`;
  return h;
}

// ---------- Alert choices: which kinds of alert this phone wants ----------
// Each kind has a two-letter code. nfl/alerts.py in sports-models uses the same codes when it sends.
// dev: true = the page it's about only exists in the test copy, so the choice does too.
const ALERT_KINDS = [
  { id: "NBA", name: "🏀 NBA", kinds: [
    { code: "np", name: "Standard picks", about: "The model adds a new pick" },
    { code: "nc", name: "Changes to standard picks", about: "A pick flips, its line moves, or it's dropped" },
    { code: "ne", name: "+EV game lines", about: "DraftKings pays more than the fair price", dev: true },
    { code: "nx", name: "+EV player points", about: "The same check on player points", dev: true }] },
  { id: "NFL", name: "🏈 NFL", kinds: [
    { code: "fp", name: "Standard picks", about: "The model adds a new pick" },
    { code: "fc", name: "Changes to standard picks", about: "A pick flips, its line moves, or it's dropped" },
    { code: "fe", name: "+EV game lines", about: "DraftKings pays more than the fair price", dev: true }] },
  { id: "Claude", name: "🤖 Claude's bets", dev: true, kinds: [
    { code: "cs", name: "Single game bets", about: "Spreads, totals and moneylines, every sport" },
    { code: "cp", name: "Props and other bets", about: "Player props, team totals and so on" },
    { code: "cl", name: "Parlays", about: "Two or more games in one bet" }] },
  { id: "MLB", name: "⚾ MLB", soon: true, kinds: [] },
].filter((g) => DEV || !g.dev).map((g) => ({ ...g, kinds: g.kinds.filter((k) => DEV || !k.dev) }));
const ALERT_CODES = ALERT_KINDS.flatMap((g) => g.kinds.map((k) => k.code));
const ALERT_DEFAULT = "npncfpfc";   // what every phone got before there were choices
let alertNote = "", alertTimer = null;

const alertsAreOn = () => localStorage.getItem(NS + "alerts") === "on";
const alertCodes = (key) => new Set((localStorage.getItem(NS + key) ?? ALERT_DEFAULT).match(/../g) || []);
const alertText = (set) => ALERT_CODES.filter((c) => set.has(c)).join("");
const wantedAlerts = () => alertText(alertCodes("alert-kinds"));
const savedAlerts = () => alertText(alertCodes("alert-kinds-saved"));   // what the helper was last told

function alertChoices() {
  const on = alertCodes("alert-kinds");
  const box = (attrs, ticked) => `<input type="checkbox" ${attrs} ${ticked ? "checked" : ""}>`;
  let h = `<div class="panel"><h3>What to alert me about</h3><p class="small muted">Tick what you want on this phone. Tapping a sport's name turns everything under it on or off.</p>`;
  for (const g of ALERT_KINDS) {
    if (g.soon) { h += `<div class="agroup"><label class="arow ahead off">${box("disabled", false)}<span><b>${g.name}</b><i>Coming soon</i></span></label></div>`; continue; }
    h += `<div class="agroup"><label class="arow ahead">${box(`data-group="${g.id}"`, g.kinds.every((k) => on.has(k.code)))}<span><b>${g.name}</b></span></label>` +
      g.kinds.map((k) => `<label class="arow">${box(`data-code="${k.code}"`, on.has(k.code))}<span>${esc(k.name)}<i>${esc(k.about)}</i></span></label>`).join("") + `</div>`;
  }
  if (!alertsAreOn()) h += note("These start working once you enable alerts above.");
  else if (DATA && !DATA.alert_choices) h += note("⏳ Your choices are saved, but the alert sender hasn't been updated to use them yet. Until it is, you'll get all the standard picks and nothing else.");
  return h + `<p class="small" id="alert-choice-msg" role="status">${esc(alertNote)}</p></div>`;
}
function wireAlertChoices() {
  const boxes = [...document.querySelectorAll("input[data-code]")];
  // A sport with only some of its choices ticked shows a dash instead of a tick.
  const heads = () => document.querySelectorAll("input[data-group]").forEach((h) => {
    const mine = ALERT_KINDS.find((g) => g.id === h.dataset.group).kinds.map((k) => boxes.find((b) => b.dataset.code === k.code).checked);
    h.checked = mine.every(Boolean); h.indeterminate = !h.checked && mine.some(Boolean);
  });
  const changed = () => {
    heads();
    localStorage.setItem(NS + "alert-kinds", alertText(new Set(boxes.filter((b) => b.checked).map((b) => b.dataset.code))));
    if (!alertsAreOn()) return;
    alertSay("Saving…"); clearTimeout(alertTimer); alertTimer = setTimeout(saveAlertChoices, 700);
  };
  boxes.forEach((b) => { b.onchange = changed; });
  document.querySelectorAll("input[data-group]").forEach((h) => { h.onchange = () => {
    for (const k of ALERT_KINDS.find((g) => g.id === h.dataset.group).kinds) boxes.find((b) => b.dataset.code === k.code).checked = h.checked;
    changed();
  }; });
  heads();
}
function alertSay(text) { alertNote = text; const el = $("#alert-choice-msg"); if (el) el.textContent = text; }
async function saveAlertChoices() {
  const want = wantedAlerts();
  try {
    const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
    if (!sub) throw new Error("This phone isn't connected any more. Tap Re-connect alerts above.");
    await tellHelper(sub);
    alertSay(want ? "✅ Saved." : "✅ Saved. Nothing is ticked, so you won't get any alerts.");
  } catch (e) { alertSay("❌ Not saved yet: " + e.message + " It tries again the next time the app opens."); }
}

// ---------- Settings (only shown on phones with your key, or when the address ends in #admin) ----------
function settingsView(msg = "") {
  const repo = localStorage.getItem(NS + "repo") || DEFAULT_REPO;
  const has = isAdmin();
  const subbed = alertsAreOn();
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const steps = `<div class="panel"><h3> iPhone &amp; iPad</h3><p class="small muted">Apple doesn't show an install prompt, so add the app to your Home Screen by hand:</p>
    <div class="step"><b>1</b><span>Open this page in <b>Safari</b>.</span></div>
    <div class="step"><b>2</b><span>Tap the <span class="kbd">Share</span> button (square with an arrow pointing up).</span></div>
    <div class="step"><b>3</b><span>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</span></div>
    <div class="step"><b>4</b><span>Open <b>Ski Mi Picks</b> from your Home Screen and come back here to turn on alerts.</span></div></div>`;
  const alerts = ALERTS_URL ? `<div class="panel hl"><h3>🔔 Pick alerts ${subbed ? "· on for this phone" : ""}</h3>
    <p class="small muted">Get a notification on this phone. Choose which kinds below. A change in price alone never alerts. Works in the installed app.</p>
    <button class="btn wide" id="alerts-on">${subbed ? "Re-connect alerts" : "Enable pick alerts"}</button>${subbed ? `<button class="btn alt wide" id="alerts-off">Turn off alerts</button>` : ""}
    <p class="small" id="alert-msg"></p></div>
    ${alertChoices()}
    ${installed ? `<div class="banner ok">✓ You're using the installed app from your Home Screen.</div>` : steps}` : (installed ? "" : steps);
  const admin = showSettings();
  return `${msg ? `<div class="banner warn">${esc(msg)}</div>` : ""}${alerts}
  ${admin ? `<div class="panel"><h3>Your GitHub key ${has ? "✅ saved on this device" : "❌ not set"}</h3>
  <p class="small muted">The key makes this device the admin: it reads the private copy of the picks and shows this section. It's saved only on this device, never in the app's code. Friends don't need one.</p>
  <label for="tok">Key (starts with github_pat_)</label><input id="tok" type="password" autocomplete="off" placeholder="${has ? "•••••••• (saved)" : "paste it here"}">
  <label for="repo">Repo</label><input id="repo" type="text" value="${esc(repo)}" autocapitalize="off" autocorrect="off">
  <button class="btn" id="save">Save and load picks</button> ${has ? `<button class="btn alt" id="forget">Forget key</button>` : ""}</div>` : ""}
  ${has ? `<div class="panel"><h3>Share with a friend</h3><p class="small muted">Send them this link. They'll see the picks, records and alerts, but not your key settings, and they don't need a key.</p>
  <p class="small"><b>${esc(location.origin + location.pathname)}</b></p><button class="btn alt" id="share">Share link</button></div>` : ""}
  <div class="panel"><h3>About</h3><p class="small muted">Display only: the same numbers as the Streamlit app, rebuilt by the autolog job on game days. Logging and the live line tool stay in Streamlit.</p>
  <p class="small muted">Data built: ${DATA ? esc(DATA.built.replace("T", " ")) : "—"} (Eastern)</p></div>`;
}

// ---------- Alerts: the phone tells the Cloudflare helper its push address; the GitHub job sends the alerts ----------
async function helper(path, body) {
  if (!ALERTS_URL) throw new Error("Alerts aren't set up yet.");
  const r = await fetch(ALERTS_URL.replace(/\/$/, "") + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`The alerts helper answered ${r.status}. Try again in a minute.`);
}
function b64key(s) { const p = "=".repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); }
// The helper keeps one short name per phone. The choices ride along in it ("iPhone|npncfe"),
// so the helper itself doesn't need to know about them. No "|" = a phone from before there were choices.
async function tellHelper(sub) {
  const j = sub.toJSON(), kinds = wantedAlerts();
  const device = /iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) ? "iPad" : "computer";
  await helper("/subscribe", { endpoint: j.endpoint, keys: j.keys, name: `${device}|${kinds}` });
  localStorage.setItem(NS + "alert-kinds-saved", kinds);
}
async function alertsOn() {
  const out = $("#alert-msg"); out.textContent = "Setting up…";
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser can't do alerts. On iPhone, open the app from your Home Screen (iOS 16.4 or newer).");
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Turn them on in iPhone Settings > Notifications > Picks, then try again.");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64key(VAPID_PUBLIC) });
    await tellHelper(sub); alertNote = "";
    localStorage.setItem(NS + "alerts", "on"); render(); $("#alert-msg").textContent = "✅ Alerts are on. You'll get one the next time something you ticked happens.";
  } catch (e) { out.textContent = "❌ " + e.message; }
}
async function alertsOff() {
  const out = $("#alert-msg"); out.textContent = "Turning off…";
  try {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { await helper("/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    localStorage.removeItem(NS + "alerts"); alertNote = ""; render();
  } catch (e) { out.textContent = "❌ " + e.message; }
}

// ---------- Data ----------
async function fetchData() {
  const token = localStorage.getItem(NS + "token");
  if (!token) {   // friends: the public copy, no key needed
    let p = await fetch(`https://api.github.com/repos/michaelzelnick/picks-app/contents/app_data.json?ref=data&t=${Date.now()}`,
      { headers: { Accept: "application/vnd.github.raw+json" }, cache: "no-store" }).catch(() => null);
    if (!p || !p.ok) p = await fetch(`${PUBLIC_URL}?t=${Date.now()}`, { cache: "no-store" });   // backup if GitHub's limit is hit
    if (!p.ok) throw new Error(p.status === 404 ? "The picks aren't shared yet." : `Couldn't load picks (${p.status}). Try again in a minute.`);
    return p.json();
  }
  const repo = localStorage.getItem(NS + "repo") || DEFAULT_REPO;
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${DATA_PATH}?ref=data&t=${Date.now()}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json" }, cache: "no-store" });
  if (r.status === 401) throw new Error("GitHub says the key is wrong or expired. Make a new one and paste it below.");
  if (r.status === 404) throw new Error("Couldn't find the app data. Check the repo name, that the key can read it, and that the autolog has built app/app_data.json on the data branch.");
  if (!r.ok) throw new Error(`GitHub answered ${r.status}. Try again in a minute.`);
  return r.json();
}

async function refresh() {
  lastRefresh = Date.now();
  if (alertsAreOn() && wantedAlerts() !== savedAlerts()) saveAlertChoices();   // a save that failed earlier (no signal)
  const btn = $("#refresh"); btn.classList.add("spin");
  try {
    if (location.search.includes("demo")) DATA = await (await fetch("demo.json", { cache: "no-store" })).json();
    else DATA = await fetchData();
    lastChecked = Date.now();
    await loadScores().catch(() => {});
    if (DEV) { await loadClaude().catch(() => {}); await loadClaudeScores().catch(() => {}); }
    try { localStorage.setItem(NS + "cache", JSON.stringify(DATA)); } catch (e) { /* phone storage full: just skip caching */ }
    render();
  } catch (e) {
    if (!DATA) { state.tab = showSettings() ? "Settings" : state.tab; render(e.message); }
    else render(`Couldn't refresh: ${e.message} Showing the last saved copy.`);
  } finally { btn.classList.remove("spin"); }
}

// ---------- Layout ----------
function render(msg = "") {
  const tab = state.tab;
  document.querySelectorAll("#tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("#title").classList.toggle("dev", DEV);
  $("#title").textContent = tab === "Claude" ? "🤖 Claude's picks" : tab === "Stats" ? "Is there an edge?" : tab === "Settings" ? "Alerts" : tab === "NBA" ? "🏀 NBA" : tab === "MLB" ? "⚾ MLB" : "🏈 NFL";
  $("#updated").textContent = DATA ? `Picks as of ${fmtBuilt(DATA.built)}` + (lastChecked ? ` · checked ${new Date(lastChecked).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "") : "";
  const pills = $("#pills");
  if (SECTIONS[tab]) {
    const list = [...SECTIONS[tab], ...(DEV ? DEV_SECTIONS[tab] || [] : [])];
    if (!list.includes(state.view[tab])) state.view[tab] = "Picks";
    pills.innerHTML = list.map((s) => `<button class="pill ${state.view[tab] === s ? "on" : ""}" data-view="${s}">${s}</button>`).join("");
  } else if (tab === "Claude") {
    const cp = claudePills();
    if (!cp.includes(state.view.Claude)) state.view.Claude = "All";
    pills.innerHTML = cp.map((s) => `<button class="pill ${state.view.Claude === s ? "on" : ""}" data-view="${s}">${s === "All" ? "All sports" : s}</button>`).join("");
  } else pills.innerHTML = "";
  let h = "";
  if (tab === "Settings" || (!DATA && showSettings())) h = settingsView(tab === "Settings" ? msg : msg);
  else if (!DATA) h = `<div class="banner warn">${esc(msg || "Loading…")}</div>`;
  else {
    if (msg) h += `<div class="banner warn">${esc(msg)}</div>`;
    if (tab === "Stats") h += statsView();
    else if (tab === "MLB") h += mlbView();
    else if (tab === "Claude") h += claudeView(state.view.Claude || "All");
    else {
      const b = DATA.sports[tab]; const v = state.view[tab];
      if (b.problem) h += `<div class="banner warn">⚠️ ${esc(b.problem)}</div>`;
      h += { Picks: picksView, Record: recordView, "Early lines": earlyView, Results: resultsView, "Anytime TD": tdView, Points: pointsView, Shadow: shadowView, "+EV": plusEvView }[v](tab, b);
    }
  }
  $("#main").innerHTML = h;
  wireSettings();
  try { localStorage.setItem(NS + "ui", JSON.stringify(state)); } catch (e) { /* ignore */ }
}

function fmtBuilt(s) {
  const t = parseLocal(s); if (!t) return s;
  const mins = Math.round((Date.parse(new Date().toLocaleString("en-US", { timeZone: "America/New_York" })) - Date.parse(`${t.date}T${String(t.h).padStart(2, "0")}:${String(t.min).padStart(2, "0")}:00`)) / 60000);
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} hr ago` : `${Math.round(mins / 1440)} days ago`;
  return `${t.date === nyNow() ? "today" : `${t.dow} ${t.mon}`} ${clock(t)} (${ago})`;
}

function showSettings() { return isAdmin() || location.hash === "#admin"; }

function wireSettings() {
  const on = $("#alerts-on"); if (on) on.onclick = alertsOn;
  const off = $("#alerts-off"); if (off) off.onclick = alertsOff;
  wireAlertChoices();
  const sh = $("#share"); if (sh) sh.onclick = () => {
    const url = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: "Ski Mi Picks", url }).catch(() => {});
    else navigator.clipboard.writeText(url).then(() => { sh.textContent = "Copied ✓"; });
  };
  const save = $("#save"); if (!save) return;
  save.onclick = () => {
    const tok = $("#tok").value.trim(); const repo = $("#repo").value.trim() || DEFAULT_REPO;
    if (tok) localStorage.setItem(NS + "token", tok);
    localStorage.setItem(NS + "repo", repo);
    state.tab = "NBA"; refresh();
  };
  const f = $("#forget"); if (f) f.onclick = () => { localStorage.removeItem(NS + "token"); render(); };
}

document.querySelector("#tabbar").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.tab = b.dataset.tab; render(); window.scrollTo(0, 0);
});
document.querySelector("#pills").addEventListener("click", (e) => {
  const b = e.target.closest(".pill"); if (!b) return;
  state.view[state.tab] = b.dataset.view; render(); window.scrollTo(0, 0);
});
$("#refresh").addEventListener("click", refresh);
// Coming back to the app after a while: grab the newest data.
setInterval(async () => {
  const live = Object.values(SCORES).some((m) => Object.values(m).some((g) => g.state === "in"));
  if (!document.hidden && live && ["NBA", "NFL"].includes(state.tab) && state.view[state.tab] === "Picks") { await loadScores().catch(() => {}); render(); }
  if (!document.hidden && state.tab === "Claude" && Object.values(CSCORES).some((g) => g.state === "in")) { await loadClaudeScores().catch(() => {}); render(); }
}, 15000);

// Every time the app comes back on screen, grab the newest picks (at most once every 15 seconds).
let lastRefresh = 0, lastChecked = 0;
function freshen() {
  if (document.hidden || Date.now() - lastRefresh < 15000) return;
  refresh();
}
document.addEventListener("visibilitychange", freshen);
window.addEventListener("pageshow", freshen);
window.addEventListener("focus", freshen);

// Start instantly from the last saved copy, then refresh in the background.
try { Object.assign(state, JSON.parse(localStorage.getItem(NS + "ui") || "{}")); } catch (e) { /* ignore */ }
if (!["NBA", "NFL", "MLB", "Stats", "Settings", ...(DEV ? ["Claude"] : [])].includes(state.tab)) state.tab = "NBA";
try { DATA = JSON.parse(localStorage.getItem(NS + "cache") || "null"); } catch (e) { DATA = null; }
if (DATA && state.tab === "Settings") state.tab = "NBA";
if (location.hash === "#admin" && !isAdmin()) state.tab = "Settings";
if (DATA) render();
refresh();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
