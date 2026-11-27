// CareerPilot — Shine.com content script

(function () {
  'use strict';

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SCRAPE_JOBS') { sendResponse({ urls: scrapeJobUrls() }); }
    if (msg.type === 'APPLY_NOW')   { applyToCurrentJob().then(r => sendResponse(r)); return true; }
  });

  if (isListingPage()) {
    setTimeout(() => {
      const urls = scrapeJobUrls();
      const nextPages = [...new Set([...document.querySelectorAll('a[aria-label^="Page "]')]
        .map(a => a.href).filter(href => href && href !== location.href))].slice(0, 4);
      chrome.runtime.sendMessage({ type: 'JOB_FOUND', urls, nextPages });
    }, 3500);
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
    // Shine regularly changes result-card classes; its job URLs are the stable part.
    document.querySelectorAll('a[href*="/jobs/"]').forEach(a => {
      if (!a.href || !/shine\.com\/jobs\//.test(a.href)) return;
      links.add(a.href.split('?')[0]);
    });
    if (!links.size) console.warn('[CareerPilot] No Shine job links found on', location.href);
    return [...links].slice(0, 30);
  }

  function getJobTitle() {
    return document.querySelector('h1.job-title, .job-detail h1, [class*="jobTitle"] h1')?.innerText?.trim()
      || document.title.split('|')[0].trim();
  }
  function getCompany() {
    return document.querySelector('.company-name a, [class*="companyName"] a, .company a')?.innerText?.trim() || '';
  }
  function getLocation() {
    return document.querySelector('.job-location, .job-location span, [class*="location"], [class*="Location"]')?.innerText?.trim() || '';
  }

  async function autoApply() {
    const title   = getJobTitle();
    const company = getCompany();
    const location = getLocation();
    const jobText = `${title} ${document.body.innerText || ''}`.slice(0, 50000);
    const { score, minMatch } = await matchScore(jobText);

    const fit = await jobFitsProfile(title, location, jobText);
    if (!fit.ok || (minMatch > 0 && score < minMatch)) {
      chrome.runtime.sendMessage({ type: 'LOG', text: `Shine: skipped profile mismatch — "${title}" (${fit.reason})` });
      chrome.runtime.sendMessage({ type: 'SKIPPED', title, score, reason: fit.reason || 'match_below_threshold', missingSkills: fit.missingSkills || [], location, url: window.location.href, company, description: jobText.slice(0, 15000) });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }


    // detect login wall before even trying
    if (isLoginPage()) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'shine' });
      return; // background will re-navigate after login
    }

    // Prefer Shine's own Apply Now flow. Only use the external path when
    // there is no native button or the native click redirects outside Shine.
    const applyBtn = findApplyButton();
    if (!applyBtn) {
      const externalApplyUrl = findExternalApplyUrl('shine.com');
      if (externalApplyUrl) { reportExternalApply('shine', { title, company, location, score, description: jobText.slice(0, 15000) }, externalApplyUrl); return; }
      chrome.runtime.sendMessage({ type: 'LOG', text: `Shine: no apply button on "${title}"` });
      chrome.runtime.sendMessage({ type: 'SKIPPED', title, company, location, url: window.location.href, score, reason: 'no_apply_button', missingSkills: [] });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
      return;
    }

    chrome.runtime.sendMessage({ type: 'LOG', text: `Shine: applying "${title}" @ ${company}` });
    // Send the native Shine submission event before navigation can destroy this script.
    // External links are excluded; they are handled as Needs External Apply below.
    const clickedHref = applyBtn.href || applyBtn.getAttribute('data-href') || '';
    let nativeShineApply = true;
    try { if (clickedHref) { const target = new URL(clickedHref, window.location.href); nativeShineApply = target.hostname === 'shine.com' || target.hostname.endsWith('.shine.com'); } } catch (_) {}
    let reportedNativeApply = false;
    if (nativeShineApply) {
      chrome.runtime.sendMessage({ type: 'APPLIED', title, company, location, score, url: window.location.href, description: jobText.slice(0, 15000), confirmation: 'native_apply_click' });
      reportedNativeApply = true;
    }
    applyBtn.click();
    await wait(3000);
    const externalAfterClick = findExternalApplyUrl('shine.com');
    if (externalAfterClick && !reportedNativeApply) { reportExternalApply('shine', { title, company, location, score, description: jobText.slice(0, 15000) }, externalAfterClick); return; }

    // if a login modal appeared after clicking Apply
    if (isLoginPage() || document.querySelector('[class*="loginModal"],[id*="loginModal"]')) {
      chrome.runtime.sendMessage({ type: 'LOGIN_NEEDED', portal: 'shine' });
      return;
    }

    // confirm success
    const confirmed = !!document.querySelector('[class*="success"],[class*="thankYou"],[class*="applicationSuccess"]') ||
                      /successfully applied|application submitted|thank you for applying|application sent/i.test(document.body.innerText) || /\bapplied\b/i.test((applyBtn.innerText || applyBtn.textContent || ''));
    if (confirmed && !reportedNativeApply) {
      chrome.runtime.sendMessage({ type: 'APPLIED', title, company, location, score, url: window.location.href, description: jobText.slice(0, 15000) });
    } else if (!confirmed && !reportedNativeApply) {
      chrome.runtime.sendMessage({ type: 'LOG', text: `Shine: uncertain result for "${title}" — continuing` });
      chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
    }
  }

  function isLoginPage() {
    return /login|signin|sign-in/i.test(window.location.href) ||
           !!document.querySelector('input[type="password"]');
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

  function findApplyButton() {
    for (const el of document.querySelectorAll('button, a')) {
      const text = (el.innerText || '').trim().toLowerCase();
      if (text === 'apply' || text === 'apply now' || text === 'apply online') return el;
    }
    return null;
  }

  function skillMatches(text, skill) {
    const aliases = {
      javascript: ['javascript', 'java script', ' js ', '.js'], typescript: ['typescript', 'type script', ' ts ', '.ts'],
      'node.js': ['node.js', 'nodejs', 'node js'], angular: ['angular'], react: ['react', 'reactjs'],
      html: ['html', 'html5'], css: ['css', 'css3'], rxjs: ['rxjs', 'rx js'], sql: ['sql'],
      java: ['java'], python: ['python'], mongodb: ['mongodb', 'mongo db'], redis: ['redis'],
      git: ['git'], rest: ['rest api', 'restful', ' rest ']
    };
    const key = skill.toLowerCase().replace(/\s+/g, '');
    const terms = aliases[key] || [skill.toLowerCase()];
    const hay = ` ${text.toLowerCase().replace(/[^a-z0-9.+#]+/g, ' ')} `;
    return terms.some(term => hay.includes(term));
  }

  function matchScore(text) {
    return new Promise(resolve => chrome.storage.local.get(['skills', 'minMatch'], d => {
      const skills = d.skills || [];
      const jobSkills = ['JavaScript','TypeScript','RxJS','HTML','CSS','React','Angular','Vue','Node.js','Python','Java','SQL','MongoDB','Redis','Git','REST','Docker','AWS','Azure'].filter(skill => skillMatches(text, skill));
      const hits = jobSkills.filter(skill => skills.some(profileSkill => skillMatches(skill, profileSkill))).length;
      const score = jobSkills.length ? Math.round((hits / jobSkills.length) * 100) : (skills.length ? 0 : 50);
      resolve({ score, minMatch: Number(d.minMatch) || 75 });
    }));
  }

  function jobFitsProfile(title, location, text) {
    return new Promise(resolve => chrome.storage.local.get(['settings_shine'], data => {
      const settings = data.settings_shine || {};
      const role = (settings.role || '').toLowerCase();
      const words = role.match(/[a-z0-9]+/g) || [];
      const families = {
        software: ['software','developer','engineer','full stack','fullstack','backend','frontend','web'],
        testing: ['tester','testing','qa','quality assurance','automation test'],
        data: ['data','analyst','analytics','scientist'],
        design: ['design','designer','ui','ux'],
        devops: ['devops','sre','cloud','site reliability']
      };
      const family = Object.keys(families).find(k => words.some(w => families[k].includes(w))) || 'software';
      const titleText = `${title} ${text.slice(0, 800)}`.toLowerCase();
      const roleOk = families[family].some(term => titleText.includes(term));
      if (!roleOk) return resolve({ ok: false, reason: 'role' });
      const skills = settings.skills || [];
      const detectedSkills = ['JavaScript','TypeScript','RxJS','HTML','CSS','React','Angular','Vue','Node.js','Python','Java','SQL','MongoDB','Redis','Git','REST','Docker','AWS','Azure'].filter(skill => skillMatches(text, skill));
      const canonical = skill => {
        const k = String(skill).toLowerCase().replace(/\s+/g, '');
        return ({ js: 'javascript', javascript: 'javascript', ts: 'typescript', typescript: 'typescript', rxjs: 'rxjs', html: 'html', css: 'css', nodejs: 'node.js', 'node.js': 'node.js' }[k] || k);
      };
      const profileKeys = skills.map(canonical);
      const missingSkills = detectedSkills.filter(skill => !profileKeys.includes(canonical(skill)));
      if (skills.length && !skills.some(skill => skillMatches(text, skill))) return resolve({ ok: false, reason: 'skills', missingSkills });
      const cities = (settings.cities || []).map(c => c.toLowerCase());
      if (cities.length && location && !cities.some(c => location.toLowerCase().includes(c)) && !/remote|work from home|anywhere/i.test(location)) return resolve({ ok: false, reason: 'location', missingSkills });
      const candidateYears = Number(settings.experienceYears || 0);
      const years = titleText.match(/(\d+)\s*(?:-|to)\s*(\d+)\s*yrs?|((?:\d+))\+?\s*(?:years?|yrs?)/);
      const requiredYears = years ? Number(years[2] || years[3] || years[1] || 0) : 0;
      if (candidateYears && requiredYears > candidateYears + 5) return resolve({ ok: false, reason: 'experience', missingSkills });
      const minLpa = Number(settings.salaryMinLpa || 0);
      const maxLpa = Number(settings.salaryMaxLpa || 0);
      if (minLpa || maxLpa) {
        const salaryNumbers = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|l(?:pa)?)(?:\b|$)/ig)].map(m => Number(m[1])).filter(Number.isFinite);
        if (salaryNumbers.length) {
          const advertisedMin = Math.min(...salaryNumbers), advertisedMax = Math.max(...salaryNumbers);
          if (minLpa && advertisedMax < minLpa) return resolve({ ok: false, reason: 'salary', missingSkills });
          if (maxLpa && advertisedMin > maxLpa) return resolve({ ok: false, reason: 'salary', missingSkills });
        }
      }
      resolve({ ok: true, missingSkills });
    }));
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
})();
