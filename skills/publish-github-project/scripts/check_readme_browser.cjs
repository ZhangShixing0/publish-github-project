'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const dns = require('node:dns').promises;
const net = require('node:net');
const {routeSource, selectRouteEntry, observeAssertions} = require('./readme_route.cjs');

const help = [
  'Usage: node check_readme_browser.cjs https://github.com/OWNER/REPO [options]',
  '       node check_readme_browser.cjs GITHUB_SOURCE (--link LABEL | --cover) --expect-url URL [--expect-text CSS TEXT]... [options]',
  'Options: --out NEW_DIR --channel msedge --allow-host demo.example.com',
].join('\n');
const timeout = 20000;
const profiles = [
  {name: 'desktop', viewport: {width: 1440, height: 960}, touch: false},
  {name: 'mobile', viewport: {width: 390, height: 844}, touch: true},
];
const kinds = ['language', 'cover', 'demo'];
const githubDomains = ['github.com', 'github.io', 'githubassets.com', 'githubusercontent.com'];
const mediaFile = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|pdf|mp[34]|webm|zip|gz|tar|exe|dmg|apk|csv|jsonl?)(?:$|\/)/i;
const imageFile = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i;

function parseRepository(value) {
  const url = new URL(value);
  if (url.origin !== 'https://github.com' || url.username || url.password ||
      !/^\/[a-z\d-]+\/[\w.-]+\/?$/i.test(url.pathname) || /\/(?:\.|\.\.)\/?$/.test(url.pathname)) {
    throw new Error('Expected a public https://github.com/OWNER/REPO URL.');
  }
  return url.origin + url.pathname.replace(/\/$/, '');
}

function parseArgs(args) {
  if (!args.length) throw new Error(help);
  const options = {hosts: []};
  const route = {assertions: []};
  const flags = new Set();
  let index = 1;
  function take() {
    const value = args[index++];
    if (!value || value.startsWith('--')) throw new Error(help);
    return value;
  }
  while (index < args.length) {
    const key = args[index++];
    if (flags.has(key) && key !== '--expect-text' && key !== '--allow-host') throw new Error('Duplicate ' + key);
    flags.add(key);
    switch (key) {
      case '--cover': route.cover = true; break;
      case '--link': route.link = take(); break;
      case '--expect-url': route.expectedUrl = new URL(take()).href; break;
      case '--expect-text': route.assertions.push({selector: take(), expected: take()}); break;
      case '--out': options.out = path.resolve(take()); break;
      case '--channel': options.channel = take(); break;
      case '--allow-host': options.hosts.push(take().toLowerCase()); break;
      default: throw new Error(help);
    }
  }
  if (route.link || route.cover || route.expectedUrl || route.assertions.length) {
    if (!route.expectedUrl || Boolean(route.link) === Boolean(route.cover)) {
      throw new Error('Supply one of --link or --cover and an --expect-url.');
    }
    const allowed = new Set(options.hosts);
    options.source = routeSource(args[0]);
    if (!navigationAllowed(options.source, allowed) || !navigationAllowed(route.expectedUrl, allowed)) {
      throw new Error('Source and expected destination must be allowed public read-only pages.');
    }
    options.route = route;
  } else {
    options.repository = parseRepository(args[0]);
  }
  return options;
}

function trustedHost(host) {
  return githubDomains.some(domain => host === domain || host.endsWith('.' + domain));
}

function readableUrl(value, extraHosts) {
  let url;
  try { url = new URL(value); } catch { return false; }
  return ['https:', 'http:'].includes(url.protocol) && !url.port && !url.username && !url.password &&
    (trustedHost(url.hostname) || extraHosts.has(url.hostname));
}

function publicIPv4(ip) {
  if (!net.isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113));
}

// Only explicitly added external domains are resolved. Pin an approved public address in Chromium.
async function browserArgs(hosts) {
  const rules = [];
  for (const host of new Set(hosts)) {
    if (host.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,63}$/.test(host) ||
        /\.(?:local|localhost|internal|test|invalid|onion)$/.test(host)) {
      throw new Error('Expected a public DNS name for --allow-host.');
    }
    if (trustedHost(host)) continue;
    const ips = await dns.resolve4(host);
    if (!ips.length || !ips.every(publicIPv4)) throw new Error('External host needs a public IPv4 address.');
    rules.push('MAP ' + host + ' ' + ips[0]);
  }
  return rules.length ? ['--host-resolver-rules=' + rules.join(',')] : [];
}

function navigationAllowed(value, extraHosts) {
  if (!readableUrl(value, extraHosts)) return false;
  const url = new URL(value);
  return url.hostname !== 'github.com' || !/^\/(?:login|logout|session|settings|notifications|new|apps\/[^/]+\/installations)(?:\/|$)|^\/[^/]+\/[^/]+\/(?:settings|delete|new|edit|fork|sponsors)(?:\/|$)/i.test(url.pathname);
}

function readmeKey(value, repository) {
  if (!value) return null;
  const url = new URL(value);
  const base = new URL(repository);
  const repoPath = base.pathname.toLowerCase();
  const actual = url.pathname.toLowerCase().replace(/\/$/, '');
  if (url.origin !== base.origin) return null;
  if (actual === repoPath) return 'readme.md';
  if (!actual.startsWith(repoPath + '/blob/')) return null;
  const tail = actual.slice(repoPath.length + 6);
  if (!/(?:^|\/)(?:readme(?:[._-][\w-]+)?\.(?:md|markdown)|(?:zh(?:-cn)?|en)\.md)$/.test(tail)) return null;
  return tail.slice(tail.indexOf('/') + 1);
}

function visibleDemoLabel(text) {
  if (/download|下载|比較|对照|compare (?:costs|results)|screenshots?|截图|录像|recording/i.test(text)) return 0;
  if (/\blive demo\b|\btry (?:the|our|it|a|my|now|out)\b|playground|交互演示|打开.{0,8}(?:实测|演示|体验)|在线(?:演示|体验)|立即体验/i.test(text)) return 3;
  if (/\bdemos?\b|try it|演示|试用|试玩|实测|体验/i.test(text)) return 2;
  return 0;
}

function chooseLinks(items, repository, currentUrl) {
  const current = readmeKey(currentUrl, repository);
  const language = items.find(item => {
    const edition = readmeKey(item.href, repository);
    return edition && edition !== current && /^(?:English|简体中文|繁體中文|中文|日本語|한국어|Español|Français|Deutsch|Português|Русский|EN|ZH(?:-CN)?)(?:\s*[([].*?[)\]])?$/i.test(item.text);
  });
  const hero = items.find(item => item.role === 'hero');
  const cover = hero && {...hero};
  if (cover && (cover.index == null || isImageTarget(cover))) cover.imageOnly = true;
  const demo = items.filter(item => item.index != null && item.text && !item.hasImage && !item.download &&
    !mediaFile.test(new URL(item.href).pathname) && item.rawHref && item.rawHref !== '#')
    .map(item => ({item, score: visibleDemoLabel(item.text)}))
    .filter(choice => choice.score).sort((a, b) => b.score - a.score)[0];
  return {language, cover, demo: demo && demo.item};
}

function isImageTarget(item) {
  if (!item.href) return true;
  const target = new URL(item.href);
  return target.hostname === 'camo.githubusercontent.com' || imageFile.test(target.pathname) ||
    [item.src, item.canonicalSrc].includes(item.href);
}

async function articleOn(page) {
  const article = page.locator('article.markdown-body:visible').first();
  await article.waitFor({timeout});
  return article;
}

async function inventory(article) {
  return article.evaluate(root => {
    const links = [...root.querySelectorAll('a[href]')];
    const result = links.map((a, index) => ({
      index, text: a.innerText.trim().replace(/\s+/g, ' '), href: a.href, rawHref: a.getAttribute('href'),
      hasImage: !!a.querySelector('img'), download: a.hasAttribute('download'),
    })).filter(item => links[item.index].getClientRects().length && /^https?:/i.test(item.href));
    const heading = [...root.querySelectorAll('h2')].find(e=>e.getBoundingClientRect().height>8);
    const images = [...root.querySelectorAll('img')];
    const hero = images.find(img => {
      if (heading && !(img.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      const {width, height} = img.getBoundingClientRect();
      const badge = /shields\.io|\/badges?\/|badge\.svg/i.test(img.currentSrc + ' ' + img.alt);
      return !badge && (width >= 140 && height >= 58 || /cover|hero|封面/i.test(img.alt + ' ' + img.src));
    });
    if (hero) {
      const a = hero.closest('a[href]');
      result.push({role:'hero', imageIndex:images.indexOf(hero), index: a ? links.indexOf(a) : null, href:a?.href || '', text:hero.alt || 'README cover',
        hasImage:true, src:hero.currentSrc, canonicalSrc:hero.dataset.canonicalSrc || ''});
    }
    return result;
  });
}

async function openSource(page, repository) {
  const res = await page.goto(repository, {waitUntil:'domcontentloaded', timeout:35000});
  if (!res || !res.ok()) throw new Error('Repository page returned HTTP ' + (res?.status() || 'unknown'));
  const article = await articleOn(page);
  await article.evaluate(async root => {
    const h = root.querySelector('h1') || root;
    const heading = [...root.querySelectorAll('h2')].find(e=>e.getBoundingClientRect().height>8);
    const opening = [...root.querySelectorAll('img')].filter(img=>!heading ||
      (img.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)).slice(0,8);
    // A GitHub lazy image can occupy zero pixels before it loads. Decode the actual DOM images.
    for (const img of opening) img.loading='eager';
    window.scrollBy({top:h.getBoundingClientRect().top - 78, behavior:'instant'});
    await Promise.race([Promise.all(opening.map(img=>img.decode().catch(()=>{}))),
      new Promise(resolve=>setTimeout(resolve,12000))]);
    window.scrollBy({top:h.getBoundingClientRect().top - 78, behavior:'instant'});
  });
  return article;
}

function shortError(error) {
  return String(error.message || error).split(/\r?\n/)[0].slice(0,300);
}

function reportUrl(value) {
  const u = new URL(value);
  u.username = ''; u.password = '';
  for (const key of [...u.searchParams.keys()]) {
    if (!['sample','lang','tab','view'].includes(key)) u.searchParams.set(key,'redacted');
  }
  return u.href;
}

function documentResponses(context) {
  const entries = [];
  context.on('response', response=>{
    if (!response.request().isNavigationRequest()) return;
    let owner=null;
    try {
      const frame=response.frame();
      if (frame!==frame.page().mainFrame()) return;
      owner=frame.page();
    } catch { /* A popup's initial network response can arrive before its frame exists. */ }
    entries.push({owner, url:response.url(), status:response.status()});
  });
  return entries;
}

async function inspectLink(context, source, article, repository, kind, item, allowed, responses, route) {
  const check = {kind, status:'missing', label:null, href:null, finalUrl:null, httpStatus:null, detail:''};
  if (route) Object.assign(check, {expectedUrl: reportUrl(route.expectedUrl), destinationMatches: null, assertions: []});
  if (!item) { check.detail = 'No matching README ' + kind + ' entry was found.'; return check; }
  check.label = item.text.slice(0,180);
  if (item.href) check.href = reportUrl(item.href);
  if (kind === 'cover') {
    const image = article.locator('img').nth(item.imageIndex);
    const loaded = await image.evaluate(img=>Promise.race([
      img.decode().then(()=>img.naturalWidth>0,()=>false),
      new Promise(resolve=>setTimeout(()=>resolve(false),5000)),
    ]));
    if (!loaded) { check.status='failed'; check.detail='The README cover image could not be decoded.'; return check; }
  }
  if (kind === 'cover' && item.imageOnly) {
    check.status = 'image-only'; check.detail = 'The cover is unlinked or opens its image file.'; return check;
  }
  if (!navigationAllowed(item.href, allowed)) {
    check.status = 'skipped'; check.detail = 'Outside the allowed public navigation hosts or not a read-only page.'; return check;
  }
  const start = source.url();
  const anchor = article.locator('a[href]').nth(item.index);
  const pagesBefore = new Set(context.pages());
  const responseStart = responses.length;
  const previousText = kind === 'language' ? await article.innerText() : null;
  const observed = new URL(item.href);
  let dest;
  try {
    if (await anchor.evaluate(a=>a.href) !== item.href) throw new Error('README link changed before click.');
    if (observed.href === start) throw new Error('Link points back to the current README.');
    // Record observers before clicking so a fast popup or same-page anchor is not missed.
    const onNavigation = Promise.any([
      source.waitForURL(u=>u.href !== start, {waitUntil:'commit',timeout}).then(()=>source),
      source.waitForEvent('popup',{timeout}).then(async popup=>{
        await popup.waitForURL(u=>/^https?:/.test(u.protocol),{waitUntil:'commit',timeout}); return popup;
      }),
    ]).catch(()=>null);
    if (await source.evaluate(()=>navigator.maxTouchPoints>0)) await anchor.tap({timeout});
    else await anchor.click({timeout});
    dest = await onNavigation;
    if (!dest) throw new Error('No document, popup or fragment navigation was observed.');
    await dest.waitForLoadState('domcontentloaded',{timeout});
    if (route && dest.url() !== route.expectedUrl) {
      // Some sites hand off to their final route in JavaScript after the first document loads.
      try {
        await dest.waitForURL(url => url.href === route.expectedUrl, {waitUntil:'domcontentloaded', timeout:3000});
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
      }
    }
    // A real navigation failure can still change the tab's URL in Chromium.
    if (await dest.evaluate(() => document.documentURI.startsWith('chrome-error:'))) {
      throw new Error('Destination did not load in the browser.');
    }
    const end = new URL(dest.url());
    if (!navigationAllowed(end.href, allowed)) throw new Error('Destination was blocked or is not a public read-only page.');
    check.finalUrl = reportUrl(end.href);
    const finalDocument = new URL(end.href);
    finalDocument.hash = '';
    const documentResponse = responses.slice(responseStart).findLast(response=>
      response.url===finalDocument.href && (response.owner===dest || !response.owner && dest!==source));
    if (documentResponse) check.httpStatus = documentResponse.status;
    if (check.httpStatus && check.httpStatus >= 400) throw new Error('Destination HTTP ' + check.httpStatus);
    if (kind === 'language') {
      if (readmeKey(end.href,repository) !== readmeKey(item.href,repository)) throw new Error('The requested README edition did not open.');
      await articleOn(dest);
      if (dest === source && !check.httpStatus) {
        await dest.waitForFunction(old=>Array.from(document.querySelectorAll('article.markdown-body')).some(a=>a.innerText.trim() && a.innerText!==old),previousText,{timeout});
      }
    }
    if (end.hash && end.origin+end.pathname+end.search === new URL(start).origin+new URL(start).pathname+new URL(start).search) {
      const id = decodeURIComponent(end.hash.slice(1));
      if (!await dest.evaluate(name=>!!(document.getElementById(name)||document.getElementById('user-content-'+name)||document.getElementsByName(name).length),id)) {
        throw new Error('The fragment changed, but there is no corresponding section.');
      }
    }
    await dest.locator('body').waitFor({state:'visible',timeout});
    if (!(await dest.locator('body').innerText({timeout})).trim() && !await dest.locator('canvas,svg,img,video,iframe').count()) {
      throw new Error('Destination document is empty.');
    }
    if (route) {
      const initialMatch = dest.url() === route.expectedUrl;
      check.assertions = await observeAssertions(dest, route.assertions, initialMatch, timeout);
      check.finalUrl = reportUrl(dest.url());
      check.destinationMatches = dest.url() === route.expectedUrl;
      if (!check.destinationMatches) throw new Error('The link opened a different URL from the expected destination.');
      if (check.assertions.some(assertion => !assertion.passed)) {
        throw new Error('The expected destination opened, but its visible text did not match.');
      }
    }
    check.status = 'passed'; check.detail = 'Activated the README link and observed its destination.';
  } catch (error) {
    check.status = 'failed'; check.detail = shortError(error);
  } finally {
    if (route && dest && check.finalUrl) {
      try {
        const focus = route.assertions.length && check.assertions[0]?.passed
          ? dest.locator('css=' + route.assertions[0].selector).first()
          : dest.locator('article.markdown-body:visible h1, main h1:visible').first();
        if (await focus.count() && await focus.isVisible()) await focus.scrollIntoViewIfNeeded({timeout: 3000});
        await dest.screenshot({path:route.screenshotPath, animations:'disabled', timeout});
        check.screenshot = path.basename(route.screenshotPath);
      } catch (error) {
        check.status = 'failed';
        check.detail += ' Destination screenshot unavailable: ' + shortError(error);
      }
    }
    for (const tab of context.pages()) if (!pagesBefore.has(tab)) await tab.close().catch(()=>{});
  }
  return check;
}

function aggregate(checks) {
  if (checks.some(c=>c.status==='failed')) return 'failed';
  return checks.every(c=>c.status==='passed') ? 'passed' : 'partial';
}

async function screenProfile(browser, settings, profile) {
  const result = {...profile, screenshot:null, checks:[], status:'failed'};
  const extraHosts = new Set(settings.hosts);
  const context = await browser.newContext({
    viewport:profile.viewport, isMobile:profile.touch, hasTouch:profile.touch, deviceScaleFactor:profile.touch?2:1,
    ...(profile.touch ? {userAgent:'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36'} : {}),
    acceptDownloads:false, serviceWorkers:'block', locale:'en-US',
  });
  try {
    await context.routeWebSocket('**/*', ws=>ws.close());
    await context.route('**/*', async route=>{
      const req=route.request();
      if (!['GET','HEAD'].includes(req.method()) || !readableUrl(req.url(),extraHosts) ||
          (req.isNavigationRequest() && !navigationAllowed(req.url(),extraHosts))) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    const responses = documentResponses(context);
    let article = await openSource(page, settings.source || settings.repository);
    const sourceUrl = page.url();
    result.readmeUrl = reportUrl(sourceUrl);
    let requested;
    let selectionError;
    if (settings.route) {
      try {
        requested = selectRouteEntry(await inventory(article), settings.route);
        await article.locator('a[href]').nth(requested.index).scrollIntoViewIfNeeded({timeout});
      } catch (error) { selectionError = shortError(error); }
    }
    const screenshot = profile.name+'-readme.png';
    await page.screenshot({path:path.join(settings.out,screenshot),animations:'disabled',timeout});
    result.screenshot = screenshot;
    if (settings.route) {
      const kind = settings.route.cover ? 'cover' : 'link';
      if (selectionError) {
        result.checks.push({kind, status:'failed', label:settings.route.link || 'README cover',
          expectedUrl:reportUrl(settings.route.expectedUrl), href:null, finalUrl:null, httpStatus:null,
          destinationMatches:null, assertions:[], detail:selectionError});
        return result;
      }
      const route = {...settings.route, screenshotPath:path.join(settings.out, profile.name+'-destination.png')};
      const check = await inspectLink(context, page, article, null, kind, requested, extraHosts, responses, route);
      result.checks.push(check);
      result.status = check.status === 'passed' ? 'passed' : 'failed';
      return result;
    }
    for (const kind of kinds) {
      if (page.url()!==sourceUrl) article = await openSource(page,settings.repository);
      const found = chooseLinks(await inventory(article),settings.repository,page.url());
      result.checks.push(await inspectLink(context,page,article,settings.repository,kind,found[kind],extraHosts,responses));
    }
    result.status = aggregate(result.checks);
  } catch (error) { result.error=shortError(error); }
  finally { await context.close(); }
  return result;
}

async function run(settings) {
  let playwright;
  try { playwright=require('playwright'); } catch { throw new Error('Install the optional playwright package (1.48+) and its Chromium browser to run this check.'); }
  const args=await browserArgs(settings.hosts);
  const browser=await playwright.chromium.launch({channel:settings.channel,headless:true,args});
  const subject = settings.route ? {mode:'route', source:reportUrl(settings.source),
    expectedUrl:reportUrl(settings.route.expectedUrl), entry:settings.route.cover ? {cover:true} : {link:settings.route.link},
    expectedText:settings.route.assertions} : {repository:settings.repository};
  const report={schemaVersion:1,...subject,checkedAt:new Date().toISOString(),
    browser:{name:'Chromium',version:browser.version(),channel:settings.channel||'bundled'},profiles:[]};
  try {
    if (settings.out) {
      await fs.mkdir(path.dirname(settings.out),{recursive:true});
      try { await fs.mkdir(settings.out); } // Atomic claim: retain every previous result.
      catch (error) {
        if (error.code === 'EEXIST') throw new Error('Output already exists. Choose a new directory for this run.');
        throw error;
      }
    } else {
      settings.out = await fs.mkdtemp(path.join(os.tmpdir(),'readme-browser-'));
    }
    for(const profile of profiles) report.profiles.push(await screenProfile(browser,settings,profile));
  } finally { await browser.close(); }
  report.status=aggregate(report.profiles);
  await fs.writeFile(path.join(settings.out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  return report;
}

if (require.main===module) {
  if (process.argv.includes('--help') || process.argv.includes('-h')) console.log(help);
  else Promise.resolve().then(async ()=>{
    const settings=parseArgs(process.argv.slice(2));
    const report=await run(settings);
    console.log(report.status+' '+path.join(settings.out,'report.json'));
    if(report.status==='failed')process.exitCode=1;
  }).catch(error=>{console.error(shortError(error));process.exitCode=1;});
}

module.exports = {parseArgs,parseRepository,publicIPv4,readableUrl,navigationAllowed,readmeKey,chooseLinks,aggregate,inventory,inspectLink,documentResponses,run};
