// CareerPilot — Indeed content script
// Applies to straightforward Indeed-hosted jobs (inline modal, smartapply.indeed.com tab or iframe)
// and delegates external company portals safely without blocking popups or losing tabs.
(function () {
  'use strict';

  const { visible, norm, scoreDetails, jobText, jobFitsProfile, findExternalApplyControl, maybeEmailDraft } = globalThis.CareerPilotMatch;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const normQuestion = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const isTopFrame = window.top === window;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isTopFrame) return;
    if (message.type === 'SCRAPE_JOBS') sendResponse({ urls: scrapeJobUrls() });
    if (message.type === 'APPLY_NOW') {
      runAutoApply().then(() => sendResponse({ ok: true }));
      return true;
    }
  });

  if (isSmartApplyPage()) {
    setTimeout(runSmartApply, 2000);
  } else if (isTopFrame && isListingPage()) {
    collectListingJobs();
  } else if (isTopFrame && isJobPage()) {
    setTimeout(runAutoApply, 2500);
  }

  function detectVerificationGate() {
    const combined = norm(`${document.title} ${(document.body?.innerText || '').slice(0, 1400)}`);
    if (/\b(additional verification required|verify you are human|just a moment|checking your browser|security verification)\b/.test(combined)) {
      return true;
    }
    const hasJobDom = !!document.querySelector('[data-testid="jobsearch-JobInfoHeader-title"], #jobDescriptionText, a[href*="/viewjob"], a[href*="jk="]');
    return !hasJobDom && !!document.querySelector('iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="hcaptcha"], iframe[src*="recaptcha"]');
  }

  async function collectListingJobs() {
    let urls = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      await sleep(attempt === 0 ? 2500 : 1200);
      if (detectVerificationGate()) {
        chrome.runtime.sendMessage({
          type: 'PORTAL_ERROR',
          portal: 'indeed',
          keepTab: true,
          message: 'Indeed requires human verification (CAPTCHA / Cloudflare) — complete verification on the Indeed tab and start again.'
        });
        return;
      }
      urls = scrapeJobUrls();
      if (urls.length >= 10 || (attempt >= 2 && urls.length > 0)) break;
    }
    const nextPages = [...document.querySelectorAll('a[rel="next"], a[aria-label*="next" i], a[data-testid*="pagination-page-next"]')]
      .map(a => a.href).filter(href => href && /indeed\.com\/jobs(?:\?|\/|$)/i.test(href) && href !== location.href);
    chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls, nextPages });
    if (!urls.length) chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: 'Indeed: no job links found on this results page' });
  }

  async function runAutoApply() {
    try { await autoApply(); }
    catch (error) {
      chrome.runtime.sendMessage({ type: 'PORTAL_ERROR', portal: 'indeed',
        message: `Indeed job page failed: ${error?.message || String(error)}` });
    }
  }

  async function runSmartApply() {
    let activeJob = null;
    try {
      let ctx;
      for (let attempt = 0; attempt < 40; attempt++) {
        ctx = await chrome.runtime.sendMessage({ type: 'GET_JOB_CONTEXT', portal: 'indeed' });
        if (ctx?.ok && ctx.job) break;
        await sleep(500);
      }
      if (!ctx?.ok || !ctx?.job) {
        chrome.runtime.sendMessage({
          type: 'LOG', portal: 'indeed',
          text: 'Indeed: review tab could not link to the active job; submission was not attempted'
        });
        chrome.runtime.sendMessage({ type: 'SMART_APPLY_CONTEXT_MISSING', portal: 'indeed' });
        return;
      }
      if (window.__cpIndeedSmartApplyRunning) return;
      activeJob = ctx.job;
      chrome.runtime.sendMessage({
        type: 'LOG', portal: 'indeed', text: `Indeed: review tab linked to "${activeJob.title}"`
      });
      window.__cpIndeedSmartApplyRunning = true;
      const { settings_indeed: settings = {} } = await chrome.storage.local.get(['settings_indeed']);
      const payload = await chrome.runtime.sendMessage({ type: 'GET_RESUME_PAYLOAD', portal: 'indeed' }).catch(() => ({}));
      await completeIndeedFlow(ctx.job, 0, settings, payload?.resume || null, payload?.answers || settings.applicationAnswers || []);
    } catch (error) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed SmartApply error: ${error?.message || error}` });
      if (activeJob) {
        recordUnconfirmed(activeJob, `Indeed review error: ${error?.message || error}`);
      } else {
        chrome.runtime.sendMessage({ type: 'SMART_APPLY_CONTEXT_MISSING', portal: 'indeed' });
      }
    }
  }

  function isListingPage() {
    return /indeed\.com\/jobs(?:\?|\/|$)/i.test(location.href);
  }

  function isSmartApplyPage() {
    return /smartapply\.indeed\.com/i.test(location.hostname) || /\/indeedapply\b/i.test(location.pathname);
  }

  function isJobPage() {
    if (isSmartApplyPage()) return false;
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
        if (jk) urls.add(`${url.origin}/viewjob?jk=${encodeURIComponent(jk)}`);
      } catch (_) {}
    });
    return [...urls].slice(0, 25);
  }

  function jobTitle() {
    const raw = document.querySelector('[data-testid="jobsearch-JobInfoHeader-title"], h1.jobsearch-JobInfoHeader-title, h1#jobTitle')?.innerText?.trim()
      || document.querySelector('h1')?.innerText?.trim()
      || document.title.replace(/\s*[-–|]\s*Indeed.*$/i, '').split(/\s+[-–|]\s+/)[0].trim();
    return raw.replace(/\s*[-–]\s*job\s*post$/i, '').trim();
  }

  function readJob(selector) {
    return document.querySelector(selector)?.innerText?.trim() || '';
  }

  function finishSkipped(title, company, jobLocation, score, reason, missingSkills = [], jobUrl = window.location.href) {
    chrome.runtime.sendMessage({ type: 'SKIPPED', portal: 'indeed', title, company, location: jobLocation, score, reason, missingSkills, url: jobUrl });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed: ${reason} — "${title}"` });
    chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
  }

  function recordApplied(job) {
    chrome.runtime.sendMessage({ type: 'APPLIED', portal: 'indeed', ...job, url: job.url || location.href });
  }

  function indeedConfirmed() {
    const body = norm(document.body?.innerText || '');
    return /application submitted|you have applied|application has been sent|your application was sent|application was sent|application has been submitted|your application is on its way/i.test(body);
  }

  function recordUnconfirmed(job, reason) {
    chrome.runtime.sendMessage({ type: 'UNCONFIRMED_APPLY', portal: 'indeed', url: job.url, reason });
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

  async function findIndeedApplyControl(timeoutMs = 4000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const external = findExternalApplyControl('indeed.com');
      if (external) return { kind: 'external', control: external };

      const byId = document.querySelector('#indeedApplyButton, [data-testid="indeedApplyButton"]');
      if (byId && visible(byId) && !byId.disabled) return { kind: 'native', element: byId };

      const apply = [...document.querySelectorAll('button, a, [role="button"]')].find((el) => {
        if (!visible(el) || el.disabled) return false;
        return /apply with indeed|apply now|easily apply/i.test(norm(`${el.innerText} ${el.getAttribute('aria-label')}`));
      });
      if (apply) return { kind: 'native', element: apply };
      await sleep(500);
    }
    return null;
  }

  async function autoApply() {
    const permission = await chrome.runtime.sendMessage({ type: 'CAN_APPLY', portal: 'indeed' }).catch(() => ({ ok: false }));
    if (!permission?.ok) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed: skipped inactive/unmatched job tab (${permission?.reason || 'not active session tab'})` });
      return;
    }

    if (detectVerificationGate()) {
      chrome.runtime.sendMessage({
        type: 'PORTAL_ERROR',
        portal: 'indeed',
        keepTab: true,
        message: 'Indeed requires human verification (CAPTCHA / Cloudflare) — complete verification on the Indeed tab and start again.'
      });
      return;
    }

    const title = jobTitle();
    const company = readJob('[data-testid="inlineHeader-companyName"] a, [data-testid="inlineHeader-companyName"], [data-testid="jobsearch-JobInfoHeader-companyName"] a, [data-testid="jobsearch-JobInfoHeader-companyName"], [data-company-name="true"], [data-testid="company-name"], .jobsearch-InlineCompanyRating-companyHeader');
    const jobLocation = readJob('[data-testid="job-location"], #jobLocationText, [data-testid="jobsearch-JobInfoHeader-companyLocation"], [data-testid="jobsearch-JobInfoHeader-subtitle"], .jobsearch-JobInfoHeader-subtitle, [class*="jobLocation"]');
    const salaryText = readJob('#salaryInfoAndJobType, [data-testid="attribute_snippet_testid"]');
    const description = jobText(['#jobDescriptionText', '[data-testid="jobDescriptionText"]', '[class*="jobDescription"]']);

    const { settings_indeed: profileSettings = {}, skills: storedSkills = [], minMatch: storedMin } =
      await chrome.storage.local.get(['settings_indeed', 'skills', 'minMatch']);
    const settings = {
      ...profileSettings,
      skills: (profileSettings.skills?.length ? profileSettings.skills : storedSkills) || []
    };
    const minMatch = Number(settings.minMatch ?? storedMin) || 75;
    const { score, missingSkills } = scoreDetails(description, settings.skills);
    const fit = jobFitsProfile({ title, company, location: jobLocation, text: description, salaryText }, settings);

    if (!fit.ok) return finishSkipped(title, company, jobLocation, score, fit.reason, fit.missingSkills || missingSkills);
    if (score < minMatch) return finishSkipped(title, company, jobLocation, score, `match score ${score}% is below your ${minMatch}% minimum`, missingSkills);
    if (/login|signin/i.test(location.pathname) || document.querySelector('input[type="password"]')) {
      return finishSkipped(title, company, jobLocation, score, 'sign-in required; sign in to Indeed and restart the run', missingSkills);
    }
    if (/you have already applied|application submitted|you applied/i.test(norm(document.body.innerText))) {
      return recordApplied({ title, company, location: jobLocation, score, url: location.href });
    }

    const jobPayload = { title, company, location: jobLocation, score, description, url: location.href, missingSkills };
    if (await globalThis.CareerPilotMatch.alreadyTracked('indeed', jobPayload)) return;
    if (await maybeEmailDraft('indeed', jobPayload)) return;

    const found = await findIndeedApplyControl(4000);
    if (!found) {
      return finishSkipped(title, company, jobLocation, score, 'no Indeed-hosted Apply button; this job may use an external application', missingSkills);
    }

    if (found.kind === 'external') {
      const externalControl = found.control;
      await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'indeed', ...jobPayload });
      await reportExternalApply('indeed', jobPayload, externalControl.url, externalControl.redirectUrl || '', externalControl.clickRequired);
      if (externalControl.clickRequired && !externalControl.redirectUrl) externalControl.element.click();
      return;
    }

    const apply = found.element;
    await chrome.runtime.sendMessage({ type: 'JOB_CONTEXT', portal: 'indeed', ...jobPayload });
    const applyHref = apply.href || apply.getAttribute('data-href') || '';
    if (applyHref && /indeed\.com/i.test(applyHref) && /applystart|rc\/clk/i.test(applyHref)) {
      await reportExternalApply('indeed', jobPayload, location.href, applyHref, false);
      return;
    }

    await chrome.runtime.sendMessage({ type: 'EXPECT_SMART_APPLY', portal: 'indeed' });
    chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed: clicking "${norm(apply.innerText || 'Apply')}" on "${title}"` });
    apply.click();
    await sleep(2500);

    // Do not inspect the original job tab while a separate Indeed review tab is opening.
    for (let attempt = 0; attempt < 40; attempt++) {
      const state = await chrome.runtime.sendMessage({ type: 'SMART_APPLY_STATUS', portal: 'indeed' });
      if (state?.open || state?.pending) {
        chrome.runtime.sendMessage({
          type: 'LOG', portal: 'indeed',
          text: `Indeed: waiting for the application review tab for "${title}"`
        });
        return;
      }
      await sleep(500);
    }

    const externalAfterClick = findExternalApplyControl('indeed.com');
    if (externalAfterClick) {
      await reportExternalApply('indeed', jobPayload, externalAfterClick.url, externalAfterClick.redirectUrl || '', externalAfterClick.clickRequired);
      if (externalAfterClick.clickRequired && !externalAfterClick.redirectUrl) externalAfterClick.element.click();
      return;
    }

    // If Indeed rendered smartapply.indeed.com inside an iframe modal, let the iframe script handle it.
    const smartIframe = [...document.querySelectorAll('iframe')].find(f => visible(f) && /smartapply|indeedapply/i.test(f.src || ''));
    if (smartIframe) {
      chrome.runtime.sendMessage({ type: 'LOG', portal: 'indeed', text: `Indeed: SmartApply modal iframe opened for "${title}"` });
      return;
    }

    const payload = await chrome.runtime.sendMessage({ type: 'GET_RESUME_PAYLOAD', portal: 'indeed' }).catch(() => ({}));
    await completeIndeedFlow(jobPayload, 0, settings, payload?.resume || null, payload?.answers || settings.applicationAnswers || []);
  }

  function attachResume(fileInput, resume) {
    if (!resume?.bytesBase64 || fileInput.files?.length) return;
    try {
      const binary = atob(resume.bytesBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], resume.filename || 'resume.pdf', { type: resume.mimeType || 'application/pdf' });
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('input', { bubbles: true }));
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (_) {}
  }

  async function fillKnownFields(scope, profile, resume, answers = []) {
    if (resume?.bytesBase64) {
      for (const fileEl of scope.querySelectorAll('input[type="file"]')) {
        if (!fileEl.disabled) attachResume(fileEl, resume);
      }
    }
    for (const input of scope.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, select')) {
      if (!visible(input) || input.disabled) continue;
      if (input.value) continue;
      const promptText = input.labels?.[0]?.innerText || input.getAttribute('aria-label') || input.placeholder || input.name || input.id || '';
      const qKey = normQuestion(promptText);
      const savedAnswer = answers.find(a => a.answer && a.normalizedQuestion === qKey)?.answer;
      const label = norm([input.getAttribute('aria-label'), input.placeholder, input.name, input.id, input.labels?.[0]?.innerText].filter(Boolean).join(' '));
      let value = savedAnswer || '';
      if (!value) {
        if (input.type === 'email' || /\b(email|e-mail)\b/.test(label)) value = profile.candidateEmail || '';
        else if (input.type === 'tel' || /\b(phone|mobile|telephone)\b/.test(label)) value = profile.candidatePhone || '';
        else if (/\b(full name|your name|applicant name)\b/.test(label)) value = profile.candidateName || '';
        else if (/\b(city|location)\b/.test(label) && profile.cities?.length) value = profile.cities[0];
        else if (/\b(years.*experience|total experience)\b/.test(label) && profile.experienceYears) value = String(profile.experienceYears);
      }
      if (!value) continue;
      if (input.tagName === 'SELECT') {
        const opt = [...input.options].find(o => norm(o.textContent) === norm(value) || norm(o.value) === norm(value));
        if (opt) input.value = opt.value;
      } else {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (input instanceof HTMLInputElement && setter) setter.call(input, value);
        else input.value = value;
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  async function completeIndeedFlow(job, steps = 0, profile = {}, resume = null, answers = []) {
    const body = norm(document.body?.innerText || '');
    if (indeedConfirmed()) {
      return recordApplied(job);
    }
    if (/verify you are human|complete the captcha|enter the code|sign in|create an account/i.test(body) && document.querySelector('input[type="password"], iframe[src*="captcha"], iframe[src*="turnstile"]')) {
      return recordUnconfirmed(job, 'Indeed application requires sign-in or verification');
    }
    if (steps >= 8) return recordUnconfirmed(job, 'Indeed application needs manual review to finish');

    const dialogs = [...document.querySelectorAll('[role="dialog"], .ia-IndeedApply, #ia-container')].filter(visible);
    const scope = dialogs.at(-1) || document;
    const submit = [...scope.querySelectorAll('button, input[type="submit"], [role="button"]')].find((el) =>
      visible(el) && !el.disabled && /^(submit(?: (?:your|my|the))? application|submit|apply)$/.test(norm(el.innerText || el.value || el.getAttribute('aria-label'))));
    const next = [...scope.querySelectorAll('button')].find((el) =>
      visible(el) && !el.disabled && /^(continue|next|review your application|continue application)$/.test(norm(el.innerText || el.getAttribute('aria-label'))));
    const form = (submit || next)?.closest('form') || scope.querySelector('form');

    await fillKnownFields(scope, profile, resume, answers);
    await globalThis.CareerPilotMatch.fillLocalAiFields(scope);
    const invalidVisible = form
      ? [...form.querySelectorAll(':invalid')].some(el => visible(el) && !(el.type === 'file' && el.files?.length))
      : false;
    if (invalidVisible) return recordUnconfirmed(job, 'Indeed application has unanswered required fields');

    if (submit) {
      chrome.runtime.sendMessage({
        type: 'LOG', portal: 'indeed', text: `Indeed: submitting final review for "${job.title}"`
      });
      submit.click();
      for (let attempt = 0; attempt < 30; attempt++) {
        await sleep(500);
        if (indeedConfirmed()) {
          return recordApplied(job);
        }
      }
      return recordUnconfirmed(job, 'Indeed Submit was clicked, but no submission confirmation appeared');
    }
    if (next) {
      next.click();
      await sleep(1800);
      return completeIndeedFlow(job, steps + 1, profile, resume, answers);
    }
    if (steps < 3) {
      await sleep(1000);
      return completeIndeedFlow(job, steps + 1, profile, resume, answers);
    }
    recordUnconfirmed(job, 'Indeed application needs a manual step (questions, sign-in, or external site)');
  }
})();
