"""Claude's own paper picks: board, lock, grade, stats.

Paper only. Plain Python (no pip installs). Data file: claude_picks.json next to this script.

  python cpicks.py board [nba|nfl|cfb|cbb|nhl]   upcoming games with DraftKings lines + injuries
                                          (cbb = compact list of every D-I game; use `game` for details)
  python cpicks.py game <sport> <event>   full detail for one game
  python cpicks.py pick  '<json>'         lock one pick at the DK price ESPN shows right now
  python cpicks.py parlay '<json>'        lock a 2-4 leg parlay (different games), up to 2 per day
  python cpicks.py prop  '<json>'         lock a player prop (price you found on DK; auto-graded from ESPN box score)
  python cpicks.py other '<json>'         lock any other DK bet (team totals, halves, alt lines...); settle it yourself
  python cpicks.py settle '<json>'        settle an "other" bet after its game is final: {"id":..,"result":"win|loss|push|void","note":".."}
  python cpicks.py grade                  grade finished picks, record DK closing line
  python cpicks.py stats                  record, units, ROI with luck range
  python cpicks.py review                 breakdowns to learn from (by sport, bet type, side, size, confidence, CLV)

pick json: {"sport":"nba","event":"401910145","market":"spread|total|ml",
            "side":"home|away|over|under","reason":"...","confidence":55,"units":1}
parlay json: {"legs":[{"sport":"nba","event":"...","market":"ml","side":"home"}, ...],
              "units":0.2,"reason":"...","confidence":30}
Stakes: 0.1u to 5u (default 1u) from a 100u paper bankroll. Michael said Claude is its own bettor
and may size bets and throw in small parlays. Stats keep a flat-1u record of singles too, so
pick quality can be judged apart from bet sizing.
Rules enforced here (so the test stays honest):
  - the game must not have started (ESPN state "pre", and tip in the future)
  - line and price are taken from ESPN's DraftKings feed at lock time, never typed in
  - at most MAX_PER_DAY singles per sport per Eastern-time day, stakes MIN_UNITS-MAX_UNITS
  - a pick can never be edited or deleted once locked
"""
import json, math, os, sys, urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "claude_picks.json")
MAX_PER_DAY = 5          # singles per sport per ET day
MAX_PARLAYS_PER_DAY = 2
MIN_UNITS, MAX_UNITS = 0.1, 5.0
MAX_EXTRAS_PER_DAY = 8   # props + other bets, all sports together
# Player prop stats, computed from ESPN box score fields (see box_stats)
PROP_STATS = {
    "points": ["points"], "rebounds": ["rebounds"], "assists": ["assists"], "threes": ["threes"],
    "steals": ["steals"], "blocks": ["blocks"], "turnovers": ["turnovers"],
    "pra": ["points", "rebounds", "assists"], "pr": ["points", "rebounds"], "pa": ["points", "assists"],
    "ra": ["rebounds", "assists"], "stocks": ["steals", "blocks"],
    "pass_yds": ["passingYards"], "pass_tds": ["passingTouchdowns"], "pass_att": ["passingAttempts"],
    "completions": ["completions"], "interceptions_thrown": ["interceptions_thrown"],
    "rush_yds": ["rushingYards"], "rush_att": ["rushingAttempts"], "rec_yds": ["receivingYards"],
    "receptions": ["receptions"], "rush_rec_yds": ["rushingYards", "receivingYards"],
    "pass_rush_yds": ["passingYards", "rushingYards"], "anytime_td": ["scoring_tds"], "tackles_assists": ["totalTackles"],
    "sacks": ["sacks"], "goals": ["goals"], "hockey_assists": ["assists"], "hockey_points": ["goals", "assists"],
    "shots_on_goal": ["shotsTotal"], "blocked_shots": ["blockedShots"], "saves": ["saves"],
}
BANKROLL = 100.0
PATHS = {"nba": "basketball/nba", "nfl": "football/nfl", "cfb": "football/college-football",
         "cbb": "basketball/mens-college-basketball", "nhl": "hockey/nhl"}
SB_EXTRA = {"cfb": "&groups=80&limit=300", "cbb": "&groups=50&limit=400"}   # all FBS / all Division I
BOARD_DAYS = {"nfl": 5, "cfb": 3}   # days ahead to show; others today only
ET = timezone(timedelta(hours=-5))  # good enough for "which day"; DST shift only moves the cutoff by an hour


def et_now():
    # US Eastern with daylight saving (2nd Sun Mar - 1st Sun Nov)
    now = datetime.now(timezone.utc)
    y = now.year
    mar = datetime(y, 3, 8, 7, tzinfo=timezone.utc); mar += timedelta(days=(6 - mar.weekday()) % 7)
    nov = datetime(y, 11, 1, 6, tzinfo=timezone.utc); nov += timedelta(days=(6 - nov.weekday()) % 7)
    off = -4 if mar <= now < nov else -5
    return now.astimezone(timezone(timedelta(hours=off)))


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def scoreboard(sport, day):
    return get(f"https://site.api.espn.com/apis/site/v2/sports/{PATHS[sport]}/scoreboard?dates={day:%Y%m%d}{SB_EXTRA.get(sport, '')}")


def summary(sport, event):
    return get(f"https://site.api.espn.com/apis/site/v2/sports/{PATHS[sport]}/summary?event={event}")


def load():
    if os.path.exists(DATA):
        with open(DATA) as f:
            return json.load(f)
    return {"about": "Claude's own paper picks (no real money). 1 unit each at the DraftKings price ESPN showed when locked.",
            "picks": []}


def save(d):
    d["updated"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    d["stats"] = stats(d["picks"])
    with open(DATA, "w") as f:
        json.dump(d, f, indent=1)


def dk(summ):
    for p in summ.get("pickcenter") or []:
        if (p.get("provider") or {}).get("name", "").lower().startswith("draftkings"):
            return p
    return None


def teams(summ):
    comp = summ["header"]["competitions"][0]
    out = {}
    for c in comp["competitors"]:
        out[c["homeAway"]] = {"abbr": c["team"]["abbreviation"], "name": c["team"]["displayName"],
                              "score": c.get("score"),
                              "record": next((r.get("summary") for r in c.get("record", []) if r.get("type") in ("total", None)), None)}
    return comp, out


def market_of(p):
    """DK numbers in one flat dict. spread = home team's line (e.g. +3.5 means home gets 3.5)."""
    if not p:
        return None
    h, a = p.get("homeTeamOdds") or {}, p.get("awayTeamOdds") or {}
    spread = p.get("spread")
    # ESPN's 'spread' is the home line; check sign against 'favorite' flag
    if spread is not None and h.get("favorite") and spread > 0:
        spread = -spread
    if spread is not None and a.get("favorite") and spread < 0:
        spread = -spread
    return {"home_spread": spread, "home_spread_odds": h.get("spreadOdds"), "away_spread_odds": a.get("spreadOdds"),
            "total": p.get("overUnder"), "over_odds": p.get("overOdds"), "under_odds": p.get("underOdds"),
            "home_ml": h.get("moneyLine"), "away_ml": a.get("moneyLine"), "details": p.get("details")}


def fmt(x):
    return "" if x is None else (f"+{x:g}" if x > 0 else f"{x:g}")


# ---------------------------------------------------------------- board
def compact(sport, ev):
    comp = ev["competitions"][0]
    side = {c["homeAway"]: c for c in comp["competitors"]}
    nm = lambda c: (f"#{c['curatedRank']['current']} " if (c.get("curatedRank") or {}).get("current", 99) <= 25 else "") + c["team"]["abbreviation"]
    o = (comp.get("odds") or [{}])[0]
    tip = datetime.fromisoformat(ev["date"].replace("Z", "+00:00")).astimezone(et_now().tzinfo)
    line = f"{o.get('details', 'no line')}, total {o.get('overUnder', '?')}" if o else "no line"
    print(f"[{sport.upper()} {ev['id']}] {nm(side['away'])} @ {nm(side['home'])}  {tip:%a %I:%M %p} ET  DK {line}")


def detail(sport, event, date=None):
    s = summary(sport, event)
    comp, t = teams(s)
    m = market_of(dk(s))
    tip = datetime.fromisoformat((date or comp["date"]).replace("Z", "+00:00")).astimezone(et_now().tzinfo)
    print(f"\n[{sport.upper()} {event}] {t['away']['abbr']} ({t['away']['record']}) @ "
          f"{t['home']['abbr']} ({t['home']['record']})  tip {tip:%a %b %d %I:%M %p} ET")
    if m:
        print(f"  DK: {t['home']['abbr']} {fmt(m['home_spread'])} ({fmt(m['home_spread_odds'])}) / "
              f"{t['away']['abbr']} {fmt(-m['home_spread'] if m['home_spread'] is not None else None)} ({fmt(m['away_spread_odds'])})"
              f"   total {m['total']} (o {fmt(m['over_odds'])} / u {fmt(m['under_odds'])})"
              f"   ML {t['home']['abbr']} {fmt(m['home_ml'])} / {t['away']['abbr']} {fmt(m['away_ml'])}")
    else:
        print("  DK: no line yet (can't pick this game until one is posted)")
    pr = s.get("predictor") or {}
    if pr.get("homeTeam"):
        print(f"  ESPN BPI/FPI win%: home {pr['homeTeam'].get('gameProjection')} / away {pr['awayTeam'].get('gameProjection')}")
    for side in s.get("injuries") or []:
        ab = side["team"]["abbreviation"]
        inj = [f"{i['athlete']['displayName']} ({i['athlete'].get('position', {}).get('abbreviation', '')}) "
               f"{(i.get('details') or {}).get('fantasyStatus', {}).get('abbreviation') or i.get('status')}"
               for i in side.get("injuries", [])]
        if inj:
            print(f"  inj {ab}: " + "; ".join(inj))


def board(sports):
    today = et_now().date()
    for sport in sports:
        days = [today + timedelta(days=i) for i in range(BOARD_DAYS.get(sport, 1))]
        for day in days:
            try:
                sb = scoreboard(sport, day)
            except Exception as e:
                print(f"[{sport}] scoreboard error {e}"); continue
            for ev in sb.get("events", []):
                comp = ev["competitions"][0]
                if comp["status"]["type"]["state"] != "pre":
                    continue
                try:
                    compact(sport, ev) if sport == "cbb" else detail(sport, ev["id"], ev["date"])
                except Exception as e:
                    print(f"{ev['id']} error {e}")


# ---------------------------------------------------------------- pick
def price_for(m, market, side):
    if market == "spread":
        line = m["home_spread"] if side == "home" else -m["home_spread"]
        return line, m["home_spread_odds" if side == "home" else "away_spread_odds"]
    if market == "total":
        return m["total"], m["over_odds" if side == "over" else "under_odds"]
    if market == "ml":
        return None, m["home_ml" if side == "home" else "away_ml"]
    raise ValueError("market must be spread, total or ml")


def stake(p):
    u = round(float(p.get("units", 1)), 2)
    if not MIN_UNITS <= u <= MAX_UNITS:
        sys.exit(f"units must be {MIN_UNITS}-{MAX_UNITS}")
    return u


def leg(p):
    """Validate one bet against ESPN right now and return its locked details."""
    sport, event, market, side = p["sport"].lower(), str(p["event"]), p["market"].lower(), p["side"].lower()
    ok_sides = {"spread": ("home", "away"), "ml": ("home", "away"), "total": ("over", "under")}
    if side not in ok_sides.get(market, ()):
        sys.exit(f"bad side {side} for {market}")
    s = summary(sport, event)
    comp, t = teams(s)
    state = comp["status"]["type"]["state"]
    tip = datetime.fromisoformat(comp["date"].replace("Z", "+00:00"))
    if state != "pre" or tip <= datetime.now(timezone.utc):
        sys.exit(f"game already started ({state}); not allowed")
    m = market_of(dk(s))
    if not m:
        sys.exit("no DraftKings line on ESPN yet")
    line, odds = price_for(m, market, side)
    if odds is None or (market != "ml" and line is None):
        sys.exit("DK price missing for that market")
    team = t[side]["abbr"] if side in ("home", "away") else None
    label = f"{team} {fmt(line)}" if market == "spread" else (f"{team} ML" if market == "ml" else f"{side.title()} {line:g}")
    return {"sport": sport, "event": event, "game": f"{t['away']['abbr']} @ {t['home']['abbr']}", "tip": comp["date"],
            "market": market, "side": side, "pick": label, "line": line, "odds": odds,
            "result": None, "close_line": None, "close_odds": None, "final": None}


def now_z():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def pick(arg):
    p = json.loads(arg)
    if not p.get("reason"):
        sys.exit("reason required")
    d = load()
    day = et_now().strftime("%Y-%m-%d")
    sport, event, market = p["sport"].lower(), str(p["event"]), p["market"].lower()
    singles = [x for x in d["picks"] if x.get("type", "single") == "single"]
    if any(x["event"] == event and x["market"] == market for x in singles):
        sys.exit("already have a pick in this game and market")
    if sum(1 for x in singles if x["sport"] == sport and x["day"] == day) >= MAX_PER_DAY:
        sys.exit(f"already {MAX_PER_DAY} {sport} picks today")
    u = stake(p)
    rec = {"id": f"{event}-{market}", "type": "single", "day": day, **leg(p), "units": u,
           "confidence": p.get("confidence"), "reason": p["reason"][:600], "locked_at": now_z(), "profit": None, "flat": None}
    d["picks"].append(rec)
    save(d)
    print(f"LOCKED {rec['sport'].upper()} {rec['game']}: {rec['pick']} ({fmt(rec['odds'])}) {u}u")


def to_dec(o):
    return 1 + payout(o)


def to_amer(dec):
    return round((dec - 1) * 100) if dec >= 2 else round(-100 / (dec - 1))


def parlay(arg):
    p = json.loads(arg)
    if not p.get("reason"):
        sys.exit("reason required")
    legs_in = p.get("legs") or []
    if not 2 <= len(legs_in) <= 4:
        sys.exit("parlays need 2-4 legs")
    if len({str(x["event"]) for x in legs_in}) != len(legs_in):
        sys.exit("each leg must be a different game (no same-game parlays)")
    d = load()
    day = et_now().strftime("%Y-%m-%d")
    if sum(1 for x in d["picks"] if x.get("type") == "parlay" and x["day"] == day) >= MAX_PARLAYS_PER_DAY:
        sys.exit("already have today's parlay")
    u = stake(p)
    legs = [leg(x) for x in legs_in]
    dec = 1.0
    for x in legs:
        dec *= to_dec(x["odds"])
    rec = {"id": f"parlay-{day}-{len([x for x in d['picks'] if x.get('type') == 'parlay']) + 1}", "type": "parlay",
           "sport": legs[0]["sport"] if len({x["sport"] for x in legs}) == 1 else "mixed", "day": day,
           "game": " + ".join(x["game"] for x in legs), "tip": min(x["tip"] for x in legs), "market": "parlay",
           "pick": f"{len(legs)}-leg parlay: " + " / ".join(x["pick"] for x in legs), "legs": legs,
           "odds": to_amer(dec), "line": None, "units": u, "confidence": p.get("confidence"), "reason": p["reason"][:600],
           "locked_at": now_z(), "result": None, "profit": None, "flat": None, "close_line": None, "close_odds": None, "final": None}
    d["picks"].append(rec)
    save(d)
    print(f"LOCKED PARLAY {rec['pick']} ({fmt(rec['odds'])}) {u}u")


# ---------------------------------------------------------------- grade
def payout(odds):
    return odds / 100 if odds > 0 else 100 / -odds


def extras_today(d, day):
    return sum(1 for x in d["picks"] if x.get("type") in ("prop", "other") and x["day"] == day)


def pre_game(sport, event):
    s = summary(sport, event)
    comp, t = teams(s)
    tip = datetime.fromisoformat(comp["date"].replace("Z", "+00:00"))
    if comp["status"]["type"]["state"] != "pre" or tip <= datetime.now(timezone.utc):
        sys.exit("game already started; not allowed")
    return s, comp, t


def self_priced(p, kind):
    """Common checks for bets whose DK price Claude reads off DraftKings itself (no free feed for these)."""
    for k in ("reason", "odds", "source"):
        if p.get(k) in (None, ""):
            sys.exit(f"{k} required")
    o = int(p["odds"])
    if -2000 > o or (-100 < o < 100) or o > 20000:
        sys.exit("odds must be American, e.g. -115 or +240")
    d = load()
    day = et_now().strftime("%Y-%m-%d")
    if extras_today(d, day) >= MAX_EXTRAS_PER_DAY:
        sys.exit(f"already {MAX_EXTRAS_PER_DAY} props/other bets today")
    sport, event = p["sport"].lower(), str(p["event"])
    s, comp, t = pre_game(sport, event)
    return d, day, sport, event, comp, t, o


def prop(arg):
    p = json.loads(arg)
    stat, side = p["stat"].lower(), p["side"].lower()
    if stat not in PROP_STATS:
        sys.exit("stat must be one of: " + ", ".join(PROP_STATS))
    if side not in ("over", "under", "yes", "no") or (stat == "anytime_td") != (side in ("yes", "no")):
        sys.exit("side: over/under (or yes/no for anytime_td)")
    if stat != "anytime_td" and p.get("line") is None:
        sys.exit("line required")
    d, day, sport, event, comp, t, o = self_priced(p, "prop")
    line = None if stat == "anytime_td" else float(p["line"])
    label = f"{p['player']} {'anytime TD' if side == 'yes' else 'no TD' if side == 'no' else side.title() + ' ' + format(line, 'g') + ' ' + stat.replace('_', ' ')}"
    rec = {"id": f"prop-{event}-{len(d['picks']) + 1}", "type": "prop", "sport": sport, "event": event, "day": day,
           "game": f"{t['away']['abbr']} @ {t['home']['abbr']}", "tip": comp["date"], "market": "prop",
           "player": p["player"], "stat": stat, "side": side, "line": line, "pick": label, "odds": o,
           "units": stake(p), "confidence": p.get("confidence"), "reason": p["reason"][:600], "source": str(p["source"])[:200],
           "price_check": "self-reported", "locked_at": now_z(), "result": None, "profit": None, "actual": None,
           "close_line": None, "close_odds": None, "final": None}
    d["picks"].append(rec)
    save(d)
    print(f"LOCKED PROP {rec['game']}: {label} ({fmt(o)}) {rec['units']}u")


def other(arg):
    p = json.loads(arg)
    if not p.get("desc"):
        sys.exit("desc required (exactly what the bet is, as DK words it)")
    d, day, sport, event, comp, t, o = self_priced(p, "other")
    rec = {"id": f"other-{event}-{len(d['picks']) + 1}", "type": "other", "sport": sport, "event": event, "day": day,
           "game": f"{t['away']['abbr']} @ {t['home']['abbr']}", "tip": comp["date"], "market": "other",
           "pick": p["desc"][:120], "odds": o, "line": None, "units": stake(p), "confidence": p.get("confidence"),
           "reason": p["reason"][:600], "source": str(p["source"])[:200], "price_check": "self-reported",
           "locked_at": now_z(), "result": None, "profit": None, "settle_note": None,
           "close_line": None, "close_odds": None, "final": None}
    d["picks"].append(rec)
    save(d)
    print(f"LOCKED OTHER {rec['game']}: {rec['pick']} ({fmt(o)}) {rec['units']}u")


def settle(arg):
    p = json.loads(arg)
    d = load()
    x = next((x for x in d["picks"] if x["id"] == p["id"]), None)
    if not x or x.get("type") != "other":
        sys.exit("no such 'other' bet")
    if x["result"]:
        sys.exit("already settled")
    if p["result"] not in ("win", "loss", "push", "void") or not p.get("note"):
        sys.exit("result win/loss/push/void and a note with the deciding stat are required")
    comp, t = teams(summary(x["sport"], x["event"]))
    if not comp["status"]["type"].get("completed") and p["result"] != "void":
        sys.exit("game not final yet")
    x["final"] = f"{t['away']['abbr']} {t['away']['score']} - {t['home']['abbr']} {t['home']['score']}"
    x["result"], x["settle_note"] = p["result"], p["note"][:300]
    x["profit"] = round(x["units"] * payout(x["odds"]), 3) if p["result"] == "win" else (-x["units"] if p["result"] == "loss" else 0.0)
    save(d)
    print(f"SETTLED {x['id']}: {x['result']} {x['profit']}u")


def norm(n):
    import unicodedata
    n = unicodedata.normalize("NFKD", n).encode("ascii", "ignore").decode().lower()
    for suf in (" jr.", " jr", " sr.", " iii", " ii", " iv"):
        n = n.replace(suf, "")
    return "".join(ch for ch in n if ch.isalnum())


def box_stats(s):
    """{normalized player name: {stat: number}} from an ESPN summary's box score."""
    keep_split = {"fieldGoalsMade", "threePointFieldGoalsMade", "freeThrowsMade", "completions", "passingAttempts"}
    td_keys = {"rushingTouchdowns", "receivingTouchdowns", "kickReturnTouchdowns", "puntReturnTouchdowns",
               "interceptionTouchdowns", "defensiveTouchdowns"}
    out = {}
    for team in (s.get("boxscore") or {}).get("players", []):
        for g in team.get("statistics", []):
            keys = g.get("keys") or []
            for a in g.get("athletes", []):
                if not a.get("stats"):
                    continue  # did not play
                me = out.setdefault(norm(a["athlete"]["displayName"]), {"scoring_tds": 0.0})
                for k, v in zip(keys, a["stats"]):
                    if "-" in k or "/" in k:   # "made-attempted" style pairs
                        for nm, pv in zip(k.replace("/", "-").split("-"), v.replace("/", "-").split("-")):
                            if nm in keep_split:
                                try:
                                    me[nm] = float(pv)
                                except ValueError:
                                    pass
                        continue
                    try:
                        val = float(v)
                    except ValueError:
                        continue
                    if g.get("name") == "passing" and k == "interceptions":
                        me["interceptions_thrown"] = val
                        continue
                    if k in td_keys:
                        me["scoring_tds"] += val
                    me[k] = val
                if "threePointFieldGoalsMade" in me:
                    me["threes"] = me["threePointFieldGoalsMade"]
    return out


def grade_prop(x):
    try:
        s = summary(x["sport"], x["event"])
    except Exception as e:
        print(f"{x['id']} error {e}"); return False
    comp, t = teams(s)
    st = comp["status"]["type"]
    if st.get("name") in ("STATUS_POSTPONED", "STATUS_CANCELED"):
        x["result"], x["profit"] = "void", 0.0; return True
    if not st.get("completed"):
        return False
    x["final"] = f"{t['away']['abbr']} {t['away']['score']} - {t['home']['abbr']} {t['home']['score']}"
    me = box_stats(s).get(norm(x["player"]))
    if me is None:   # didn't play (or name not found): DK voids props for players who don't play
        x["result"], x["profit"], x["actual"] = "void", 0.0, "did not play / not in box score"; return True
    val = sum(me.get(k, 0) for k in PROP_STATS[x["stat"]])
    x["actual"] = val
    if x["side"] in ("yes", "no"):
        v = (1 if val >= 1 else -1) * (1 if x["side"] == "yes" else -1)
    else:
        v = (val - x["line"]) * (1 if x["side"] == "over" else -1)
    x["result"] = "win" if v > 0 else ("loss" if v < 0 else "push")
    x["profit"] = round(x["units"] * payout(x["odds"]) if v > 0 else (-x["units"] if v < 0 else 0.0), 3)
    return True


def grade_leg(x):
    """Fill result/close/final on one bet (single or parlay leg). Returns True once decided."""
    if x["result"]:
        return True
    try:
        s = summary(x["sport"], x["event"])
    except Exception as e:
        print(f"{x['event']} error {e}"); return False
    comp, t = teams(s)
    st = comp["status"]["type"]
    m = market_of(dk(s)) if st.get("state") != "pre" else None
    if m:  # after tip ESPN's pickcenter holds DK's closing line
        cl, co = price_for(m, x["market"], x["side"])
        x["close_line"], x["close_odds"] = cl, co
    if st.get("name") in ("STATUS_POSTPONED", "STATUS_CANCELED"):
        x["result"] = "void"; return True
    if not st.get("completed"):
        return False
    hs, as_ = float(t["home"]["score"]), float(t["away"]["score"])
    x["final"] = f"{t['away']['abbr']} {as_:g} - {t['home']['abbr']} {hs:g}"
    if x["market"] == "spread":
        mine, theirs = (hs, as_) if x["side"] == "home" else (as_, hs)
        v = mine + x["line"] - theirs
    elif x["market"] == "ml":
        mine, theirs = (hs, as_) if x["side"] == "home" else (as_, hs)
        v = mine - theirs
    else:
        v = (hs + as_ - x["line"]) * (1 if x["side"] == "over" else -1)
    x["result"] = "win" if v > 0 else ("loss" if v < 0 else "push")
    return True


def grade():
    d = load()
    n = 0
    for x in d["picks"]:
        if x["result"]:
            continue
        if x.get("type") == "other":
            continue   # settled by hand with `settle`
        if x.get("type") == "prop":
            if grade_prop(x):
                n += 1
            continue
        if x.get("type") == "parlay":
            done = [grade_leg(l) for l in x["legs"]]
            res = [l["result"] for l in x["legs"]]
            if "loss" in res:
                x["result"], x["profit"] = "loss", -x["units"]
            elif all(done):
                live = [l for l in x["legs"] if l["result"] == "win"]
                if not live:
                    x["result"], x["profit"] = "push", 0.0
                else:
                    dec = 1.0
                    for l in live:
                        dec *= to_dec(l["odds"])
                    x["result"], x["profit"] = "win", round(x["units"] * (dec - 1), 3)
            if x["result"]:
                n += 1
            continue
        if not grade_leg(x):
            continue
        r = x["result"]
        x["flat"] = round(payout(x["odds"]) if r == "win" else (-1.0 if r == "loss" else 0.0), 3)
        x["profit"] = round(x["flat"] * x.get("units", 1), 3)
        n += 1
    save(d)
    print(f"graded {n}")


# ---------------------------------------------------------------- stats
def clv_points(x):
    """Points of line value vs DK close (positive = beat the close). Spreads/totals only."""
    if x["close_line"] is None or x["market"] == "ml":
        return None
    diff = x["line"] - x["close_line"]
    return diff if (x["market"] == "spread" or x["side"] == "under") else -diff


def stats(picks):
    out = {}
    for key in ("all", *PATHS):
        g = [dict(x, profit=x.get("flat", x["profit"])) for x in picks if x.get("type", "single") == "single"
             and x["result"] in ("win", "loss", "push") and (key == "all" or x["sport"] == key)]
        w = sum(x["result"] == "win" for x in g); l = sum(x["result"] == "loss" for x in g); pu = sum(x["result"] == "push" for x in g)
        u = sum(x["profit"] for x in g)
        n = len(g)
        roi = u / n if n else 0.0
        sd = (sum((x["profit"] - roi) ** 2 for x in g) / (n - 1)) ** 0.5 if n > 1 else 0.0
        se = sd / math.sqrt(n) if n else 0.0
        c = [v for v in (clv_points(x) for x in picks if x.get("type", "single") == "single" and (key == "all" or x["sport"] == key)) if v is not None]
        real = sum(x["profit"] or 0 for x in picks if key == "all" or x["sport"] == key)
        out[key] = {"n": n, "w": w, "l": l, "p": pu, "units": round(u, 2), "roi": round(roi * 100, 1),
                    "luck": round(2 * se * 100, 1), "win_pct": round(100 * w / (w + l), 1) if w + l else None,
                    "clv_n": len(c), "clv_avg": round(sum(c) / len(c), 2) if c else None,
                    "beat_close": sum(v > 0 for v in c), "pending": sum(1 for x in picks if not x["result"] and (key == "all" or x["sport"] == key)),
                    "real_units": round(real, 2)}
    out["bankroll"] = round(BANKROLL + out["all"]["real_units"], 2)
    for kind in ("prop", "other"):
        g = [x for x in picks if x.get("type") == kind and x["result"] in ("win", "loss", "push")]
        out[kind + "s"] = {"n": len(g), "w": sum(x["result"] == "win" for x in g), "l": sum(x["result"] == "loss" for x in g),
                           "units": round(sum(x["profit"] for x in g), 2)}
    out["parlays"] = {"n": sum(1 for x in picks if x.get("type") == "parlay" and x["result"]),
                      "w": sum(1 for x in picks if x.get("type") == "parlay" and x["result"] == "win"),
                      "units": round(sum(x["profit"] or 0 for x in picks if x.get("type") == "parlay"), 2)}
    return out


def review():
    picks = load()["picks"]
    done = [x for x in picks if x["result"] in ("win", "loss", "push")]
    def line(name, g):
        if not g:
            return
        w = sum(x["result"] == "win" for x in g); l = sum(x["result"] == "loss" for x in g)
        u = sum(x["profit"] for x in g); risk = sum(x["units"] for x in g)
        c = [v for v in (clv_points(x) for x in g if x.get("type", "single") == "single") if v is not None]
        clv = f"  CLV avg {sum(c) / len(c):+.2f} pts over {len(c)}" if c else ""
        print(f"  {name:28s} {w}-{l}  {u:+.2f}u on {risk:.1f}u risked{clv}")
    def bucket(title, key):
        print(title)
        for k in sorted({key(x) for x in done}, key=str):
            line(str(k), [x for x in done if key(x) == k])
    print(f"{len(done)} graded bets (under ~100 per group, treat every split as noise)")
    bucket("By sport", lambda x: x["sport"])
    bucket("By bet type", lambda x: x.get("type", "single") + ("" if x.get("type", "single") != "single" else "/" + x["market"]))
    bucket("Favorite vs underdog (singles)", lambda x: "n/a" if x.get("type", "single") != "single" else
           ("over" if x["side"] == "over" else "under" if x["side"] == "under" else "dog" if (x["line"] or 0) > 0 or x["odds"] > 0 else "favorite"))
    bucket("By stake", lambda x: "under 1u" if x["units"] < 1 else "1u" if x["units"] == 1 else "over 1u")
    bucket("By confidence", lambda x: "none" if not x.get("confidence") else f"{int(x['confidence']) // 5 * 5}-{int(x['confidence']) // 5 * 5 + 4}%")
    c = [(x["pick"], clv_points(x)) for x in picks if x.get("type", "single") == "single" and clv_points(x) is not None]
    if c:
        print("Line value vs DK close, newest last:")
        for nm, v in c[-10:]:
            print(f"  {nm:28s} {v:+.1f} pts")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "stats"
    if cmd == "board":
        board([sys.argv[2]] if len(sys.argv) > 2 else ["nba", "nfl", "cfb", "nhl", "cbb"])
    elif cmd == "game":
        detail(sys.argv[2], sys.argv[3])
    elif cmd == "pick":
        pick(sys.argv[2])
    elif cmd in ("prop", "other", "settle"):
        {"prop": prop, "other": other, "settle": settle}[cmd](sys.argv[2])
    elif cmd == "parlay":
        parlay(sys.argv[2])
    elif cmd == "review":
        review()
    elif cmd == "grade":
        grade()
    else:
        print(json.dumps(stats(load()["picks"]), indent=1))
