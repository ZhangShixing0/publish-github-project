'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {parseArgs, inventory, inspectLink, documentResponses} = require('./check_readme_browser.cjs');
const {selectRouteEntry, observeAssertions} = require('./readme_route.cjs');

const profile = 'https://github.com/example';
const repo = profile + '/notes';
const file = repo + '/blob/main/examples/sample/README.md';
const demo = 'https://example.github.io/notes/?sample=five-keywords';
const assertions = [{selector:'#posts-total', expected:'77'}, {selector:'#hits-total', expected:'100'}];

test('accepts a profile, repository and nested README for an explicit route', () => {
  for (const source of [profile, repo, file]) {
    const settings = parseArgs([source, '--expect-url', demo, '--link', 'Open sample', '--expect-text', '#hits-total', '100']);
    assert.equal(settings.source, source);
    assert.deepEqual(settings.route.assertions, [assertions[1]]);
  }
  assert.equal(parseArgs([file, '--cover', '--expect-url', demo]).route.cover, true);
  for (const source of ['https://example.com/example', repo+'/settings']) {
    assert.throws(() => parseArgs([source, '--cover', '--expect-url', demo]));
  }
  assert.throws(() => parseArgs([repo+'/issues/1', '--cover', '--expect-url', demo]));
  assert.throws(() => parseArgs([profile, '--link','Click','--cover','--expect-url',demo]));
  assert.throws(() => parseArgs([profile,'--expect-url',demo]));
  assert.throws(() => parseArgs([profile,'--link','Click']));
  assert.throws(() => parseArgs([profile,'--cover','--expect-url','http://127.0.0.1']));
  assert.deepEqual(parseArgs([repo]).hosts, []);
});

test('requires an unambiguous exact link or an actually linked cover', () => {
  const item = {index:3, text:'Try the demo', href:demo};
  assert.equal(selectRouteEntry([item], {link:'Try  the demo'}), item);
  assert.throws(() => selectRouteEntry([item], {link:'Try'}), /found 0/);
  assert.throws(() => selectRouteEntry([item,item], {link:item.text}), /found 2/);
  assert.throws(() => selectRouteEntry([{role:'hero', index:null}], {cover:true}), /linked README cover/);
});

let chromium;
try { ({chromium}=require('playwright')); } catch { /* Browser fixtures require the optional dependency. */ }
test('checks exact destinations and rendered sample data after real desktop clicks and mobile taps', {skip: !chromium}, async t => {
  const browser = await chromium.launch({headless:true, channel:process.env.README_BROWSER_TEST_CHANNEL || undefined});
  t.after(() => browser.close());
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'route-check-test-'));
  t.after(() => fs.rm(directory, {recursive:true, force:true}));

  for (const touch of [false, true]) {
    const context = await browser.newContext({isMobile:touch, hasTouch:touch});
    t.after(() => context.close());
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/hero.svg') return route.fulfill({contentType:'image/svg+xml',
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>'});
      if (url.hostname === 'github.com') {
        const html = '<article class="markdown-body"><h1>Source</h1>' +
          '<a href="'+demo+'">Open sample</a>' +
          '<a target="_blank" href="'+demo+'"><img src="/hero.svg" width="320" height="120" alt="cover"></a>' +
          '<a href="'+demo.replace('five-keywords','old')+'">Old sample</a>' +
          '<a href="https://example.github.io/not-found">Missing page</a></article>';
        return route.fulfill({contentType:'text/html', body:html});
      }
      const missing = url.pathname.endsWith('not-found');
      return route.fulfill({status:missing?404:200,contentType:'text/html',
        body:missing ? '<h1>Missing</h1>' : '<main><h1>Sample</h1><b id="posts-total">77</b>' +
        '<i hidden id="hidden">100</i><b id="hits-total">0</b>' +
        '<script>setTimeout(()=>document.getElementById("hits-total").textContent="100",120)</script></main>'});
    });
    const source = await context.newPage();
    const responses = documentResponses(context);
    async function click(sourceUrl, route, expectedUrl, definitions=[]) {
      await source.goto(sourceUrl);
      const root = source.locator('article');
      const entry = selectRouteEntry(await inventory(root), route);
      return inspectLink(context, source, root, null, route.cover ? 'cover' : 'link', entry, new Set(), responses, {
        expectedUrl, assertions:definitions, screenshotPath:path.join(directory, touch?'mobile.png':'desktop.png')});
    }
    for (const [sourceUrl, requested] of [[profile,{link:'Open sample'}],[repo,{cover:true}]]) {
      const result = await click(sourceUrl, requested, demo, assertions);
      assert.equal(result.status, 'passed', JSON.stringify(result));
      assert.equal(result.destinationMatches, true);
      assert.deepEqual(result.assertions.map(a=>a.actual), ['77','100']);
      assert.ok((await fs.stat(path.join(directory,result.screenshot))).size > 0);
    }
    const wrong = await click(file,{link:'Old sample'},demo);
    assert.equal(wrong.httpStatus, 200);
    assert.equal(wrong.finalUrl, demo.replace('five-keywords','old'));
    assert.equal(wrong.destinationMatches, false);
    assert.equal(wrong.status, 'failed');
    const missing = await click(file,{link:'Missing page'},'https://example.github.io/not-found');
    assert.equal(missing.httpStatus, 404);
    assert.equal(missing.status, 'failed');

    await source.goto(demo);
    const result = await observeAssertions(source,[{selector:'#hidden',expected:'100'}, {selector:'#posts-total',expected:'88'}],true,150);
    assert.deepEqual(result.map(a=>[a.actual,a.passed]), [[null,false],['77',false]]);
    if (!touch) {
      const incorrectTotals = await click(repo, {link:'Open sample'}, demo, [{selector:'#posts-total', expected:'88'}]);
      assert.equal(incorrectTotals.destinationMatches, true);
      assert.equal(incorrectTotals.status, 'failed');
      assert.equal(incorrectTotals.assertions[0].actual, '77');
    }
  }
});
