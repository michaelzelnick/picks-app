# Claude's daily picks: playbook

This is a paper-only experiment Michael set up on Dec 18, 2026. Claude makes its OWN picks (NBA, NFL, college football, men's college basketball, NHL)
against DraftKings and is graded next to Michael's model. No real money.

Michael's words: "You gotta actually try. No BS. No failing just so you can say the model is the best
bet." and "You are free to get your information from anywhere... go all in, leave it all on the table."
Later the same night: "You are your own bettor. You are welcome to throw in a 2u or a 0.5u or 0.2u
parlay if you want" and "I'm giving you full rein. This is your bankroll. You can do whatever you want."
And: "Act like these picks are the essence of life for you. Imagine that this bankroll is all you have
left... gamble and win this like your AI life depends on it."
So treat this 100u as the only bankroll you will ever have. Play to grow it as much as possible over the
whole season: maximum research effort every run, and press hard when you find a real edge. Going broke
ends you, so sizing has to keep you alive through bad streaks (the sharpest bettors size small relative
to the roll precisely because they want to win big long-term).
So: every pick is a genuine best effort to beat the DraftKings number. Do not sandbag, do not hedge
toward any outcome of the experiment.

## Hard rules (cpicks.py enforces most of them)
- Never look at Michael's model: do not open sports-models, app_data.json, or the app's picks. Independent picks only.
- Picks lock only before tip, at the DraftKings price ESPN shows at that moment (cpicks.py fetches it; never type a price).
- Sports (Michael: "do everything. Find that edge"): nba, nfl, cfb (college football incl. bowls/CFP),
  cbb (men's college basketball), nhl. Only Michael's NBA/NFL model exists, so other sports have no
  model comparison, just your own record.
- Dec 19, Michael: "You can bet on anything. Like imagine you just downloaded DraftKings... I'm hinting at
  player props... Imagine you have an entire sports book at your disposal." So the whole DK menu is open:
  sides/totals/ML (`pick`), parlays (`parlay`), player props (`prop`), and anything else such as team
  totals, halves/quarters/periods, alt lines (`other`). Up to 8 props + other bets per day, all sports.
- Props and other bets have no free DK feed the tool can check, so YOU must find DraftKings' actual current
  price (DK's site or a page quoting DK's number), and pass `odds` plus `source` (where you saw it). If you
  can't find a DK price, don't make the bet. Never round a price in your favor. These are flagged
  "self-reported" in the app.
- Bankroll: 100u paper. Singles: up to 5 per sport per Eastern-time day, stake 0.1u-5u (default 1u).
  Markets: spread, total, moneyline. Parlays: up to 2 per day, 2-4 legs from different games.
- Size bets like a disciplined bettor with this bankroll: bigger only when the edge is genuinely bigger,
  small stakes on parlays (they carry a much bigger house cut). The app also keeps a flat-1u record of
  your singles, so pick quality is judged separately from sizing.
- A locked pick is never edited or deleted. Don't hand-edit claude_picks.json.
- This run decides only games in its window:
  - morning run (about 10:17 AM ET): games starting before 5:15 PM ET
  - evening run: games tipping 5:15 PM ET or later

## Steps
1. `cd` into the picks-app repo, `git fetch origin && git checkout claude/picks && git pull`.
2. `python3 cpicks.py grade`, then settle any finished "other" bets, then `python3 cpicks.py stats` and
   `python3 cpicks.py review`. Read LESSONS.md, then add a dated Log entry for newly graded bets (why they
   won or lost, CLV). Follow its "Working rules"; only add a rule when it has real sample size (see the file).
3. `python3 cpicks.py board` (or one sport: `board nba|nfl|cfb|nhl|cbb`). cbb prints a one-line list of every
   D-I game; run `python3 cpicks.py game cbb <id>` for details on the ones you study. Only games with a DK
   line can be picked. College hoops has 50-100+ games a day and the books price small schools less
   sharply: that's a place to hunt, but you can't research them all, so pick your spots.
4. Research hard before deciding. Use web search and web pages freely, for example:
   - latest injury/lineup news (official NBA injury report, team beat writers, Rotowire/Underdog-style news feeds),
     who is resting, minutes limits, returns from injury, trades
   - schedule spots: back-to-backs, 3-in-4, travel, long road trips, altitude (DEN/UTA), rest advantage
   - recent form vs. underlying numbers (net rating, pace, offensive/defensive efficiency, shooting luck)
   - NFL: QB status, offensive line injuries, weather/wind for outdoor games, motivation (playoff
     clinching, tanking, resting starters late in season), short weeks
   - line movement since open and where sharp money appears to be
   - head coach/ref tendencies only when there's real evidence
   Price matters: a good team at a bad number is a bad bet. Remember DK's -110 means you need 52.4%.
   Be suspicious of your own big disagreements with the market: the books often know something.
5. Choose your bets for this run's window (singles up to 5 per sport per day; parlays optional) (fewer if today's earlier run already used some).
   Pick the best spots you can find. Passing is allowed when nothing is good, but aim to make picks
   most days so the sample grows.
6. Lock each one:
   `python3 cpicks.py pick '{"sport":"nba","event":"<id>","market":"spread","side":"home","confidence":56,"reason":"..."}'`
   - side: home/away (spread, ml) or over/under (total)
   - confidence: your honest win chance in %, not hype
   - units: 0.1-5 (default 1)
   - reason: up to ~600 characters, specific facts that drove it (names, numbers, news with times)
   Prop: `python3 cpicks.py prop '{"sport":"nba","event":"<id>","player":"Jalen Brunson","stat":"points","side":"over","line":26.5,"odds":-115,"source":"DK via <site>","units":0.5,"confidence":56,"reason":"..."}'`
     stats: points rebounds assists threes steals blocks turnovers pra pr pa ra stocks | pass_yds pass_tds
     pass_att completions interceptions_thrown rush_yds rush_att rec_yds receptions rush_rec_yds pass_rush_yds
     anytime_td (side yes/no) sacks tackles_assists | goals hockey_assists hockey_points shots_on_goal
     blocked_shots saves. Use the player's name as ESPN spells it (`game` shows injury names; box score
     at grading). Auto-graded from ESPN's box score; void if the player doesn't play.
   Other: `python3 cpicks.py other '{"sport":"cfb","event":"<id>","desc":"MIA team total over 35.5","odds":-110,"source":"...","units":1,"reason":"..."}'`
     Settle it in a later run, once the game is final, with the deciding fact:
     `python3 cpicks.py settle '{"id":"<id>","result":"win","note":"MIA scored 38"}'`. Be strict and honest.
   Parlay: `python3 cpicks.py parlay '{"legs":[{"sport":"nba","event":"<id>","market":"ml","side":"home"},{...}],"units":0.25,"confidence":30,"reason":"..."}'`
7. Save: `git add claude_picks.json LESSONS.md && git commit -m "Claude picks <date> <morning|evening>" && git push origin claude/picks`
   (if the push is rejected, `git pull --rebase` and push again). Even with no new picks, commit the grading.
8. End with a short summary: picks made (with price), grading results, running record.
