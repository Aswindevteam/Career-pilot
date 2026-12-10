// CareerPilot — Hirist.com content script

(function () {
  'use strict';

  const { visible, norm, scoreDetails, jobText, jobFitsProfile, findExternalApplyControl, maybeEmailDraft } = globalThis.CareerPilotMatch;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SCRAPE_JOBS') { sendResponse({ urls: scrapeJobUrls() }); }
    if (msg.type === 'APPLY_NOW')   { autoApply().then(() => sendResponse({ ok: true })); return true; }
  });

  if (isListingPage()) {
    (async () => {
      let urls = [];
      for (let i = 0; i < 6; i++) {
        await new Promise(r => setTimeout(r, i === 0 ? 2500 : 1200));
        if (/login|signin/i.test(location.href) || (!document.querySelector('a[href*="/c/"]') && document.querySelector('input[type="password"]'))) {
          chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'hirist' });
          return;
        }
        urls = scrapeJobUrls();
        if (urls.length >= 10 || (i >= 2 && urls.length > 0)) break;
      }
      if (!urls.length) {
        chrome.runtime.sendMessage({ type: 'LOG', portal: 'hirist', text: `Hirist: no job links found on ${location.href}` });
      }
      chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls });
    })();
  }

  if (isSingleJobPage()) setTimeout(() => autoApply(), 3500);

  function isListingPage() {
    return /hirist\.com\/search/.test(location.href) || /hirist\.com\/?$/.test(location.href);
  }
  function isSingleJobPage() {
    return /hirist\.com\/[a-z].*-\d+/.test(location.href) && !isListingPage();
  }

  function scrapeJobUrls() {
    const links = new Set();
    document.querySelectorAll('a[href*="/c/"]').forEach(a => {
      if (a.href && a.href.includes('hirist.com')) links.add(a.href.split('?')[0]);
    });
    return [...links].slice(0, 30);
  }

  function getJobTitle() {
    return document.querySelector('h1.job-title, .jd-title h1, [itemprop="title"], h1')?.innerText?.trim()
      || document.title.split('|')[0].trim();
  }
  function getCompany() {
    return document.querySelector('.company-name, [itemprop="hiringOrganization"] [itemprop="name"], [class*="companyName"], .jd-company')?.innerText?.trim() || '';
  }
  function getLocation() {
    return document.querySelector('[itemprop="jobLocation"], [class*="location"], .jd-location')?.innerText?.trim() || '';
  }
  function getExpText() {
    return document.querySelector('[class*="experience"], [class*="exp"]')?.innerText?.trim() || '';
  }
  function getSalaryText() {
    return document.querySelector('[class*="salary"], [class*="ctc"]')?.innerText?.trim() || '';
  }

  async function autoApply() {
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal: 'hirist' }).catch(() => ({ ok: false }));
    if (!permission?.ok) return;

    const title = getJobTitle();
    const company = getCompany();
    const location = getLocation();
    const expText = getExpText();
    const salaryText = getSalaryText();
    const description = jobText([
      '.job-description', '[class*="jobDescription"]', '[class*="job-description"]', '[itemprop="description"]'
    ]);

    const { settings_hirist: profileSettings = {}, skills: storedSkills = [], minMatch: storedMin } =
      await chrome.storage.local.get(['settings_hirist', 'skills', 'minMatch']);
    const settings = {
      ...profileSettings,
      skills: (profileSettings.skills?.length ? profileSettings.skills : storedSkills) || []
    };
    const minMatch = Number(settings.minMatch ?? storedMin) || 75;
    const { score, missingSkills } = scoreDetails(description, settings.skills);
    const fit = jobFitsProfile({ title, company, location, text: description, expText, salaryText }, settings);

    if (!fit.ok || score < minMatch) {
      const reason = !fit.ok ? fit.reason : `Match ${score}% is below your ${minMatch}% minimum`;
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'hirist', title, company, location, score,
        url: window.location.href, reason, missingSkills: fit.missingSkills || missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    const jobPayload = { title, company, location, score, description, url: window.location.href };
    if (await globalThis.CareerPilotMatch.alreadyTracked('hirist', jobPayload)) return;
    if (await maybeEmailDraft('hirist', jobPayload)) return;

    const externalControl = findExternalApplyControl('hirist.com');
    if (externalControl) {
      await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'hirist', ...jobPayload });
      await reportExternalApply('hirist', jobPayload, externalControl.url, externalControl.redirectUrl || '', externalControl.clickRequired);
      if (externalControl.clickRequired && !externalControl.redirectUrl) externalControl.element.click();
      return;
    }

    const applyBtn = findApplyButton();
    if (!applyBtn) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'hirist', text: `Hirist: no apply button on "${title}"` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'hirist', ...jobPayload });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'hirist', text: `Hirist: applying to "${title}" @ ${company}` });
    applyBtn.click();
    await wait(1500);
    await globalThis.CareerPilotMatch.fillLocalAiFields(document);
    await wait(1500);

    const externalAfterClick = findExternalApplyControl('hirist.com');
    if (externalAfterClick) {
      await reportExternalApply('hirist', jobPayload, externalAfterClick.url, externalAfterClick.redirectUrl || '', externalAfterClick.clickRequired);
      if (externalAfterClick.clickRequired && !externalAfterClick.redirectUrl) externalAfterClick.element.click();
      return;
    }

    if (/application submitted|application sent|applied successfully|you have applied/i.test(document.body.innerText)) {
      chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'hirist', title, company, location, score, url: window.location.href });
    } else {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'hirist', text: `Hirist: submission not confirmed for "${title}"` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
    }
  }

  async function reportExternalApply(portal, job, externalApplyUrl, redirectUrl = '', clickRequired = false) {
    await chrome.runtime.sendMessage({
      type: 'NEEDS_EXTERNAL_APPLY',
      portal,
      title: job.title,
      company: job.company || '',
      location: job.location || '',
      score: job.score || 0,
      description: job.description || '',
      url: job.url || window.location.href,
      externalApplyUrl: externalApplyUrl || window.location.href,
      redirectUrl,
      clickRequired
    });
  }

  function findApplyButton() {
    for (const el of [...document.querySelectorAll('button, a')].filter(visible)) {
      const t = norm(el.innerText);
      if (t === 'apply' || t === 'apply now' || t === 'quick apply') return el;
    }
    return null;
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
})();
