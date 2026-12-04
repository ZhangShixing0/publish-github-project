# Check a public README in a browser

Use this for a GitHub repository URL when the user wants to see the page as a visitor or verify its links after publishing. The check opens the rendered README in a desktop browser and an emulated touch viewport. It captures the README and attempts the language switch, linked cover and text demo entry as separate actions.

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

## Read the evidence

Open `desktop-readme.png` and `mobile-readme.png` to inspect the README at each viewport. Read `report.json` to see what each action reached. A missing language switch, a cover that only opens an image or a destination outside the allowed hosts can produce a partial report. Exit status 0 includes these partial runs. A failed check or execution error exits with status 1.

For a functional claim about the demo itself, test the user-visible interaction separately, such as switching a filter and comparing the before/after totals. Retrieving the correct destination establishes that the link opened. It takes an interaction with the destination to establish what the product did there.
