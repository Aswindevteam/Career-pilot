// CareerPilot — External Company Portal Autofill & Apply Helper
// Injected on demand into external company-portal tabs opened/redirected from job portals.
(function () {
  'use strict';

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const norm = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const readText = el => String(el?.innerText ?? el?.textContent ?? '').trim();
  const normQuestion = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const visible = el => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  const COMPANY_SUFFIX_RE = /\b(?:it\s+systems|systems|technologies|technology|tech|solutions|services|consulting|consultancy|software|infotech|private|pvt|limited|ltd|llp|inc|llc|corp|corporation|india|global|labs|digital|group|enterprises|studio|studios|network|networks)\b/g;

  function findAvoidedCompany(candidates, avoidCompanies = []) {
    const list = (Array.isArray(avoidCompanies) ? avoidCompanies : [])
      .map(entry => String(entry || '').trim())
      .filter(Boolean);
    if (!list.length) return '';
    const values = (Array.isArray(candidates) ? candidates : [candidates])
      .map(v => String(v || '').trim())
      .filter(Boolean);
    for (const rawAvoid of list) {
      const base = normQuestion(rawAvoid);
      const stripped = base.replace(COMPANY_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
      const variants = stripped && stripped !== base && stripped.replace(/\s+/g, '').length >= 4 ? [base, stripped] : [base];
      for (const avoid of variants) {
        const compactAvoid = avoid.replace(/\s+/g, '');
        if (compactAvoid.length < 2) continue;
        const escaped = avoid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundary = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
        for (const value of values) {
          const comp = normQuestion(value);
          if (!comp) continue;
          if (boundary.test(comp)) return rawAvoid;
          if (compactAvoid.length >= 4 && comp.replace(/\s+/g, '').includes(compactAvoid)) return rawAvoid;
        }
      }
    }
    return '';
  }

  function showBanner(text, tone = 'info') {
    if (window.top !== window) return;
    let el = document.getElementById('cp-company-apply-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cp-company-apply-banner';
      Object.assign(el.style, {
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex: '2147483647',
        maxWidth: '380px',
        padding: '12px 14px',
        borderRadius: '10px',
        font: '600 12px/1.4 system-ui, -apple-system, sans-serif',
        boxShadow: '0 10px 30px rgba(0,0,0,0.28)',
        color: '#27313b',
        background: '#17231b',
        border: '1px solid #cbd2da',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px'
      });
      document.documentElement.appendChild(el);
    }
    el.style.borderColor = tone === 'success' ? '#64748b' : tone === 'warn' ? '#f5b041' : '#58a6ff';
    el.innerHTML = '';
    const msg = document.createElement('span');
    msg.textContent = 'CareerPilot: ' + text;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    Object.assign(close.style, {
      background: 'transparent', border: '0', color: '#68737f',
      fontSize: '16px', cursor: 'pointer', lineHeight: '1', padding: '0 2px'
    });
    close.onclick = () => el.remove();
    el.append(msg, close);
  }

  function isConfirmationPage(payload) {
    const body = norm(readText(document.body));
    const confirmedText = /thank you for applying|application (?:has been )?(?:submitted|received|confirmed)|successfully applied|you have applied|your application (?:was|has been) sent|we(?:'ve| have) received your application/.test(body);
    if (!confirmedText) return false;
    const hasActiveSubmit = [...document.querySelectorAll('form button[type="submit"], form input[type="submit"]')].some(visible);
    return !hasActiveSubmit && !findApplyCta(payload);
  }

  function isBrokenOrExpiredPage() {
    const body = norm(readText(document.body));
    if (/oops!\s*that page can(?:'|’)?t be found|404\s*(?:error|page not found|not found)?|page not found|nothing found at this location|this job (?:is )?no longer available|position has been filled|job posting has expired/.test(body)) {
      return 'Company portal link returned 404 or expired job page';
    }
    return '';
  }

  function findWorkdayApplyManuallyButton() {
    const byAutomation = document.querySelector('[data-automation-id="applyManually"], a[data-automation-id="applyManually"], button[data-automation-id="applyManually"]');
    if (byAutomation && visible(byAutomation)) return byAutomation;
    return [...document.querySelectorAll('a, button, [role="button"]')]
      .find(el => visible(el) && !el.disabled && /^apply manually$/i.test(norm(readText(el)))) || null;
  }

  function hasBlockingGate() {
    if (/myworkdaysite\.com$/i.test(location.hostname) &&
        /create account\s*\/\s*sign in|sign in with google|sign in with apple/i.test(readText(document.body))) {
      return 'Workday account sign-in is required before the application form is available';
    }
    const body = norm(readText(document.body));
    const captchaEl = document.querySelector(
      '.g-recaptcha, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], [data-sitekey], #challenge-form'
    );
    if (captchaEl && visible(captchaEl)) {
      return 'Verification / CAPTCHA detected on company portal';
    }
    if (/verify you are human|complete the captcha|checking your browser before accessing/i.test(body)) {
      return 'Anti-bot verification detected on company portal';
    }
    const visiblePassword = [...document.querySelectorAll('input[type="password"]')].some(visible);
    const hasEmailOrFileForm = [...document.querySelectorAll('input[type="file"], input[name*="resume" i], input[name*="first" i]')].some(visible);
    if (visiblePassword && !hasEmailOrFileForm) {
      return 'Company portal requires account login or registration';
    }
    if (/\b(?:enter|verify)\s+(?:the\s+)?(?:otp|verification code|one[- ]time password)\b/i.test(body)) {
      return 'Company portal requires OTP or email verification';
    }
    return '';
  }

  function isNonApplicationControl(el) {
    return !!el.closest('header, nav, footer, [role="search"]') || el.type === 'search';
  }

  function singleFieldPrompt(el) {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map(id => readText(document.getElementById(id))).filter(Boolean).join(' ');
      if (text) return text;
    }
    const directLabel = readText(el.labels?.[0]);
    if (directLabel) return directLabel;

    // Only walk up to a parent wrapper if it wraps strictly THIS single control (or control + unit dropdown like Year(s)/Month(s))
    let cur = el.parentElement;
    for (let depth = 0; cur && depth < 3; depth++, cur = cur.parentElement) {
      if (cur.tagName === 'FORM' || cur === document.body) break;
      const controlsInside = [...cur.querySelectorAll('input:not([type="hidden"]), textarea, select')]
        .filter(c => c.type !== 'submit' && c.type !== 'button' && c.type !== 'reset');
      const primaryControls = controlsInside.filter(c => {
        if (c === el) return true;
        if (c.tagName === 'SELECT' && c.options.length > 0 &&
            [...c.options].every(o => /\b(year|years|month|months|day|days|week|lpa|inr|usd)\b/i.test(o.textContent))) {
          return false;
        }
        return true;
      });
      if (primaryControls.length !== 1) break;
      const promptEl = cur.querySelector('legend, label, .label, [class*="label"], [class*="question"], th, dt');
      if (promptEl && promptEl !== el) {
        const txt = readText(promptEl);
        if (txt) return txt;
      }
    }

    const prev = el.previousElementSibling;
    if (prev && /^(LABEL|SPAN|STRONG|B|P|DIV)$/.test(prev.tagName) && !prev.querySelector('input, textarea, select')) {
      const txt = readText(prev);
      if (txt && txt.length <= 120) return txt;
    }
    return '';
  }

  function questionKeys(el) {
    const raw = [
      readText(el.labels?.[0]),
      el.getAttribute('aria-label'),
      singleFieldPrompt(el),
      el.placeholder,
      el.name,
      el.id
    ];
    return [...new Set(raw.map(normQuestion).filter(Boolean))];
  }

  function fieldLabel(el) {
    const parts = [
      readText(el.labels?.[0]),
      el.getAttribute('aria-label'),
      singleFieldPrompt(el),
      el.placeholder,
      el.name,
      el.id
    ];
    return norm([...new Set(parts.filter(Boolean))].join(' '));
  }

  function setInputValue(el, value) {
    const str = String(value ?? '');
    if (!str) return false;
    const proto = el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : (el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus?.();
    if (setter) setter.call(el, str);
    else el.value = str;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  function attachResume(fileInput, resume) {
    if (!resume?.bytesBase64 || fileInput.files?.length) return false;
    try {
      const binary = atob(resume.bytesBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], resume.filename || 'resume.pdf', {
        type: resume.mimeType || 'application/pdf'
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('input', { bubbles: true }));
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      return fileInput.files?.length > 0;
    } catch (_) {
      return false;
    }
  }

  function findFormScope() {
    const dialogs = [...document.querySelectorAll('[role="dialog"], .modal, [class*="applyModal"]')].filter(visible);
    if (dialogs.length) return dialogs[dialogs.length - 1];
    const forms = [...document.querySelectorAll('form')].filter(form => {
      if (!visible(form) || isNonApplicationControl(form)) return false;
      const inputs = [...form.querySelectorAll('input:not([type="hidden"]), textarea, select')].filter(visible);
      return inputs.length >= 2;
    });
    if (forms.length) return forms[forms.length - 1];
    return document.querySelector('main, [role="main"]') || document.body;
  }

  function applicationInputsInScope(scope) {
    return [...scope.querySelectorAll('input:not([type="hidden"]), textarea, select')].filter(el => {
      if (isNonApplicationControl(el) || el.disabled || el.readOnly) return false;
      if (el.type === 'file') return true;
      return visible(el);
    });
  }

  function roleMatchesText(text, payload) {
    const hay = norm(text);
    const targetWords = [
      ...(norm(payload?.job?.title || '').match(/[a-z0-9+#.]{3,}/g) || []),
      ...(norm(payload?.profile?.role || '').match(/[a-z0-9+#.]{3,}/g) || [])
    ].filter(w => !['and', 'the', 'for', 'with', 'job', 'senior', 'junior', 'lead', 'engineer', 'developer'].includes(w));
    const roleTerms = norm(`${payload?.job?.title || ''} ${payload?.profile?.role || ''}`);
    const nonTechTitle = /\b(graphic\s*design\w*|visual\s*design\w*|illustrator|video\s*editor|animator|content\s*writer|copywriter|hr\b|recruiter|sales\s*executive|business\s*development|telecaller|accountant)\b/i;
    if (nonTechTitle.test(hay) && !nonTechTitle.test(roleTerms)) return false;
    const ownedSkills = (payload?.profile?.skills || []).map(s => norm(s)).filter(Boolean);
    if (ownedSkills.length) {
      const specificFrameworks = ['next.js', 'nextjs', 'vue', 'flutter', 'laravel', 'django', 'ruby on rails', 'python', 'php', 'java', '.net', 'dotnet', 'c#', 'golang', 'rust', 'kotlin', 'swift'];
      for (const fw of specificFrameworks) {
        const re = new RegExp(`(?:^|[^a-z0-9+#])${fw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9+#])`, 'i');
        if (re.test(hay) && !re.test(roleTerms) && !ownedSkills.some(s => fw.includes(s) || s.includes(fw.replace('.js', '')))) {
          return false;
        }
      }
    }
    if (!targetWords.length) return true;
    return targetWords.some(w => hay.includes(w)) || (/\b(software|developer|engineer|frontend|backend|full\s*stack|react|angular|node|javascript)\b/i.test(hay) && /\b(software|developer|engineer|frontend|backend|full\s*stack)\b/i.test(roleTerms));
  }

  function looksLikeJobHeading(text) {
    const value = String(text || '').trim();
    if (!value || value.length > 120) return false;
    if (/\b(apply|application|career|careers|join us|life at|about us|building|our team|welcome|who we are|what we do|contact|culture)\b/i.test(value)) return false;
    if (/[.!?]/.test(value) && value.split(/\s+/).length > 5) return false;
    return true;
  }

  function findApplyCta(payload) {
    const exactOrCta = /^(?:apply|apply now|apply for this (?:job|position|role)|apply for job|apply online|start application|i'm interested|easy apply)$/i;
    const partial = /\bapply\s+(?:for\s+this\s+(?:job|position|role)|now|online)\b/i;
    const candidates = [...document.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"]')]
      .filter(el => visible(el) && !el.disabled && !isNonApplicationControl(el))
      .filter(el => {
        const text = norm(readText(el) || el.value || el.getAttribute('aria-label'));
        return exactOrCta.test(text) || partial.test(text);
      });
    if (!candidates.length) return null;
    if (candidates.length === 1) {
      const card = candidates[0].closest('article, section, li, tr, [class*="job"], [class*="career"]');
      const cardHeading = readText(card?.querySelector('h1, h2, h3, h4'));
      if (cardHeading && payload && looksLikeJobHeading(cardHeading) && !roleMatchesText(cardHeading, payload)) return null;
      return candidates[0];
    }
    // Multi-job careers page: pick only the Apply button whose job card matches target role/title.
    for (const el of candidates) {
      const card = el.closest('article, section, li, tr, [class*="job"], [class*="career"], div');
      const cardHeading = readText(card?.querySelector('h1, h2, h3, h4, strong, .title, [class*="title"]')) || readText(card).slice(0, 160);
      if (looksLikeJobHeading(cardHeading) && roleMatchesText(cardHeading, payload)) return el;
    }
    return null;
  }

  function splitName(fullName) {
    const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return { first: '', last: '' };
    if (parts.length === 1) return { first: parts[0], last: parts[0] };
    return { first: parts[0], last: parts.slice(1).join(' ') };
  }

  function selectBestOption(selectEl, targetText) {
    const target = norm(targetText);
    if (!target) return false;
    const options = [...selectEl.options].filter(opt => !opt.disabled && opt.value !== '');
    const exact = options.find(opt => norm(opt.textContent) === target || norm(opt.value) === target);
    const partial = exact || options.find(opt => norm(opt.textContent).includes(target) || target.includes(norm(opt.textContent)));
    if (!partial) return false;
    setInputValue(selectEl, partial.value);
    return true;
  }

  function fillFormFields(scope, payload) {
    const profile = payload.profile || {};
    const job = payload.job || {};
    const answers = payload.answers || [];
    const { first, last } = splitName(profile.candidateName);
    const city = Array.isArray(profile.cities) && profile.cities.length ? String(profile.cities[0]) : '';
    const years = profile.experienceYears ? String(profile.experienceYears) : '';
    const salary = profile.salaryMinLpa ? String(profile.salaryMinLpa) : '';
    const skillsList = Array.isArray(profile.skills) ? profile.skills.slice(0, 10).join(', ') : '';

    let filledCount = 0;

    // 1. Attach resume file if there is a resume file input (never attach PDF to photo/image-only inputs).
    const fileInputs = [...scope.querySelectorAll('input[type="file"]')].filter(el => !el.disabled && !isNonApplicationControl(el));
    if (fileInputs.length && payload.resume?.bytesBase64) {
      const resumeEligible = fileInputs.filter(el => {
        const accept = norm(el.getAttribute('accept') || '');
        const label = fieldLabel(el);
        if (/\b(photo|picture|avatar|headshot|selfie|image)\b/.test(label)) return false;
        if (accept && !/pdf|doc|docx|\*\/\*/i.test(accept) && /image|jpg|jpeg|png/i.test(accept)) return false;
        return true;
      });
      const resumeInput = resumeEligible.find(el => /resume|cv|curriculum/i.test(fieldLabel(el))) || resumeEligible[0];
      if (resumeInput && attachResume(resumeInput, payload.resume)) filledCount++;
    }

    // 2. Fill visible text, email, tel, number, textarea, select, and radio inputs.
    const inputs = applicationInputsInScope(scope);
    for (const el of inputs) {
      if (['file', 'submit', 'button', 'reset', 'image', 'hidden'].includes(el.type)) continue;
      if (el.type === 'radio') {
        if (el.checked) continue;
        const container = el.closest('fieldset, .form-group, .field, [class*="question"], div') || el.parentElement;
        const prompt = normQuestion(container?.querySelector('legend, label, [class*="label"]')?.innerText || fieldLabel(el));
        const choice = norm(el.labels?.[0]?.innerText || el.value);
        const match = answers.find(a => a.answer && a.normalizedQuestion === prompt);
        if (match && (norm(match.answer) === choice || choice.includes(norm(match.answer)))) {
          el.click();
          filledCount++;
        }
        continue;
      }
      if (el.type === 'checkbox') continue;
      const curVal = String(el.value || '').trim();
      if (curVal && curVal !== '0' && el.tagName !== 'SELECT') continue;
      if (el.tagName === 'SELECT' && el.selectedIndex > 0 && el.value) continue;

      const label = fieldLabel(el);
      const qKeys = questionKeys(el);

      // Saved Question Bank match first
      const savedAnswer = answers.find(a => a.answer && qKeys.includes(a.normalizedQuestion))?.answer;
      if (savedAnswer) {
        if (el.tagName === 'SELECT') {
          if (selectBestOption(el, savedAnswer)) filledCount++;
        } else if (setInputValue(el, savedAnswer)) {
          filledCount++;
        }
        continue;
      }

      if (el.tagName === 'SELECT') {
        const isUnitSelect = el.options.length > 0 &&
          [...el.options].every(o => /\b(year|years|month|months|day|days|week|lpa|inr|usd)\b/i.test(o.textContent));
        if (isUnitSelect) continue;
        if (/experience|years/.test(label) && years) {
          if (selectBestOption(el, years)) filledCount++;
        } else if (/\b(city|location)\b/.test(label) && city) {
          if (selectBestOption(el, city)) filledCount++;
        } else if (/\b(position|role|job\s*title|applying\s*for|designation)\b/.test(label)) {
          if (selectBestOption(el, job.title || profile.role || '')) filledCount++;
        }
        continue;
      }

      const ownPrompt = norm(singleFieldPrompt(el) || readText(el.labels?.[0]) || el.getAttribute('aria-label') || el.placeholder || '');
      const emailCheckTarget = ownPrompt || norm(`${el.name || ''} ${el.id || ''}`);
      let value = '';
      if (el.type === 'email' || (/\b(email|e-mail)\b/.test(emailCheckTarget) && !/manager|reference|company|employer|hr|secondary|alternate|friend/.test(emailCheckTarget))) {
        value = profile.candidateEmail || '';
      } else if (el.type === 'tel' || (/\b(phone|mobile|telephone|contact\s*(?:no|number)|whatsapp)\b/.test(label) && !/emergency|reference|manager|alt/.test(label))) {
        value = profile.candidatePhone || '';
      } else if (/\b(first\s*name|given\s*name|fname)\b/.test(label)) {
        value = first;
      } else if (/\b(last\s*name|surname|family\s*name|lname)\b/.test(label)) {
        value = last;
      } else if (/\b(full\s*name|your\s*name|applicant\s*name|candidate\s*name|^name$)\b/.test(label) && !/company|employer|school|college|university|project|reference|file/.test(label)) {
        value = profile.candidateName || '';
      } else if (/\b(position|role|applying\s*for|job\s*title|designation)\b/.test(label)) {
        value = job.title || profile.role || '';
      } else if (/\b(current\s*city|city|current\s*location|location)\b/.test(label) && !/relocat|prefer/.test(label)) {
        value = city;
      } else if (/\b(years\s*of\s*experience|total\s*(?:years\s*(?:of\s*)?)?experience|work\s*experience|relevant\s*(?:years\s*(?:of\s*)?)?experience|experience\s*\(years\))\b/.test(label)) {
        value = years;
      } else if (/\b(expected\s*(?:ctc|salary|compensation))\b/.test(label) && salary) {
        value = salary;
      } else if (el.tagName === 'TEXTAREA' && /\b(skills|tech\s*stack|technologies)\b/.test(label)) {
        value = skillsList;
      } else if (el.tagName === 'TEXTAREA' && /\b(cover\s*letter|summary|about\s*yourself|why\s*(?:do you|should we)|message\s*to|^message$|additional\s*info)\b/.test(label)) {
        value = `I am applying for the ${job.title || 'position'}${job.company ? ` at ${job.company}` : ''}.${years ? ` I have ${years}+ years of experience.` : ''}${skillsList ? ` Core skills: ${skillsList}.` : ''}`;
      }

      if (curVal === '0' && (!value || value === '0')) continue;
      if (value && setInputValue(el, value)) filledCount++;
    }

    return filledCount;
  }

  async function fillAiFields(scope, payload) {
    const controls = applicationInputsInScope(scope);
    const fields = [];
    const elements = [];
    for (const el of controls) {
      if (fields.length >= 12) break;
      if (['file', 'email', 'tel', 'password', 'hidden', 'checkbox', 'radio', 'submit', 'button', 'reset', 'date'].includes(el.type)) continue;
      if (el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA' && !['text', 'number', 'url'].includes(el.type)) continue;
      if (String(el.value || '').trim() && !(el.tagName === 'SELECT' && el.selectedIndex <= 0)) continue;
      const label = singleFieldPrompt(el) || readText(el.labels?.[0]) || el.getAttribute('aria-label') || el.placeholder || el.name || '';
      if (!label || /email|phone|mobile|password|captcha|otp|verification|passport|national id|social security|visa|work authori[sz]ation|gender|disability|race|ethnic|veteran|consent|privacy|terms|current salary|current ctc/i.test(label)) continue;
      const options = el.tagName === 'SELECT'
        ? [...el.options].filter(opt => !opt.disabled && opt.value).map(opt => readText(opt)).filter(Boolean)
        : [];
      fields.push({ label: label.slice(0, 200), type: el.tagName === 'SELECT' ? 'select' : el.tagName.toLowerCase(), options });
      elements.push(el);
    }
    if (!fields.length) return 0;
    const result = await new Promise(resolve => {
      chrome.runtime.sendMessage({ type: 'AI_FORM_SUGGEST', fields }, response => {
        resolve(chrome.runtime.lastError ? { ok: false } : response || { ok: false });
      });
    });
    if (!result?.ok) {
      if (result?.error) showBanner(`${result.error} Remaining unanswered fields need your review.`, 'warn');
      return 0;
    }
    let count = 0;
    for (const suggestion of result.suggestions || []) {
      const index = Number(String(suggestion.id || '').replace(/^f/, ''));
      const el = elements[index];
      if (!Number.isInteger(index) || !el || (el.value && String(el.value).trim())) continue;
      if (el.tagName === 'SELECT') {
        if (selectBestOption(el, suggestion.answer)) count++;
      } else if (setInputValue(el, suggestion.answer)) {
        count++;
      }
    }
    if (count) showBanner(`Filled ${count} additional field(s) from verified profile facts.`, 'info');
    return count;
  }

  function buildQuestionEntry(el, scope, payload) {
    const labelText = singleFieldPrompt(el) || readText(el.labels?.[0]) || el.getAttribute('aria-label') || el.placeholder || el.name || el.id || 'Required field';
    const key = questionKeys(el)[0] || normQuestion(labelText);
    if (!key) return null;
    const container = el.closest('fieldset, .form-group, .field, [class*="question"], div') || el.parentElement;
    const options = el.tagName === 'SELECT'
      ? [...el.options].map(o => o.textContent.trim()).filter(Boolean)
      : [...(container?.querySelectorAll('input[type="radio"]') || [])]
          .map(r => (readText(r.labels?.[0]) || r.value || '').trim()).filter(Boolean);
    return {
      key,
      entry: {
        question: labelText,
        options,
        portal: payload.portal || 'company',
        jobTitle: payload.job?.title || document.title || '',
        jobUrl: location.href
      }
    };
  }

  function findMissingRequiredFields(scope, payload) {
    const missing = [];
    const seen = new Set();
    const requiredControls = [...scope.querySelectorAll(
      'input[required], textarea[required], select[required], [aria-required="true"]'
    )].filter(el => !el.disabled && !isNonApplicationControl(el) && (el.type === 'file' || visible(el)));

    for (const el of requiredControls) {
      if (el.type === 'file' && el.files?.length) continue;
      if (el.type === 'radio') {
        const name = el.name;
        const checked = name
          ? [...scope.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`)].some(r => r.checked)
          : el.checked;
        if (checked) continue;
      } else if (el.type === 'checkbox') {
        if (el.checked) continue;
      } else if (el.tagName === 'SELECT') {
        if (el.value) continue;
      } else if (String(el.value || '').trim()) {
        continue;
      }

      const item = buildQuestionEntry(el, scope, payload);
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      missing.push(item.entry);
    }
    return missing;
  }

  function findPostSubmitValidationFields(scope, payload) {
    const missing = [];
    const seen = new Set();
    const controls = applicationInputsInScope(scope).filter(el => !['submit', 'button', 'reset', 'hidden'].includes(el.type));
    const isRedText = (node) => {
      try {
        const color = window.getComputedStyle?.(node)?.color || '';
        const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        return !!(m && Number(m[1]) >= 170 && Number(m[2]) <= 95 && Number(m[3]) <= 95);
      } catch (_) { return false; }
    };
    const isEmptyControl = (el) => {
      if (el.type === 'file') return !el.files?.length;
      if (el.type === 'checkbox') return !el.checked;
      if (el.type === 'radio') return !el.checked;
      return !String(el.value || '').trim();
    };

    for (const el of controls) {
      if (!isEmptyControl(el)) continue;
      const markedInvalid = el.getAttribute('aria-invalid') === 'true' ||
        /invalid|error/i.test(`${el.className || ''} ${el.parentElement?.className || ''}`);
      let hasFollowingError = markedInvalid;
      if (!hasFollowingError) {
        const wrapper = el.closest('.form-group, .field, [class*="field"], [class*="group"], [class*="input"], td, div') || el.parentElement;
        const msgNodes = wrapper
          ? [...wrapper.querySelectorAll('.error, .error-message, .invalid-feedback, .help-block, .text-danger, [class*="error" i], [class*="invalid" i], [role="alert"], small, span, p, div')]
          : [];
        hasFollowingError = msgNodes.some(node => {
          if (node === el || !visible(node) || node.querySelector('input, textarea, select')) return false;
          const follows = Boolean(el.compareDocumentPosition(node) & 4);
          if (!follows) return false;
          const msg = readText(node);
          if (!msg || msg.length > 140) return false;
          return isRedText(node) || /error|invalid|danger|alert/i.test(node.className || '') ||
            /^(?:enter\s+(?:the|a|your)|please\s+(?:enter|select|provide|fill|upload)|.*\b(?:is\s+required|cannot\s+be\s+empty|must\s+not\s+be\s+empty))\b/i.test(msg);
        });
      }
      if (!hasFollowingError) continue;
      const item = buildQuestionEntry(el, scope, payload);
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      missing.push(item.entry);
    }
    return missing;
  }

  function findActionButton(scope) {
    const buttons = [...scope.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]')]
      .filter(el => visible(el) && !el.disabled && !isNonApplicationControl(el));

    for (const el of buttons) {
      const label = norm(readText(el) || el.value || el.getAttribute('aria-label'));
      if (!label) continue;
      if (/^(?:next|continue|save\s*(?:&|and)?\s*continue|review(?:\s+application)?|proceed)$/.test(label)) {
        return { el, type: 'next' };
      }
    }
    for (const el of buttons) {
      const label = norm(readText(el) || el.value || el.getAttribute('aria-label'));
      if (/^(?:submit(?:\s+(?:my\s+|your\s+)?application)?|send\s+application|apply(?:\s+now)?|complete\s+application|finish)$/.test(label)) {
        return { el, type: 'submit' };
      }
    }
    const formSubmit = scope.querySelector('form button[type="submit"], form input[type="submit"]');
    if (formSubmit && visible(formSubmit) && !formSubmit.disabled) {
      const label = norm(readText(formSubmit) || formSubmit.value);
      if (!/search|login|sign in|register|cancel|reset/.test(label)) {
        return { el: formSubmit, type: 'submit' };
      }
    }
    return null;
  }

  async function waitForInteractiveContent(payload, timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isConfirmationPage(payload) || isBrokenOrExpiredPage() || hasBlockingGate()) return;
      const scope = findFormScope();
      if (applicationInputsInScope(scope).length >= 2 || findApplyCta(payload) || findWorkdayApplyManuallyButton()) return;
      await sleep(800);
    }
  }

  async function runCompanyApply(payload) {
    if (window.__cpCompanyApplyRunning) return;
    window.__cpCompanyApplyRunning = true;

    try {
      const avoided = findAvoidedCompany(
        [payload?.job?.company, document.title, location.hostname],
        payload?.profile?.avoidCompanies
      );
      if (avoided) {
        const reason = `Avoided company "${avoided}" — skipped auto-apply`;
        showBanner(reason, 'warn');
        if (window.top === window) {
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason
          });
        }
        return;
      }

      await waitForInteractiveContent(payload, window.top === window ? 8000 : 1500);

      if (isConfirmationPage(payload)) {
        showBanner('Application confirmed on company portal ✓', 'success');
        chrome.runtime.sendMessage({
          type: 'EXTERNAL_APPLIED',
          portal: payload.portal,
          job: payload.job,
          url: location.href
        });
        return;
      }

      const broken = isBrokenOrExpiredPage();
      if (broken && applicationInputsInScope(findFormScope()).length < 2 && !findApplyCta(payload)) {
        if (window.top === window) {
          showBanner(broken, 'warn');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason: broken
          });
        }
        return;
      }

      const gate = hasBlockingGate();
      if (gate) {
        showBanner(`${gate}. Finish on this tab.`, 'warn');
        chrome.runtime.sendMessage({
          type: 'EXTERNAL_NEEDS_REVIEW',
          portal: payload.portal,
          job: payload.job,
          url: location.href,
          reason: gate
        });
        return;
      }

      let scope = findFormScope();
      let inputs = applicationInputsInScope(scope);
      const isAtsFrame = /greenhouse|lever|ashby|workday|smartrecruiters|workable|icims|zohorecruit|taleo|bamboohr|jobvite|successfactors/i.test(location.href);
      if (window.top !== window && !isAtsFrame && inputs.length < 2) return;

      // Guard against single-job company pages whose heading is an unrelated discipline (e.g. Graphic Designers).
      if (window.top === window && inputs.length < 2 && !findApplyCta(payload)) {
        const heading = readText(document.querySelector('h1, h2'));
        if (looksLikeJobHeading(heading) && !roleMatchesText(heading, payload)) {
          const reason = `Role mismatch on company portal ("${heading}" does not match ${payload?.profile?.role || 'target role'})`;
          showBanner(reason, 'warn');
          chrome.runtime.sendMessage({ type: 'EXTERNAL_NEEDS_REVIEW', portal: payload.portal, job: payload.job, url: location.href, reason });
          return;
        }
      }

      // If we landed on a company JD page first, click its matching "Apply" CTA to reveal the form.
      if (inputs.length < 2 && !window.__cpClickedApplyCta) {
        const cta = findWorkdayApplyManuallyButton() || findApplyCta(payload);
        if (cta) {
          window.__cpClickedApplyCta = true;
          showBanner('Opening application form on company portal…', 'info');
          cta.click();
          await sleep(2500);
          const manualBtn = findWorkdayApplyManuallyButton();
          if (manualBtn) {
            manualBtn.click();
            await sleep(2500);
          }
          if (isConfirmationPage(payload)) {
            showBanner('Application confirmed on company portal ✓', 'success');
            chrome.runtime.sendMessage({ type: 'EXTERNAL_APPLIED', portal: payload.portal, job: payload.job, url: location.href });
            return;
          }
          const postGate = hasBlockingGate();
          if (postGate) {
            showBanner(`${postGate}. Finish on this tab.`, 'warn');
            chrome.runtime.sendMessage({ type: 'EXTERNAL_NEEDS_REVIEW', portal: payload.portal, job: payload.job, url: location.href, reason: postGate });
            return;
          }
          scope = findFormScope();
          inputs = applicationInputsInScope(scope);
        }
      }

      // Skip secondary iframes that don't actually contain application inputs.
      if (window.top !== window && inputs.length < 2) return;

      let totalFilled = 0;
      for (let step = 0; step < 6; step++) {
        scope = findFormScope();
        totalFilled += fillFormFields(scope, payload);
        totalFilled += await fillAiFields(scope, payload);

        const missing = findMissingRequiredFields(scope, payload);
        const form = scope.tagName === 'FORM' ? scope : scope.querySelector('form');
        const invalid = form
          ? [...form.querySelectorAll(':invalid')].some(el => visible(el) && !(el.type === 'file' && el.files?.length))
          : false;

        if (missing.length) {
          chrome.runtime.sendMessage({ type: 'SAVE_UNKNOWN_QUESTIONS', questions: missing });
          const note = `Filled ${totalFilled} field(s); ${missing.length} required field(s) need your input (saved to Question Bank).`;
          showBanner(note, 'warn');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason: note
          });
          return;
        }
        if (invalid) {
          const note = `Filled ${totalFilled} field(s); please verify invalid required field(s) and submit.`;
          showBanner(note, 'warn');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason: note
          });
          return;
        }

        const action = findActionButton(scope);
        if (!action) {
          const note = totalFilled > 0
            ? `Form not submitted: filled ${totalFilled} field(s), but no supported submit button was detected. Finish manually on this portal.`
            : 'No autofillable form found; complete manually on this tab.';
          showBanner(note, 'warn');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason: note
          });
          return;
        }

        if (action.type === 'next') {
          showBanner(`Advancing step ${step + 1} on company portal…`, 'info');
          action.el.click();
          await sleep(2200);
          if (isConfirmationPage(payload)) {
            showBanner('Application confirmed on company portal ✓', 'success');
            chrome.runtime.sendMessage({ type: 'EXTERNAL_APPLIED', portal: payload.portal, job: payload.job, url: location.href });
            return;
          }
          const stepGate = hasBlockingGate();
          if (stepGate) {
            showBanner(`${stepGate}. Finish on this tab.`, 'warn');
            chrome.runtime.sendMessage({ type: 'EXTERNAL_NEEDS_REVIEW', portal: payload.portal, job: payload.job, url: location.href, reason: stepGate });
            return;
          }
          continue;
        }

        // Final submit button when all required fields are valid & no blocking gate exists
        if (totalFilled === 0 && inputs.length === 0) {
          showBanner('No application fields detected; review manually before submitting.', 'warn');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_NEEDS_REVIEW',
            portal: payload.portal,
            job: payload.job,
            url: location.href,
            reason: 'No application fields detected on page'
          });
          return;
        }

        const allowedToSubmit = await new Promise(resolve => {
          chrome.runtime.sendMessage({ type: 'EXTERNAL_CAN_SUBMIT' }, response => {
            resolve(chrome.runtime.lastError ? { ok: false, reason: chrome.runtime.lastError.message } : response || { ok: false });
          });
        });
        if (!allowedToSubmit.ok) {
          const reason = allowedToSubmit.reason || 'Could not verify this job is still eligible';
          showBanner(reason + '; application not submitted.', 'warn');
          chrome.runtime.sendMessage({ type: 'EXTERNAL_NEEDS_REVIEW', portal: payload.portal, job: payload.job, url: location.href, reason });
          return;
        }
        showBanner('Submitting application on company portal…', 'info');
        action.el.click();
        await sleep(3000);
        if (isConfirmationPage(payload) || /thank|success|confirm|submitted/i.test(location.href)) {
          showBanner('Application submitted on company portal ✓', 'success');
          chrome.runtime.sendMessage({
            type: 'EXTERNAL_APPLIED',
            portal: payload.portal,
            job: payload.job,
            url: location.href
          });
        } else {
          const postScope = findFormScope();
          const postMissing = [
            ...findMissingRequiredFields(postScope, payload),
            ...findPostSubmitValidationFields(postScope, payload)
          ];
          const deduped = [];
          const seenPost = new Set();
          for (const item of postMissing) {
            const k = normQuestion(item.question);
            if (k && !seenPost.has(k)) {
              seenPost.add(k);
              deduped.push(item);
            }
          }
          if (deduped.length) {
            chrome.runtime.sendMessage({ type: 'SAVE_UNKNOWN_QUESTIONS', questions: deduped });
            const note = `Filled ${totalFilled} field(s); ${deduped.length} required field(s) need your input (saved to Question Bank).`;
            showBanner(note, 'warn');
            chrome.runtime.sendMessage({
              type: 'EXTERNAL_NEEDS_REVIEW',
              portal: payload.portal,
              job: payload.job,
              url: location.href,
              reason: note
            });
          } else {
            showBanner(`Filled ${totalFilled} field(s) & clicked Submit — please verify confirmation on page.`, 'warn');
            chrome.runtime.sendMessage({
              type: 'EXTERNAL_NEEDS_REVIEW',
              portal: payload.portal,
              job: payload.job,
              url: location.href,
              reason: 'Submitted or progressed on company portal; confirmation text not detected'
            });
          }
        }
        return;
      }

      showBanner('Multi-step company form reached step limit — review and finish manually.', 'warn');
      chrome.runtime.sendMessage({
        type: 'EXTERNAL_NEEDS_REVIEW',
        portal: payload.portal,
        job: payload.job,
        url: location.href,
        reason: 'Multi-step form requires manual completion'
      });
    } finally {
      window.__cpCompanyApplyRunning = false;
    }
  }

  globalThis.__cpStartCompanyApply = runCompanyApply;
})();
