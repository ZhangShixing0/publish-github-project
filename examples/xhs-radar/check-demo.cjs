#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { chromium, devices } = require('playwright');

const repository = 'https://github.com/ZhangShixing0/xhs-radar';
const destination = 'https://zhangshixing0.github.io/xhs-radar/?sample=five-keywords';
const linkText = '打开五词实测：去掉一个词，会漏掉多少篇笔记？';
const thirdKeyword = '考研 数学 看答案会 自己做不会';
const expectedRanks = [
  ['考研 数学 真题 复盘', 'Rank #8'],
  ['考研 数学 看答案会 自己做不会', 'Rank #7'],
  ['考研 数学 错题 复盘 耗时', 'Rank #6'],
  ['考研 数学 真题 二刷', 'Rank #11'],
];

async function checkDemo(browser, directory, name, options) {
  const context = await browser.newContext({ ...options, locale: 'en-US', acceptDownloads: false });
  try {
    const readme = await context.newPage();
    const response = await readme.goto(repository, { waitUntil: 'domcontentloaded' });
    assert(response.ok(), `GitHub returned ${response.status()}`);
    const entry = readme.locator('article').getByRole('link', { name: linkText, exact: true });
    assert.equal(await entry.getAttribute('href'), destination);
    const touch = Boolean(options.hasTouch);
    const opensTab = await entry.getAttribute('target') === '_blank';
    const pageReady = opensTab ? context.waitForEvent('page') : Promise.resolve(readme);
    const [demo] = await Promise.all([pageReady, touch ? entry.tap() : entry.click()]);
    await demo.waitForURL(destination);
    const status = demo.locator('#status');
    await demo.waitForFunction(() => document.getElementById('hits-total').textContent === '100');
    const before = await status.innerText();
    assert.equal(before, '77 distinct posts · 100 search hits · 17 multi-keyword');

    const note = demo.locator('details[data-post="P008"][open]');
    const ranks = await note.locator('li').evaluateAll(rows =>
      rows.map(row => Array.from(row.children, cell => cell.textContent)));
    assert.deepEqual(ranks, expectedRanks);

    const keywords = demo.locator('#query-list input');
    assert.equal(await keywords.count(), 5);
    const third = keywords.nth(2);
    assert.equal(await third.inputValue(), thirdKeyword);
    assert(await third.isChecked());
    if (touch) await third.tap();
    else await third.click();
    assert.equal(await third.isChecked(), false);
    const after = await status.innerText();
    assert.equal(await demo.locator('#posts-total').innerText(), '60');
    assert.equal(await demo.locator('#hits-total').innerText(), '80');
    const screenshot = `${name}-after-filter.png`;
    const top = demo.locator(touch ? '.totals' : '.mast');
    await top.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await demo.screenshot({ path: path.join(directory, screenshot), animations: 'disabled' });
    return { viewport: options.viewport, touchEmulation: touch, destination: demo.url(), before,
      ranksForP008: ranks, removedKeyword: await third.inputValue(), after, screenshot };
  } finally {
    await context.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, channel: { type: 'string' } } });
  if (!values.out) throw new Error('Usage: node check-demo.cjs --out <directory> [--channel msedge]');
  await fs.mkdir(values.out, { recursive: true });
  const directory = await fs.mkdtemp(path.join(path.resolve(values.out), 'xhs-radar-'));
  const browser = await chromium.launch({ channel: values.channel });
  try {
    const desktop = await checkDemo(browser, directory, 'desktop', { viewport: { width: 1440, height: 960 } });
    const mobile = await checkDemo(browser, directory, 'mobile', {
      ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    });
    const report = { checkedAt: new Date().toISOString(), repository, linkText, desktop, mobile };
    await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(directory);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
