# Basecamp Lineup: Show Archived Projects

A small Chrome extension that adds a **Show archived** button to the Basecamp Lineup.
When it's on, archived projects that have Lineup dates are drawn below the active
projects, lined up with the same week columns. Click a bar to open the project.

![Lineup with archived projects](docs/screenshot.png)

> Unofficial. Not affiliated with or endorsed by 37signals. It reads Basecamp's
> page markup, so a Basecamp redesign could break it.

## Install

**From a release (easiest)**
1. Download `basecamp-lineup-archived.zip` from the [latest release](../../releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.

**From source**
```
git clone https://github.com/lonelydimple/basecamp-lineup-archived.git
```
Then do steps 2-3 above, choosing the cloned folder.

Open your Lineup (`https://3.basecamp.com/<account>/lineup`) and click **Show archived**.

## How it works
- Reads your archived-projects list (`/projects/directory?view=inactive`), then each
  project's page for its Lineup start and end dates (6 requests at a time).
- Dates are cached in the browser, so later loads are instant. Shift-click the
  button to clear the cache and refresh.
- Archived projects with no Lineup dates are skipped.

## Privacy
The extension only runs on `3.basecamp.com`. It makes read-only requests to Basecamp
pages you can already see, sends nothing anywhere else, and stores the project list
and dates in your browser's local extension storage. It changes nothing in Basecamp.

## Development
No build step. Edit `content.js` / `content.css`, then click the reload icon on the
extension's card in `chrome://extensions`.

## Releasing
Bump `version` in `manifest.json`, update `CHANGELOG.md`, then:
```
git tag v1.0.1 && git push origin v1.0.1
```
The workflow in `.github/workflows/release.yml` builds the zip and attaches it to a new release.

## License
MIT
