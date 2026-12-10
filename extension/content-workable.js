// Workable public job board adapter. Application forms stay on the company page
// and are handled by company-apply.js, which requires a verified match and tracker check.
(() => {
  'use strict';
  const portal = 'workable';
  const match = globalThis.CareerPilotMatch;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const notify = message => chrome.runtime.sendMessage(message).catch(() => {});
  const text = selectors => selectors.map(selector => document.querySelector(selector)?.innerText?.trim()).find(Boolean) || '';
  const isJobPage = () => /\/view\//i.test(location.pathname);
  const isListingPage = () => !isJobPage() && !/\/login|\/profile|\/terms/i.test(location.pathname);
  function scrape() {
    const links = [...document.querySelectorAll('a[href*="/view/"]')]
      .map(anchor => anchor.href.split('?')[0])
      .filter(url => /^https:\/\/jobs\.workable\.com\/view\//i.test(url));
    return [...new Set(links)].slice(0, 40);
  }
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === 'SCRAPE_JOBS') respond({ urls: scrape() });
    if (message.type === 'APPLY_NOW') { inspectJob().then(() => respond({ ok: true })); return true; }
  });

  if (isListingPage()) {
    (async () => {
      for (let attempt = 0; attempt < 6; attempt++) {
        await wait(attempt ? 1200 : 2200);
        const urls = scrape();
        if (urls.length || attempt === 5) { notify({ type: 'JOB_FOUND', urls }); break; }
      }
    })();
  } else if (isJobPage()) {
    setTimeout(inspectJob, 2600);
  }

  async function inspectJob() {
    if (!isJobPage()) return;
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal }).catch(() => ({ ok: false }));
    if (!permission?.ok) return;
    const title = text(['h1', '[data-ui="job-title"]', '[class*="JobHeader_title"]']) || document.title.split('|')[0].trim();
    const company = text(['[data-ui="company-name"]', '[class*="CompanyName"]', '[class*="company-name"]']);
    const locationText = text(['[data-ui="job-location"]', '[class*="Location"]', '[class*="location"]']);
    const description = text(['[data-ui="job-description"]', '[class*="JobDescription"]', '[class*="description"]', 'main']);
    const settingsData = await chrome.storage.local.get(['settings_workable', 'skills', 'minMatch']);
    const settings = settingsData.settings_workable || {};
    settings.skills = settings.skills?.length ? settings.skills : settingsData.skills || [];
    const scoreResult = match.scoreDetails(description, settings.skills);
    const score = scoreResult.score;
    const fit = match.jobFitsProfile({ title, company, location: locationText, text: description }, settings);
    const job = { portal, title, company, location: locationText, description, score, url: window.location.href };

    if (!title || description.length < 80) {
      notify({ type: 'SKIPPED', ...job, reason: 'Workable job details could not be verified' });
      notify({ type: 'PAGE_DONE' }); return;
    }
    const minMatch = Number(settings.minMatch ?? settingsData.minMatch) || 75;
    if (!fit.ok || score < minMatch) {
      notify({ type: 'SKIPPED', ...job, reason: fit.ok ? `Match ${score}% is below your ${minMatch}% minimum` : fit.reason, missingSkills: fit.missingSkills || scoreResult.missingSkills });
      notify({ type: 'PAGE_DONE' }); return;
    }
    if (await match.alreadyTracked(portal, job)) return;
    if (await match.maybeEmailDraft(portal, job)) return;

    const externalApply = match.findExternalApplyControl('jobs.workable.com');
    const inlineApply = !externalApply && [...document.querySelectorAll('button,a,[role="button"]')]
      .filter(match.visible).find(element => /^(apply|apply now|apply for this job)$/.test(match.norm(element.innerText || element.getAttribute('aria-label'))));
    if (!externalApply && !inlineApply) {
      notify({ type: 'EXTERNAL_NEEDS_REVIEW', portal, job, url: window.location.href, reason: 'Workable job found, but no supported Apply action was detected' });
      notify({ type: 'PAGE_DONE' });
      return;
    }
    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', ...job });
    if (inlineApply) {
      const started = await chrome.runtime.sendMessage({ type: 'WORKABLE_INLINE_APPLY', job });
      if (!started?.ok) return;
      inlineApply.click();
      await wait(1600);
      const visibleFields = [...document.querySelectorAll('form input,form select,form textarea')].filter(match.visible);
      if (visibleFields.length >= 2) await chrome.runtime.sendMessage({ type: 'WORKABLE_FORM_READY' }).catch(() => {});
      return;
    }
    await chrome.runtime.sendMessage({
      type: 'NEEDS_EXTERNAL_APPLY', ...job,
      externalApplyUrl: externalApply.redirectUrl || window.location.href,
      redirectUrl: externalApply.redirectUrl || '',
      clickRequired: !!externalApply.clickRequired
    });
    if (externalApply.clickRequired) externalApply.element.click();
  }
})();
