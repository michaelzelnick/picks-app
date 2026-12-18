# Picks (phone web app)

Home-screen web app for Michael's NBA and NFL paper-trading models. Display only.

- Hosted free on GitHub Pages from this repo (main branch, root folder).
- Holds **no data and no keys**. On first open it asks for a read-only GitHub key, which is saved
  only on that device, and reads `app/app_data.json` from the private `sports-models` repo's `data` branch.
- That file is rebuilt by the autolog job in `sports-models` (`nfl/app_data.py`), using the same grading
  code as the Streamlit app.
- After changing any file here, bump `VERSION` in `sw.js` so phones pick up the new version.

## Test copy (dev)
`dev/` is a full copy of the app served at `/picks-app/dev/` ("Ski Mi Dev", orange DEV tag).
Make changes there first and check them on the phone. To ship, copy `dev/` files to the root
(except `manifest.webmanifest`, `index.html`'s app name, and `sw.js`'s VERSION), then bump VERSION.
The dev copy keeps its own saved settings (localStorage keys start with `dev:`).
