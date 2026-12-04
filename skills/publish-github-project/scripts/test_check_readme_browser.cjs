'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {
  parseArgs, parseRepository, readmeKey, chooseLinks, aggregate, readableUrl, publicIPv4,
  inventory, inspectLink, documentResponses,
} = require('./check_readme_browser.cjs');

const repo = 'https://github.com/example/notes';
const edition = repo + '/blob/main/README.en.md';
const demo = 'https://example.github.io/notes/';
const item = (index,text,href,other={}) => ({index,text,href,rawHref:href,...other});

test('accepts GitHub repository roots and an optional output directory', () => {
  assert.equal(parseRepository(repo+'/#readme'), repo);
  assert.throws(()=>parseRepository('https://example.org/example/notes'));
  assert.throws(()=>parseRepository('https://user@github.com/example/notes'));
  assert.throws(()=>parseRepository(repo+'/issues/3'));
  assert.equal(parseArgs([repo]).out,undefined);
  assert.equal(parseArgs([repo,'--out','new','--channel','msedge']).channel,'msedge');
});

test('identifies editions in this repository and excludes the active edition', () => {
  assert.equal(readmeKey(repo,repo),'readme.md');
  assert.equal(readmeKey(repo+'/blob/main/README.md',repo),'readme.md');
  assert.equal(readmeKey('https://github.com/other/notes/blob/main/README.en.md',repo),null);
  const links = [item(0,'中文',repo+'/blob/main/README.md'),item(1,'English',edition)];
  assert.equal(chooseLinks(links,repo,repo).language.index,1);
  assert.equal(chooseLinks(links,repo,edition).language.index,0);
});

test('classifies image-only covers separately and chooses visible demo text over downloads and fragments', () => {
  const result=chooseLinks([
    item(0,'Download the demo',demo+'sample.csv',{download:true}),
    item(1,'Demo',repo+'#',{rawHref:'#'}),
    item(2,'Try the demo now',demo),
    item(3,'Cover',repo+'/blob/main/cover.png',{role:'hero',hasImage:true}),
  ],repo,repo);
  assert.equal(result.demo.index,2);
  assert.equal(result.cover.imageOnly,true);
  assert.equal(chooseLinks([{role:'hero',index:null,href:'',text:'Cover'}],repo,repo).cover.imageOnly,true);
  assert.equal(chooseLinks([item(0,'Try the demo now',demo,{hasImage:true})],repo,repo).demo,undefined);
});

test('limits navigation hosts, distinguishes partial results, and preserves failure status', () => {
  const allowed=new Set(['demo.example.org']);
  assert.equal(readableUrl(demo,allowed),true);
  assert.equal(readableUrl('https://demo.example.org/start',allowed),true);
  assert.equal(readableUrl('https://github.com.example.org',allowed),false);
  assert.equal(readableUrl('http://127.0.0.1',allowed),false);
  assert.equal(readableUrl('https://user@github.com/org/repo',allowed),false);
  assert.equal(publicIPv4('192.168.1.5'),false);
  assert.equal(publicIPv4('1.1.1.1'),true);
  assert.equal(aggregate([{status:'passed'},{status:'missing'}]),'partial');
  assert.equal(aggregate([{status:'failed'},{status:'missing'}]),'failed');
});

// A local Playwright route supplies every response. No browser request reaches the Internet.
let chromium;
try { ({chromium}=require('playwright')); } catch { /* Optional browser dependency. */ }
test('clicks a second edition, a popup cover, a fragment, and reports broken links', {skip:!chromium}, async t=>{
  const browser=await chromium.launch({headless:true,channel:process.env.README_BROWSER_TEST_CHANNEL||undefined});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',async route=>{
    const u=new URL(route.request().url());
    let body='<article class="markdown-body"><h1>Notes</h1><a href="'+edition+'">English</a>'+
      '<a target="_blank" href="'+demo+'"><img alt="cover" src="/image.svg" width="320" height="120"></a>'+
      '<a href="#sample">Try the demo</a><a href="/missing">Missing demo</a>'+
      '<h2 id="sample">Sample input</h2></article>';
    if (u.href===edition) body='<article class="markdown-body"><h1>Notes in English</h1></article>';
    const svg=u.pathname==='/image.svg';
    if(svg)body='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"/>';
    if(u.hostname==='example.github.io')body='<main>Working demo</main>';
    await route.fulfill({status:u.pathname==='/missing'?404:200,contentType:svg?'image/svg+xml':'text/html',body});
  });
  const page=await context.newPage();
  const responses=documentResponses(context);
  async function open(){await page.goto(repo);return page.locator('article');}
  for(const kind of ['language','cover','demo']){
    const root=await open();const links=chooseLinks(await inventory(root),repo,repo);
    const check=await inspectLink(context,page,root,repo,kind,links[kind],new Set(),responses);
    assert.equal(check.status,'passed',JSON.stringify(check));assert.ok(check.finalUrl);
    if(kind==='demo')assert.equal(check.httpStatus,null);
  }
  const root=await open();
  const broken=(await inventory(root)).find(x=>x.text==='Missing demo');
  const check=await inspectLink(context,page,root,repo,'demo',broken,new Set(),responses);
  assert.equal(check.status,'failed');assert.equal(check.httpStatus,404);
  const fresh=await open();
  await fresh.locator('img').evaluate(img=>{img.src='/missing-cover.png';});
  const brokenCover=chooseLinks(await inventory(fresh),repo,repo).cover;
  const badImage=await inspectLink(context,page,fresh,repo,'cover',brokenCover,new Set(),responses);
  assert.equal(badImage.status,'failed');assert.match(badImage.detail,/image/);
  const target=await open();
  await target.locator('a').last().evaluate(a=>{a.target='_blank';});
  const popup=(await inventory(target)).find(x=>x.text==='Missing demo');
  const popupCheck=await inspectLink(context,page,target,repo,'demo',popup,new Set(),responses);
  assert.equal(popupCheck.status,'failed');assert.equal(popupCheck.httpStatus,404);
});
