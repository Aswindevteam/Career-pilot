// CareerPilot — LinkedIn content script
// Handles Easy Apply and External Company Apply handoff on LinkedIn Jobs

(function () {
  'use strict';

  const { visible, norm, scoreDetails, jobText, jobFitsProfile, findExternalApplyControl, maybeEmailDraft } = globalThis.CareerPilotMatch;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SCRAPE_JOBS') { sendResponse({ urls: scrapeJobUrls() }); }
    if (msg.type === 'APPLY_NOW')   { autoApply().then(() => sendResponse({ ok: true })); return true; }
  });

  if (isListingPage()) {
    collectListingJobs();
  }

  if (isSingleJobPage()) setTimeout(() => autoApply(), 3000);

  function detectSecurityGate() {
    const combined = norm(`${document.title} ${(document.body?.innerText || '').slice(0, 1200)}`);
    if (/\b(security verification|quick security check|verify you are human|captcha|unusual activity)\b/.test(combined)) {
      return true;
    }
    const hasJobDom = !!document.querySelector('a[href*="/jobs/view/"], [data-occludable-job-id], [data-job-id], .jobs-description-content__text');
    return !hasJobDom && !!document.querySelector('iframe[src*="captcha"], iframe[src*="challenge"], iframe[src*="arkose"]');
  }

  function isLoginWall() {
    if (/authwall|linkedin\.com\/login|uas\/login|checkpoint\/challenge/i.test(location.href)) return true;
    const hasJobDom = !!document.querySelector('a[href*="/jobs/view/"], [data-occludable-job-id], .jobs-description-content__text, .jobs-apply-button');
    return !hasJobDom && !!document.querySelector('input[type="password"], #username');
  }

  async function collectListingJobs() {
    let urls = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      await wait(attempt === 0 ? 3000 : 1200);
      if (detectSecurityGate()) {
        chrome.runtime.sendMessage({
          type: 'PORTAL_ERROR',
          portal: 'linkedin',
          keepTab: true,
          message: 'LinkedIn requires security verification — complete it on the LinkedIn tab and start again.'
        });
        return;
      }
      if (isLoginWall()) {
        chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'linkedin' });
        return;
      }
      const listEl = findScrollContainer();
      if (listEl) listEl.scrollTop = Math.min(listEl.scrollHeight, (attempt + 1) * 900);
      else window.scrollBy(0, 700);
      urls = scrapeJobUrls();
      if (urls.length >= 20 || (attempt >= 3 && urls.length >= 8)) break;
    }
    if (!urls.length) {
      chrome.runtime.sendMessage({
        type: 'PORTAL_ERROR', portal: 'linkedin', keepTab: true,
        message: 'LinkedIn returned no readable job cards. Check the search filters, sign-in, or security check in the open tab, then start again.'
      });
      return;
    }
    const nextPages = scrapeNextPages();
    chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls, nextPages });
  }

  function findScrollContainer() {
    const direct = document.querySelector('.jobs-search-results-list, .scaffold-layout__list > div');
    if (direct && direct.scrollHeight > direct.clientHeight) return direct;
    const sample = document.querySelector('[data-occludable-job-id], [data-job-id], [data-entity-urn*="jobPosting"], a[href*="/jobs/view/"], a[href*="currentJobId="]');
    let cur = sample?.parentElement;
    while (cur && cur !== document.body) {
      if (cur.scrollHeight > cur.clientHeight + 80) return cur;
      cur = cur.parentElement;
    }
    return direct;
  }

  function scrapeNextPages() {
    const pages = new Set();
    try {
      const current = new URL(location.href);
      const currentStart = Number(current.searchParams.get('start') || 0);
      const currentPage = Math.floor(currentStart / 25) + 1;
      document.querySelectorAll('a[href*="start="]').forEach(a => {
        try {
          const target = new URL(a.href, location.href);
          const s = Number(target.searchParams.get('start') || 0);
          if (target.pathname.includes('/jobs/') && s > currentStart) pages.add(target.href);
        } catch (_) {}
      });
      const hasNextPageBtn = [...document.querySelectorAll('button[aria-label^="Page "]')].some(btn => {
        const num = Number((btn.getAttribute('aria-label') || '').match(/Page\s+(\d+)/i)?.[1] || 0);
        return num > currentPage;
      }) || !!document.querySelector('button[aria-label*="next" i]');
      if (hasNextPageBtn) {
        const nextUrl = new URL(location.href);
        nextUrl.searchParams.set('start', String(currentStart + 25));
        pages.add(nextUrl.href);
      }
    } catch (_) {}
    return [...pages];
  }

  function isListingPage() {
    return /linkedin\.com\/jobs\/(search|collections)/.test(location.href);
  }
  function isSingleJobPage() {
    return /linkedin\.com\/jobs\/view/.test(location.href);
  }

  function scrapeJobUrls() {
    const links = new Set();
    document.querySelectorAll('a.job-card-container__link, a[data-control-name="job_card_title"], .jobs-search-results__list-item a, a[href*="/jobs/view/"]').forEach(a => {
      if (a.href && a.href.includes('/jobs/view/')) links.add(a.href.split('?')[0]);
    });
    document.querySelectorAll('a[href*="currentJobId="]').forEach(a => {
      try {
        const id = new URL(a.href, location.href).searchParams.get('currentJobId') || '';
        if (/^\d{6,}$/.test(id.trim())) links.add(`https://www.linkedin.com/jobs/view/${id.trim()}/`);
      } catch (_) {}
    });
    document.querySelectorAll('[data-occludable-job-id], [data-job-id], [data-entity-urn*="jobPosting"]').forEach(el => {
      const urn = el.getAttribute('data-entity-urn') || '';
      const urnId = urn.match(/jobPosting:(\d{6,})/)?.[1] || '';
      const id = el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id') || urnId;
      if (/^\d{6,}$/.test(String(id).trim())) links.add(`https://www.linkedin.com/jobs/view/${String(id).trim()}/`);
    });
    return [...links].slice(0, 25);
  }

  function getJobTitle() {
    return document.querySelector('.job-details-jobs-unified-top-card__job-title h1, .jobs-unified-top-card__job-title h1')?.innerText?.trim()
      || document.querySelector('h1')?.innerText?.trim()
      || document.title.split('|')[0].trim();
  }
  function getCompany() {
    return document.querySelector('.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name')?.innerText?.trim() || '';
  }
  function getLocation() {
    return (
      document.querySelector('.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text, .job-details-jobs-unified-top-card__primary-description-container .tvm__text')?.innerText?.trim()
      || document.querySelector('.job-details-jobs-unified-top-card__bullet, .jobs-unified-top-card__bullet')?.innerText?.trim()
      || ''
    );
  }

  async function autoApply() {
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal: 'linkedin' }).catch(() => ({ ok: false }));
    if (!permission?.ok) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'linkedin', text: `LinkedIn: skipped inactive/unmatched job tab (${permission?.reason || 'not active session tab'})` });
      return;
    }

    if (detectSecurityGate()) {
      chrome.runtime.sendMessage({
        type: 'PORTAL_ERROR',
        portal: 'linkedin',
        keepTab: true,
        message: 'LinkedIn requires security verification — complete it on the LinkedIn tab and start again.'
      });
      return;
    }
    if (isLoginWall()) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'linkedin' });
      return;
    }

    for (let i = 0; i < 4; i++) {
      if (document.querySelector('.jobs-description-content__text, .jobs-box__html-content, [class*="jobs-description"], [data-testid="job-description"]')) break;
      await wait(800);
    }

    const title = getJobTitle();
    const company = getCompany();
    const location = getLocation();
    const description = jobText([
      '.jobs-description-content__text', '.jobs-box__html-content',
      '[class*="jobs-description"]', '[data-testid="job-description"]'
    ]);

    const { settings_linkedin: profileSettings = {}, skills: storedSkills = [], minMatch: storedMin } =
      await chrome.storage.local.get(['settings_linkedin', 'skills', 'minMatch']);
    const settings = {
      ...profileSettings,
      skills: (profileSettings.skills?.length ? profileSettings.skills : storedSkills) || []
    };
    const minMatch = Number(settings.minMatch ?? storedMin) || 75;
    const { score, missingSkills } = scoreDetails(description, settings.skills);
    const fit = jobFitsProfile({ title, company, location, text: description }, settings);

    if (!fit.ok || score < minMatch) {
      const reason = !fit.ok ? fit.reason : `Match ${score}% is below your ${minMatch}% minimum`;
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'linkedin', title, company, location, score,
        url: window.location.href, reason, missingSkills: fit.missingSkills || missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    const jobPayload = { title, company, location, score, description, url: window.location.href };
    if (await globalThis.CareerPilotMatch.alreadyTracked('linkedin', jobPayload)) return;
    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'linkedin', ...jobPayload });
    if (await maybeEmailDraft('linkedin', jobPayload)) return;

    const easyApplyBtn = findEasyApplyButton();
    if (!easyApplyBtn) {
      const externalControl = findExternalApplyControl('linkedin.com') || findLinkedInExternalApply();
      if (externalControl) {
        await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'linkedin', ...jobPayload });
        await reportExternalApply('linkedin', jobPayload, externalControl.url, externalControl.redirectUrl || '', externalControl.clickRequired);
        if (externalControl.clickRequired && !externalControl.redirectUrl) externalControl.element.click();
        return;
      }
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'linkedin', text: `LinkedIn: no Easy Apply or external Apply on "${title}"` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    chrome.runtime.sendMessage({ type: 'LOG', portal: 'linkedin', text: `LinkedIn: Easy Applying to "${title}" @ ${company}` });
    easyApplyBtn.click();
    await wait(2000);

    const submitted = await walkEasyApply(settings, jobPayload);
    if (submitted) {
      chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'linkedin', title, company, location, score, url: window.location.href });
    } else {
      chrome.runtime.sendMessage({
        type: 'SKIPPED', portal: 'linkedin', title, company, location, score,
        url: window.location.href, reason: 'Easy Apply modal requires unanswered questions or manual review', missingSkills
      });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
    }
  }

  function findLinkedInExternalApply() {
    const candidates = [...document.querySelectorAll('.jobs-apply-button, button, a')].filter(el => visible(el) && !el.disabled);
    for (const el of candidates) {
      const label = norm(el.innerText || el.getAttribute('aria-label'));
      if (/^(?:apply|apply now)$/.test(label) || /apply\s+(?:to|at)\b/i.test(label)) {
        if (/easy apply/.test(label)) continue;
        const href = el.href || '';
        let offDomain = '';
        try {
          if (href) {
            const target = new URL(href, window.location.href);
            if (/^https?:$/.test(target.protocol) && !/(^|\.)linkedin\.com$/i.test(target.hostname)) {
              offDomain = target.href;
            }
          }
        } catch (_) {}
        return {
          element: el,
          url: offDomain || window.location.href,
          clickRequired: !offDomain
        };
      }
    }
    return null;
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

  function findEasyApplyButton() {
    for (const el of [...document.querySelectorAll('button')].filter(visible)) {
      const text = norm(el.innerText || el.getAttribute('aria-label'));
      if (text.includes('easy apply')) return el;
    }
    return null;
  }

  function fillModalFields(modal, settings) {
    const inputs = [...modal.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea')].filter(el => visible(el) && !el.disabled && !el.value);
    for (const input of inputs) {
      const label = norm([input.getAttribute('aria-label'), input.placeholder, input.name, input.id, input.labels?.[0]?.innerText].filter(Boolean).join(' '));
      let val = '';
      if (input.type === 'email' || /\bemail\b/.test(label)) val = settings.candidateEmail || '';
      else if (input.type === 'tel' || /\b(phone|mobile)\b/.test(label)) val = settings.candidatePhone || '';
      else if (/\b(years.*experience|experience)\b/.test(label) && settings.experienceYears) val = String(settings.experienceYears);
      if (!val) continue;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (input instanceof HTMLInputElement && setter) setter.call(input, val);
      else input.value = val;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  async function walkEasyApply(settings, jobPayload, maxSteps = 8) {
    for (let i = 0; i < maxSteps; i++) {
      await wait(1500);
      if (/application (?:was )?sent|application submitted|your application has been sent/i.test(document.body.innerText)) {
        return true;
      }
      const modal = [...document.querySelectorAll('[role="dialog"], .jobs-easy-apply-modal')].filter(visible).at(-1);
      if (!modal) return false;
      fillModalFields(modal, settings);
      await globalThis.CareerPilotMatch.fillLocalAiFields(modal);

      const invalid = [...modal.querySelectorAll(':invalid, [aria-required="true"]')].some(el => {
        if (!visible(el) || el.disabled) return false;
        if (el.type === 'radio' || el.type === 'checkbox') return !el.checked;
        return !String(el.value || '').trim();
      });
      if (invalid) return false;

      const nextBtn = [...modal.querySelectorAll('button[aria-label="Continue to next step"], button[aria-label="Review your application"], button[aria-label="Submit application"]')]
        .find(b => visible(b) && !b.disabled);
      if (!nextBtn) break;
      const label = norm(nextBtn.getAttribute('aria-label'));
      nextBtn.click();
      if (label.includes('submit')) {
        await wait(2500);
        return /application (?:was )?sent|application submitted|your application has been sent/i.test(document.body.innerText);
      }
    }
    return false;
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
})();
