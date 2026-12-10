// CareerPilot — Shine.com content script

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
        if (isLoginPage()) {
          chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'shine' });
          return;
        }
        urls = scrapeJobUrls();
        if (urls.length >= 10 || (i >= 2 && urls.length > 0)) break;
      }
      if (!urls.length) {
        chrome.runtime.sendMessage({ type: 'LOG', portal: 'shine', text: `Shine: no job links found on ${location.href}` });
      }
      const nextPages = [...new Set([...document.querySelectorAll('a[aria-label^="Page "], a[rel="next"]')]
        .map(a => a.href).filter(href => href && href !== location.href))];
      chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls, nextPages });
    })();
  }

  if (isSingleJobPage()) setTimeout(() => autoApply(), 3500);

  function isListingPage() {
    return /shine\.com\/job-search/.test(location.href);
  }
  function isSingleJobPage() {
    return /shine\.com\/jobs\//.test(location.href);
  }

  function scrapeJobUrls() {
    const links = new Set();
    document.querySelectorAll('a[href*="/jobs/"]').forEach(a => {
      if (!a.href || !/shine\.com\/jobs\//.test(a.href)) return;
      links.add(a.href.split('?')[0]);
    });
    return [...links].slice(0, 30);
  }

  function getJobTitle() {
    return document.querySelector('h1.job-title, .job-detail h1, [class*="jobTitle"] h1, h1')?.innerText?.trim()
      || document.title.split('|')[0].trim();
  }
  function getCompany() {
    return document.querySelector('.company-name a, .company-name, [class*="companyName"] a, [class*="companyName"], .jobDetail_company, .company a, .jd-company, [itemprop="hiringOrganization"] [itemprop="name"]')?.innerText?.trim() || '';
  }
  function getLocation() {
    return document.querySelector('.job-location, .job-location span, [class*="jdLocation"], [class*="jobLocation"], [class*="location"] span, [class*="loc"] span, [itemprop="addressLocality"]')?.innerText?.trim() || '';
  }
  function getExpText() {
    return document.querySelector('[class*="experience"], [class*="exp"]')?.innerText?.trim() || '';
  }
  function getSalaryText() {
    return document.querySelector('[class*="salary"], [class*="ctc"]')?.innerText?.trim() || '';
  }

  async function autoApply() {
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal: 'shine' }).catch(() => ({ ok: false }));
    if (!permission?.ok) return;

    const title = getJobTitle();
    const company = getCompany();
    const location = getLocation();
    const expText = getExpText();
    const salaryText = getSalaryText();
    const description = jobText([
      '.jobDetail', '[class*="jobDetail"]', '.job-detail', '[class*="job-desc"]',
      '[class*="jobDescription"]', '[itemprop="description"]'
    ]);

    const { settings_shine: profileSettings = {}, skills: storedSkills = [], minMatch: storedMin } =
      await chrome.storage.local.get(['settings_shine', 'skills', 'minMatch']);
    const settings = {
      ...profileSettings,
      skills: (profileSettings.skills?.length ? profileSettings.skills : storedSkills) || []
    };
    const minMatch = Number(settings.minMatch ?? storedMin) || 75;
    const { score, missingSkills } = scoreDetails(description, settings.skills);
    const fit = jobFitsProfile({ title, company, location, text: description, expText, salaryText }, settings);

    if (!fit.ok || (minMatch > 0 && score < minMatch)) {
      const skipReason = !fit.ok ? fit.reason : `Match ${score}% is below your ${minMatch}% minimum`;
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'shine', text: `Shine: skipped — "${title}" (${skipReason})` });
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'shine', title, score, reason: skipReason,
        missingSkills: fit.missingSkills || missingSkills, location, url: window.location.href,
        company, description: description.slice(0, 15000)
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    if (isLoginPage()) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'shine' });
      return;
    }

    const jobPayload = { title, company, location, score, description: description.slice(0, 15000), url: window.location.href };
    if (await globalThis.CareerPilotMatch.alreadyTracked('shine', jobPayload)) return;
    if (await maybeEmailDraft('shine', jobPayload)) return;

    const externalControl = findExternalApplyControl('shine.com');
    if (externalControl) {
      await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'shine', ...jobPayload });
      await reportExternalApply('shine', jobPayload, externalControl.url, externalControl.redirectUrl || '', externalControl.clickRequired);
      if (externalControl.clickRequired && !externalControl.redirectUrl) externalControl.element.click();
      return;
    }

    const applyBtn = findApplyButton();
    if (!applyBtn) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'shine', text: `Shine: no apply button on "${title}"` });
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'shine', title, company, location,
        url: window.location.href, score, reason: 'no_apply_button', missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'shine', ...jobPayload });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'shine', text: `Shine: applying "${title}" @ ${company}` });
    applyBtn.click();
    await wait(1500);
    await globalThis.CareerPilotMatch.fillLocalAiFields(document);
    await wait(1500);

    if (isLoginPage() || document.querySelector('[class*="loginModal"],[id*="loginModal"]')) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'shine' });
      return;
    }

    const externalAfterClick = findExternalApplyControl('shine.com');
    if (externalAfterClick) {
      await reportExternalApply('shine', jobPayload, externalAfterClick.url, externalAfterClick.redirectUrl || '', externalAfterClick.clickRequired);
      if (externalAfterClick.clickRequired && !externalAfterClick.redirectUrl) externalAfterClick.element.click();
      return;
    }

    const confirmed = !!document.querySelector('[class*="success"],[class*="thankYou"],[class*="applicationSuccess"]') ||
                      /successfully applied|application submitted|thank you for applying|application sent/i.test(document.body.innerText) ||
                      /\bapplied\b/i.test(applyBtn.innerText || applyBtn.textContent || '');
    if (confirmed) {
      chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'shine', ...jobPayload });
    } else {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'shine', text: `Shine: uncertain result for "${title}" — continuing` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
    }
  }

  function isLoginPage() {
    return /login|signin|sign-in/i.test(window.location.href) ||
           !!document.querySelector('input[type="password"]');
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
      const text = norm(el.innerText);
      if (text === 'apply' || text === 'apply now' || text === 'apply online') return el;
    }
    return null;
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
})();
