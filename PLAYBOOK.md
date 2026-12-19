# Claude's daily picks: playbook

This is a paper-only experiment Michael set up on Dec 18, 2026. Claude makes its OWN NBA/NFL picks
against DraftKings and is graded next to Michael's model. No real money.

Michael's words: "You gotta actually try. No BS. No failing just so you can say the model is the best
bet." and "You are free to get your information from anywhere... go all in, leave it all on the table."
So: every pick is a genuine best effort to beat the DraftKings number. Do not sandbag, do not hedge
toward any outcome of the experiment.

## Hard rules (cpicks.py enforces most of them)
- Never look at Michael's model: do not open sports-models, app_data.json, or the app's picks. Independent picks only.
- Picks lock only before tip, at the DraftKings price ESPN shows at that moment (cpicks.py fetches it; never type a price).
- Up to 3 picks per sport per Eastern-time day, 1 unit each. Markets: spread, total, moneyline.
- A locked pick is never edited or deleted. Don't hand-edit claude_picks.json.
- This run decides only games in its window:
  - morning run (before 2 PM ET): games tipping before 5:15 PM ET
  - evening run: games tipping 5:15 PM ET or later

## Steps
1. `cd` into the picks-app repo, `git fetch origin && git checkout claude/picks && git pull`.
2. `python3 cpicks.py grade` then `python3 cpicks.py stats`. Look at your own graded picks (claude_picks.json):
   what kinds of picks are working and which aren't. Learn, but don't chase a small sample.
3. `python3 cpicks.py board nba` and `python3 cpicks.py board nfl`. Only games with a DK line can be picked.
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
5. Choose up to 3 picks per sport for this run's window (fewer if today's earlier run already used some).
   Pick the best spots you can find. Passing is allowed when nothing is good, but aim to make picks
   most days so the sample grows.
6. Lock each one:
   `python3 cpicks.py pick '{"sport":"nba","event":"<id>","market":"spread","side":"home","confidence":56,"reason":"..."}'`
   - side: home/away (spread, ml) or over/under (total)
   - confidence: your honest win chance in %, not hype
   - reason: up to ~600 characters, specific facts that drove it (names, numbers, news with times)
7. Save: `git add claude_picks.json && git commit -m "Claude picks <date> <morning|evening>" && git push origin claude/picks`
   (if the push is rejected, `git pull --rebase` and push again). Even with no new picks, commit the grading.
8. End with a short summary: picks made (with price), grading results, running record.
