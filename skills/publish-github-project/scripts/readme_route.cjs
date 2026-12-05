'use strict';

function routeSource(value) {
  const url = new URL(value);
  const profileOrRepo = /^\/[a-z\d-]+(?:\/[\w.-]+)?\/?$/i;
  const readmeFile = /^\/[a-z\d-]+\/[\w.-]+\/blob\/(?:[^/]+\/)+readme(?:[._-][\w-]+)?\.(?:md|markdown)$/i;
  if (url.origin !== 'https://github.com' || url.username || url.password ||
      !(profileOrRepo.test(url.pathname) || readmeFile.test(url.pathname))) {
    throw new Error('Source must be a public GitHub profile, repository or README file.');
  }
  return url.href;
}

function selectRouteEntry(items, route) {
  if (route.cover) {
    const hero = items.find(item => item.role === 'hero');
    if (!hero || hero.index == null) throw new Error('Could not find a linked README cover.');
    return hero;
  }
  const label = route.link.trim().replace(/\s+/g, ' ');
  const matches = items.filter(item => item.role !== 'hero' && item.text === label);
  if (matches.length !== 1) throw new Error('Expected one README link named "' + label + '"; found ' + matches.length + '.');
  return matches[0];
}

// Runs in the destination document. Only rendered elements can satisfy a text assertion.
function sampleVisibleText({definitions, waitForMatch}) {
  const normalize = text => text.trim().replace(/\s+/g, ' ');
  const results = definitions.map(({selector, expected}) => {
    const nodes = Array.from(document.querySelectorAll(selector)).filter(node =>
      node.getClientRects().length && node.checkVisibility({opacityProperty: true, visibilityProperty: true}));
    const observed = nodes.map(node => normalize(node.innerText ?? node.textContent ?? ''));
    const passed = observed.includes(normalize(expected));
    return {selector, expected, actual: passed ? normalize(expected) : (observed[0]?.slice(0, 300) ?? null), passed};
  });
  return waitForMatch && results.some(item => !item.passed) ? false : results;
}

async function observeAssertions(page, definitions, waitForMatch, timeout) {
  if (!definitions.length) return [];
  if (waitForMatch) {
    try {
      const result = await page.waitForFunction(sampleVisibleText, {definitions, waitForMatch: true}, {timeout});
      try { return await result.jsonValue(); } finally { await result.dispose(); }
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
    }
  }
  return page.evaluate(sampleVisibleText, {definitions, waitForMatch: false});
}

module.exports = {routeSource, selectRouteEntry, observeAssertions};
