// CareerPilot — Indeed content script
// Applies to straightforward Indeed-hosted jobs and leaves uncertain applications for review.
(function () {
  'use strict';

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'SCRAPE_JOBS') sendResponse({ urls: scrapeJobUrls() });
    if (message.type === 'APPLY_NOW') {
      autoApply().then(() => sendResponse({ ok: true }));
      return true;
    }
  });

  if (isListingPage()) {
    setTimeout(() => {
      const urls = scrapeJobUrls();
      if (urls.length) chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls });
      else chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: 'Indeed: no job links found on this results page' });
    }, 3000);
  } else if (isJobPage()) {
    setTimeout(autoApply, 2500);
  }

  function isListingPage() {
    return /indeed\.com\/jobs(?:\?|\/|$)/i.test(location.href);
  }

  function isJobPage() {
    return /indeed\.com\/(?:viewjob|rc\/clk|m\/basecamp\/viewjob)/i.test(location.href)
      || !!new URL(location.href).searchParams.get('jk');
  }

  function scrapeJobUrls() {
    const urls = new Set();
    document.querySelectorAll('a[href*="/viewjob"], a[href*="jk="]').forEach((anchor) => {
      if (!anchor.href || !/indeed\.com/i.test(anchor.href)) return;
      try {
        const url = new URL(anchor.href);
        const jk = url.searchParams.get('jk');
        if (jk) urls.add(`https://www.indeed.com/viewjob?jk=${encodeURIComponent(jk)}`);
      } catch (_) {}
    });
    return [...urls].slice(0, 25);
  }

  function jobTitle() {
    return document.querySelector('[data-testid="jobsearch-JobInfoHeader-title"], h1.jobsearch-JobInfoHeader-title, h1#jobTitle')?.innerText?.trim()
      || document.querySelector('h1')?.innerText?.trim()
      || document.title.split('-')[0].trim();
  }

  function readJob(selector) {
    return document.querySelector(selector)?.innerText?.trim() || '';
  }

  function skillScore(title) {
    return new Promise((resolve) => chrome.storage.local.get(['skills', 'minMatch'], (data) => {
      const skills = (data.skills || []).map((skill) => String(skill).trim()).filter(Boolean);
      if (!skills.length) return resolve({ score: 50, minMatch: Number(data.minMatch) || 75 });
      const haystack = `${title} ${readJob('#jobDescriptionText')}`.toLowerCase();
      const hits = skills.filter((skill) => haystack.includes(skill.toLowerCase())).length;
      resolve({ score: Math.round((hits / skills.length) * 100), minMatch: Number(data.minMatch) || 75 });
    }));
  }

  function finishSkipped(title, score, reason) {
    chrome.runtime.sendMessage({ type: 'SKIPPED', portal: 'indeed', title, score, reason });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed: ${reason} — "${title}"` });
    chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
  }

  function recordApplied(job) {
    chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'indeed', ...job, url: location.href });
  }

  function findExternalApplyUrl(portalDomain) {
    const explicit = /apply\s+(?:on|via)\s+(?:the\s+)?(?:(?:company|employer)\s+)?site|company\s+website|external\s+application/i;
    for (const el of document.querySelectorAll('a, button, [role="button"]')) {
      const label = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!/apply/i.test(label)) continue;
      const href = el.href || el.getAttribute('data-href') || '';
      try {
        const target = new URL(href, window.location.href);
        const host = target.hostname.toLowerCase();
        if (/^https?:$/.test(target.protocol) && !(host === portalDomain || host.endsWith('.' + portalDomain))) return target.href;
      } catch (_) {}
      if (explicit.test(label)) return window.location.href;
    }
    return explicit.test(document.body.innerText || '') ? window.location.href : '';
  }

  function reportExternalApply(portal, job, externalApplyUrl) {
    chrome.runtime.sendMessage({
      type: 'NEEDS_EXTERNAL_APPLY', portal, title: job.title, company: job.company || '',
      location: job.location || '', score: job.score || 0, url: window.location.href,
      externalApplyUrl: externalApplyUrl || window.location.href
    });
  }

  async function autoApply() {
    const title = jobTitle();
    const company = readJob('[data-testid="inlineHeader-companyName"], [data-testid="jobsearch-JobInfoHeader-companyName"], .jobsearch-InlineCompanyRating-companyHeader');
    const jobLocation = readJob('[data-testid="jobsearch-JobInfoHeader-companyLocation"], .jobsearch-JobInfoHeader-subtitle div:last-child');
    const { score, minMatch } = await skillScore(title);

    if (score < minMatch) return finishSkipped(title, score, `match score ${score}% is below your ${minMatch}% minimum`);
    if (/login|signin/i.test(location.pathname) || document.querySelector('input[type="password"]')) {
      return finishSkipped(title, score, 'sign-in required; sign in to Indeed and restart the run');
    }
    if (/you have already applied|application submitted|you applied/i.test(norm(document.body.innerText))) {
      return recordApplied({ title, company, location: jobLocation, score });
    }
    const externalApplyUrl = findExternalApplyUrl('indeed.com');
    if (externalApplyUrl) return reportExternalApply('indeed', { title, company, location: jobLocation, score }, externalApplyUrl);

    const apply = [...document.querySelectorAll('button, a')].find((el) => {
      if (!visible(el) || el.disabled) return false;
      return /apply now|easily apply/i.test(norm(`${el.innerText} ${el.getAttribute('aria-label')}`));
    });
    if (!apply) return finishSkipped(title, score, 'no Indeed-hosted Apply button; this job may use an external application');
    apply.click();
    await sleep(2200);
    const externalAfterClick = findExternalApplyUrl('indeed.com');
    if (externalAfterClick) return reportExternalApply('indeed', { title, company, location: jobLocation, score }, externalAfterClick);
    await completeIndeedFlow({ title, company, location: jobLocation, score });
  }

  async function completeIndeedFlow(job, steps = 0) {
    const body = norm(document.body.innerText);
    if (/application submitted|you have applied|application has been sent|your application was sent/.test(body)) {
      return recordApplied(job);
    }
    if (steps >= 8) return finishSkipped(job.title, job.score, 'application needs manual review to finish');

    const dialogs = [...document.querySelectorAll('[role="dialog"], .ia-IndeedApply, #ia-container')].filter(visible);
    const scope = dialogs.at(-1) || document;
    const submit = [...scope.querySelectorAll('button, input[type="submit"]')].find((el) =>
      visible(el) && !el.disabled && /^(submit application|submit|apply)$/.test(norm(el.innerText || el.value || el.getAttribute('aria-label'))));
    const next = [...scope.querySelectorAll('button')].find((el) =>
      visible(el) && !el.disabled && /^(continue|next|review your application|continue application)$/.test(norm(el.innerText || el.getAttribute('aria-label'))));
    const form = (submit || next)?.closest('form') || scope.querySelector('form');

    if (form && !form.checkValidity()) return finishSkipped(job.title, job.score, 'application has unanswered required fields');
    if (submit) {
      submit.click();
      await sleep(2200);
      if (/application submitted|you have applied|application has been sent|your application was sent/.test(norm(document.body.innerText))) return recordApplied(job);
      return finishSkipped(job.title, job.score, 'Indeed did not confirm submission; please review the application');
    }
    if (next) {
      next.click();
      await sleep(1400);
      return completeIndeedFlow(job, steps + 1);
    }
    finishSkipped(job.title, job.score, 'application needs a manual step (questions, sign-in, or external site)');
  }
})();
