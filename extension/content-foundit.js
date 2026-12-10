// Foundit India/Gulf adapter. Never report an application without visible confirmation.
(() => {
  'use strict';
  const portal = 'foundit';
  const match = globalThis.CareerPilotMatch;
  let busy = false;
  const isSearch = () => /\/search\//i.test(location.pathname);
  const isJob = () => /\/job\//i.test(location.pathname);
  const notify = message => chrome.runtime.sendMessage(message).catch(() => {});
  const text = selectors => selectors.map(s => document.querySelector(s)?.innerText?.trim()).find(Boolean) || '';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function scrape() {
    const links = [...document.querySelectorAll('a[href*="/job/"]')].map(a => a.href)
      .filter(url => /^https:\/\/(?:www\.)?(?:foundit\.in|founditgulf\.com)\/job\//i.test(url));
    return [...new Set(links.map(url => url.split('?')[0]))].slice(0, 40);
  }
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === 'SCRAPE_JOBS') respond({ urls: scrape() });
    if (message.type === 'APPLY_NOW') { apply().then(() => respond({ ok: true })); return true; }
  });
  if (isSearch()) {
    (async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await wait(attempt ? 1500 : 2500);
        const urls = scrape();
        if (urls.length || attempt === 4) { notify({ type: 'JOB_FOUND', urls }); break; }
      }
    })();
  }
  if (isJob()) setTimeout(apply, 3000);
  async function apply() {
    if (busy || !isJob()) return;
    busy = true;
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal }).catch(() => ({ ok: false }));
    if (!permission?.ok) return;
    const title = text(['h1', '[class*="jobTitle"]', '[class*="job-title"]']) || document.title.split('|')[0].trim();
    const company = text(['[itemprop="hiringOrganization"]', '[class*="companyName"]', '[class*="company-name"]']);
    const locationText = text(['[itemprop="jobLocation"]', '[class*="location"]']);
    const expText = text(['[class*="experience"]', '[class*="exp"]']);
    const salaryText = text(['[class*="salary"]']);
    const description = text(['[itemprop="description"]', '[class*="jobDescription"]', '[class*="job-description"]', '.job-description']);
    const stored = await chrome.storage.local.get(['settings_foundit', 'skills', 'minMatch']);
    const settings = stored.settings_foundit || {};
    settings.skills = settings.skills?.length ? settings.skills : stored.skills || [];
    const scoreResult = match.scoreDetails(description, settings.skills);
    const score = scoreResult.score;
    const fit = match.jobFitsProfile({ title, company, location: locationText, text: description, expText, salaryText }, settings);
    const job = { portal, title, company, location: locationText, description, score, url: location.href };
    if (!title || description.length < 80) {
      notify({ type: 'SKIPPED', ...job, reason: 'Foundit job details could not be verified' });
      notify({ type: 'PAGE_DONE' }); return;
    }

    const minMatch = Number(settings.minMatch ?? stored.minMatch) || 75;
    if (!fit.ok || score < minMatch) {
      notify({ type: 'SKIPPED', ...job, reason: fit.ok ? `Match ${score}% is below your ${minMatch}% minimum` : fit.reason, missingSkills: fit.missingSkills || scoreResult.missingSkills });
      notify({ type: 'PAGE_DONE' }); return;
    }
    if (await match.alreadyTracked(portal, job)) return;
    if (await match.maybeEmailDraft(portal, job)) return;
    const external = match.findExternalApplyControl(location.hostname.endsWith('founditgulf.com') ? 'founditgulf.com' : 'foundit.in');
    if (external) {
      await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', ...job });
      await chrome.runtime.sendMessage({ type: 'NEEDS_EXTERNAL_APPLY', ...job, externalApplyUrl: external.url || location.href, redirectUrl: external.redirectUrl || '', clickRequired: !!external.clickRequired });
      if (external.clickRequired && !external.redirectUrl) external.element.click();
      return;
    }
    const buttons = [...document.querySelectorAll('button, a')].filter(match.visible);
    const button = buttons.find(el => /^(quick apply|apply now|apply)$/i.test(match.norm(el.innerText)));
    if (!button) {
      notify({ type: 'SKIPPED', ...job, reason: 'No supported Apply button found on Foundit' });
      notify({ type: 'PAGE_DONE' }); return;
    }
    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', ...job });
    button.click();
    await wait(1800);
    await match.fillLocalAiFields(document);
    await wait(1700);
    if (/application submitted|application sent|applied successfully|you have applied/i.test(document.body.innerText)) {
      notify({ type: 'APPLIED', ...job });
    } else {
      notify({ type: 'SKIPPED', ...job, reason: 'Foundit application not confirmed; login, questions, or a manual step may be required' });
      notify({ type: 'PAGE_DONE' });
    }
  }
})();
