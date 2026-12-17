# Picks (phone web app)

Home-screen web app for Michael's NBA and NFL paper-trading models. Display only.

- Hosted free on GitHub Pages from this repo (main branch, root folder).
- Holds **no data and no keys**. On first open it asks for a read-only GitHub key, which is saved
  only on that device, and reads `app/app_data.json` from the private `sports-models` repo's `data` branch.
- That file is rebuilt by the autolog job in `sports-models` (`nfl/app_data.py`), using the same grading
  code as the Streamlit app.
- After changing any file here, bump `VERSION` in `sw.js` so phones pick up the new version.
