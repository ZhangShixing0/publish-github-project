# Check public GitHub links in a browser

The checker opens a signed-out desktop browser and an emulated mobile touch viewport. Give it a public repository URL to inspect the README's language switch, cover and demo link. To follow a particular reader's path from a profile or README, supply the expected destination as well.

## Run the check

From the installed `publish-github-project` directory, use Node.js 20 or later, the `playwright` package and a Chromium browser. If they are already available to Node, run:

```shell
node scripts/check_readme_browser.cjs https://github.com/OWNER/REPO
```

The command prints the path to `report.json` in a fresh temporary directory. To keep the screenshots and report at a chosen location, pass `--out ../readme-check-01` with a directory that does not yet exist. To use an existing Microsoft Edge installation, append `--channel msedge`. The browser starts a fresh, signed-out session.

To install the optional dependency for this check, use a directory outside the skill package so its file manifest stays valid. On Windows with PowerShell and Edge:

```powershell
$browserDeps = Join-Path $env:TEMP 'publisher-browser-deps'
npm.cmd install --prefix "$browserDeps" --no-save --no-package-lock --ignore-scripts playwright@1.62.1
$env:NODE_PATH = Join-Path $browserDeps 'node_modules'
node scripts/check_readme_browser.cjs https://github.com/OWNER/REPO --out ../readme-check-01 --channel msedge
```

On macOS or Linux with Playwright Chromium:

```sh
browser_deps="$(mktemp -d)"
npm install --prefix "$browser_deps" --no-save --no-package-lock --ignore-scripts playwright@1.62.1
export NODE_PATH="$browser_deps/node_modules"
node "$NODE_PATH/playwright/cli.js" install chromium
node scripts/check_readme_browser.cjs https://github.com/OWNER/REPO --out ../readme-check-01
```

When working from a source checkout, prefix the script path with `skills/publish-github-project/`. GitHub and GitHub Pages are covered by default. For a demo hosted on another public domain, review its intended destination and add `--allow-host demo.example.org` with the actual hostname. Repeat the option for additional required public hosts.

## Check a specific destination

Start on a GitHub profile, a repository's main page, or a rendered README file under `/blob/`. Choose a named link with `--link` and its exact visible text, or choose the README cover with `--cover`. Set `--expect-url` to the full destination the author intends. Replace the example names and URLs below with the actual ones.

```shell
node scripts/check_readme_browser.cjs https://github.com/OWNER --link "Project name" --expect-url https://github.com/OWNER/PROJECT/blob/main/README.en.md
```

If the demo should open with specific data already loaded, use `--expect-text` with a CSS selector and the exact visible text expected in that element. Repeat it to check more than one value.

```shell
node scripts/check_readme_browser.cjs https://github.com/OWNER/PROJECT --cover --expect-url "https://OWNER.github.io/PROJECT/?sample=example" --expect-text "#result-count" "42"
```

The destination check compares the observed URL, including the query string and fragment, with the expected URL. Use the intended landing URL after redirects. Text checks match visible content with whitespace normalized. To test what happens when a reader changes a filter or presses a button inside the destination, perform the interaction separately.

## Read the evidence

Open `desktop-readme.png` and `mobile-readme.png` to see the source at each viewport. In a specific-destination check, look in `report.json` for the observed URL and the outcome of each requested text check. When a destination page was reached, the run also saves its screenshot. A wrong destination, missing link or unmet text check exits with status 1, including when the wrong page returned HTTP 200.

In a repository survey, the report records what the language, cover and demo entries opened. A missing entry, an image-only cover or a destination outside the allowed hosts can yield a partial report with exit status 0. Read the individual results. Failed checks and execution errors exit with status 1.
