// CareerPilot — Naukri content script
// Runs on naukri.com pages in the user's real browser session

(function () {
  'use strict';

  const { visible, norm, scoreDetails, jobText, jobFitsProfile, findExternalApplyControl, maybeEmailDraft } = globalThis.CareerPilotMatch;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SCRAPE_JOBS') {
      sendResponse({ urls: scrapeJobUrls() });
    }
    if (msg.type === 'APPLY_NOW') {
      autoApply().then(() => sendResponse({ ok: true }));
      return true;
    }
  });

  if (isListingPage()) {
    (async () => {
      let urls = [];
      for (let i = 0; i < 6; i++) {
        await wait(i === 0 ? 2500 : 1200);
        if (detectVerificationGate()) {
          chrome.runtime.sendMessage({
            type: 'PORTAL_ERROR',
            portal: 'naukri',
            keepTab: true,
            message: 'Naukri requires human verification (CAPTCHA) — complete verification on the Naukri tab and start again.'
          });
          return;
        }
        if (isLoginPage()) {
          chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'naukri' });
          return;
        }
        urls = scrapeJobUrls();
        if (urls.length >= 10 || (i >= 2 && urls.length > 0)) break;
      }
      if (!urls.length) {
        chrome.runtime.sendMessage({ type: 'LOG', portal: 'naukri', text: `Naukri: no job links found on ${location.href}` });
      }
      const nextPages = [...document.querySelectorAll('a[rel="next"], a[aria-label*="next" i], a[title*="next" i]')]
        .map(a => a.href).filter(href => href && /naukri\.com\/(?:.*-jobs|jobsearch)/i.test(href) && href !== location.href);
      chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls, nextPages });
    })();
  } else if (isShowAcpPage()) {
    setTimeout(handleShowAcpPage, 1500);
  } else if (isSingleJobPage()) {
    setTimeout(() => autoApply(), 3000);
  }

  function detectVerificationGate() {
    const combined = norm(`${document.title} ${(document.body?.innerText || '').slice(0, 1200)}`);
    if (/\b(additional verification required|verify you are human|just a moment|checking your browser|security verification)\b/.test(combined)) {
      return true;
    }
    const hasJobDom = !!document.querySelector('a.title, a.job-title, h1.jd-header-title, .job-desc');
    return !hasJobDom && !!document.querySelector('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="hcaptcha"]');
  }

  function isListingPage() {
    if (/job-listings-|-\d{6,}(?:\?|$)/.test(location.pathname)) return false;
    return /naukri\.com\/(.*-jobs|jobsearch)/.test(location.href);
  }
  function isShowAcpPage() {
    return /naukri\.com\/myapply\/showAcp/i.test(location.href);
  }
  function isSingleJobPage() {
    return /naukri\.com\/.*-\d+/.test(location.href) && !isListingPage() && !isShowAcpPage();
  }

  async function handleShowAcpPage() {
    let redirectedToCompany = false;
    let appliedConfirmed = false;
    // Naukri often renders this intermediate page after the content script starts.
    for (let attempt = 0; attempt < 24; attempt++) {
      const body = norm(document.body?.innerText || '');
      redirectedToCompany = /redirected to the company website|company website for completing/i.test(body);
      appliedConfirmed = !redirectedToCompany && /successfully applied|application submitted|you have applied to|applied to this job/i.test(body);
      if (redirectedToCompany || appliedConfirmed) break;
      await wait(500);
    }
    chrome.runtime.sendMessage({
      type: 'NAUKRI_SHOW_ACP',
      portal: 'naukri',
      url: window.location.href,
      redirectedToCompany,
      appliedConfirmed
    });
  }

  function scrapeJobUrls() {
    const links = new Set();
    document.querySelectorAll('a.title, a.job-title, .jobTupleHeader a, [class*="jobTitle"] a, .srp-jobtuple-wrapper a[href*="job-listings-"], .cust-job-tuple a[href*="job-listings-"], [data-job-id] a[href*="naukri.com/"]').forEach(a => {
      if (a.href && /^https:\/\/(?:[^/]+\.)?naukri\.com\/job-listings-/i.test(a.href)) {
        links.add(a.href.split('?')[0]);
      }
    });
    return [...links].slice(0, 30);
  }

  function getJobTitle() {
    return (
      document.querySelector('h1.jd-header-title, .jd-header h1, [class*="jobTitle"] h1, [class*="jd-header-title"]')?.innerText?.trim() ||
      document.querySelector('h1')?.innerText?.trim() ||
      document.title.split('|')[0].trim()
    );
  }
  function getCompany() {
    return document.querySelector('.jd-header-comp-name a, .jd-header-comp-name, [class*="companyInfo"] a, [class*="companyInfo"], .company-name, [class*="comp-name"] a, [class*="comp-name"]')?.innerText?.trim() || '';
  }
  function getLocation() {
    return document.querySelector('[class*="jhc__loc"], [class*="location"] a, [class*="location"] span, .jd-header-location span')?.innerText?.trim() || '';
  }
  function getExpText() {
    return document.querySelector('[class*="jhc__exp"], [class*="exp"] span, .jd-header-experience')?.innerText?.trim() || '';
  }
  function getSalaryText() {
    return document.querySelector('[class*="jhc__salary"], [class*="salary"] span, .jd-header-salary')?.innerText?.trim() || '';
  }

  async function autoApply() {
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal: 'naukri' }).catch(() => ({ ok: false }));
    if (!permission?.ok) return;

    if (detectVerificationGate()) {
      chrome.runtime.sendMessage({
        type: 'PORTAL_ERROR',
        portal: 'naukri',
        keepTab: true,
        message: 'Naukri requires human verification (CAPTCHA) — complete verification on the Naukri tab and start again.'
      });
      return;
    }
    if (dailyQuotaExpired()) {
      stopForDailyQuota();
      return;
    }

    const title = getJobTitle();
    const company = getCompany();
    const location = getLocation();
    const expText = getExpText();
    const salaryText = getSalaryText();
    const description = jobText([
      '.job-desc', '[class*="job-desc"]', '[class*="jobDescription"]',
      '[class*="styles_JDC"]', '[class*="key-skill"]', '[itemprop="description"]'
    ]);

    const { settings_naukri: profileSettings = {}, skills: storedSkills = [], minMatch: storedMin } =
      await chrome.storage.local.get(['settings_naukri', 'skills', 'minMatch']);

    const settings = {
      ...profileSettings,
      skills: (profileSettings.skills?.length ? profileSettings.skills : storedSkills) || []
    };
    const minMatch = Number(settings.minMatch ?? storedMin) || 75;
    const { score, missingSkills } = scoreDetails(description, settings.skills);
    const fit = jobFitsProfile({ title, company, location, text: description, expText, salaryText }, settings);

    if (!fit.ok) {
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'naukri', title, company, location, score,
        url: window.location.href, reason: fit.reason, missingSkills: fit.missingSkills || missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    if (score < minMatch) {
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'naukri', title, company, location, score,
        url: window.location.href, reason: `Match ${score}% is below your ${minMatch}% minimum`, missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    if (isLoginPage()) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'naukri' });
      return;
    }

    const jobPayload = { title, company, location, score, description, url: window.location.href };
    if (await globalThis.CareerPilotMatch.alreadyTracked('naukri', jobPayload)) return;
    if (await maybeEmailDraft('naukri', jobPayload)) return;

    const externalApply = findExternalApplyControl('naukri.com');
    if (externalApply) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'naukri', text: `Naukri: opening company application for "${title}"` });
      await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'naukri', ...jobPayload });
      await reportExternalApply('naukri', jobPayload, externalApply.url, externalApply.redirectUrl || '', externalApply.clickRequired);
      if (externalApply.clickRequired && !externalApply.redirectUrl) externalApply.element.click();
      return;
    }

    const applyBtn = findApplyButton();
    if (!applyBtn) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'naukri', text: `Naukri: no apply button on "${title}"` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'naukri', ...jobPayload });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'naukri', text: `Naukri: applying "${title}" @ ${company} (${score}%)` });
    applyBtn.click();
    let submittedForm = false;
    let localFormHelpAttempted = false;
    for (let attempt = 0; attempt < 32; attempt++) {
      await wait(500);
      if (!localFormHelpAttempted && attempt >= 3) {
        localFormHelpAttempted = true;
        await globalThis.CareerPilotMatch.fillLocalAiFields(document);
      }
      if (dailyQuotaExpired()) { stopForDailyQuota(); return; }
      if (isLoginPage() || document.querySelector('[class*="loginModal"],[id*="loginModal"]')) {
        chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'naukri' });
        return;
      }
      if (isShowAcpPage()) { await handleShowAcpPage(); return; }
      const bodyText = norm(document.body?.innerText || '');
      if (/redirected to the company website|company website for completing/i.test(bodyText)) {
        await reportExternalApply('naukri', jobPayload, window.location.href, false);
        return;
      }
      const externalAfterClick = findExternalApplyControl('naukri.com');
      if (externalAfterClick) {
        await reportExternalApply('naukri', jobPayload, externalAfterClick.url, externalAfterClick.redirectUrl || '', externalAfterClick.clickRequired);
        if (externalAfterClick.clickRequired && !externalAfterClick.redirectUrl) externalAfterClick.element.click();
        return;
      }
      const appliedButton = norm(applyBtn.innerText || applyBtn.textContent) === 'applied';
      if (appliedButton || /successfully applied|application submitted|thank you for applying|you have applied to|applied to this job/i.test(bodyText)) {
        chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'naukri', ...jobPayload });
        return;
      }
      if (!submittedForm && attempt >= 4) {
        const submitBtn = [...document.querySelectorAll('button[type="submit"], [role="button"]')]
          .find(el => visible(el) && !el.disabled && /^(submit(?: application)?|send application)$/i.test(norm(el.innerText || el.textContent)));
        if (submitBtn) {
          const form = submitBtn.closest('form') || document;
          const required = [...form.querySelectorAll('input[required], textarea[required], select[required], [aria-required="true"]')]
            .filter(el => visible(el) && !el.disabled);
          const missing = required.filter(el => {
            if (el.type === 'file') return !el.files?.length;
            if (el.type === 'checkbox') return !el.checked;
            if (el.type === 'radio') {
              return !el.name || ![...form.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)].some(item => item.checked);
            }
            return !String(el.value || '').trim() || (typeof el.checkValidity === 'function' && !el.checkValidity());
          });
          if (missing.length) {
            const questions = missing.slice(0, 20).map(el => ({
              question: String(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Required application question').replace(/\s+/g, ' ').trim().slice(0, 200),
              options: el.tagName === 'SELECT' ? [...el.options].map(option => option.textContent.trim()).filter(Boolean).slice(0, 20) : [],
              portal: 'naukri', jobTitle: title, jobUrl: jobPayload.url
            }));
            chrome.runtime.sendMessage({ type: 'SAVE_UNKNOWN_QUESTIONS', questions });
            chrome.runtime.sendMessage({
              type: 'UNCONFIRMED_APPLY', portal: 'naukri', url: jobPayload.url,
              reason: `${missing.length} required field(s) could not be answered from the saved profile; application left for review`
            });
            return;
          }
          submittedForm = true;
          submitBtn.click();
        }
      }
    }
    chrome.runtime.sendMessage({
      type: 'UNCONFIRMED_APPLY', portal: 'naukri', url: jobPayload.url,
      reason: 'Naukri Apply was clicked, but no submission confirmation appeared'
    });
  }

  function dailyQuotaExpired() {
    return /your daily quota has been expired|daily (?:apply|application) (?:quota|limit) (?:has )?(?:been )?(?:expired|reached|exceeded)/i.test(document.body?.innerText || '');
  }

  function stopForDailyQuota() {
    chrome.runtime.sendMessage({ type: 'STOP', portal: 'naukri', status: 'completed', reason: 'Naukri daily application quota expired' });
  }

  function isLoginPage() {
    return /nlogin|login|signin/i.test(window.location.href) ||
           (!!document.querySelector('input[type="password"]') && !isSingleJobPage());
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
    const candidates = [...document.querySelectorAll('button, a')].filter(visible);
    for (const el of candidates) {
      const text = norm(el.innerText || el.textContent);
      if (text === 'apply' || text === 'apply now' || text === 'easy apply') return el;
    }
    return null;
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
})();
