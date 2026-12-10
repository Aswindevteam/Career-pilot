// CareerPilot — Auto-Apply Worker (Playwright)
// Reads env: PORTALS, PORTAL_EMAIL, PORTAL_PASS, ROLE, SKILLS, MIN_MATCH, DAILY_CAP
// Writes: STATUS_FILE (JSON), SCREENSHOT_FILE (PNG per portal), LOG_FILE (text)

const { chromium } = require('playwright');
const fs   = require('fs');
const path = require('path');
const mongoose = require('mongoose');

// ── Config from env ──
const PORTALS          = (process.env.PORTALS || 'shine').split(',').map(s => s.trim()).filter(Boolean);
const EMAIL            = process.env.PORTAL_EMAIL || '';
const PASS             = process.env.PORTAL_PASS  || '';
const USER_ID          = process.env.USER_ID || '';
const ROLE             = process.env.ROLE         || 'Software Engineer';
const SKILLS           = (process.env.SKILLS      || 'javascript,react,node,python,java').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const CITIES           = (process.env.CITIES      || '').split(',').map(s => s.trim()).filter(Boolean);
const TARGET_COUNTRY   = process.env.TARGET_COUNTRY || 'India';
const MATCH_CITIES     = CITIES.length ? CITIES : [TARGET_COUNTRY];
const EXPERIENCE_YEARS = Number(process.env.EXPERIENCE_YEARS || 0);
const SALARY_MIN_LPA   = Number(process.env.SALARY_MIN_LPA || 0);
const SALARY_MAX_LPA   = Number(process.env.SALARY_MAX_LPA || 0);
const REQUIRE_VISA_SPONSORSHIP = process.env.REQUIRE_VISA_SPONSORSHIP === 'true';
const CANDIDATE_NAME   = process.env.CANDIDATE_NAME || '';
const CANDIDATE_EMAIL  = process.env.CANDIDATE_EMAIL || '';
const CANDIDATE_PHONE  = process.env.CANDIDATE_PHONE || '';
const RESUME_PATH      = process.env.RESUME_PATH || '';
const MIN_MATCH        = parseInt(process.env.MIN_MATCH  || '60');
const DAILY_CAP        = parseInt(process.env.DAILY_CAP  || '20');
let APPLICATION_ANSWERS = [];
try { APPLICATION_ANSWERS = JSON.parse(process.env.APPLICATION_ANSWERS || '[]'); } catch (_) {}
let AVOID_COMPANIES = [];
try { AVOID_COMPANIES = JSON.parse(process.env.AVOID_COMPANIES || '[]'); } catch (_) {}

const SCREENSHOT_DIR  = process.env.SCREENSHOT_DIR  || path.join(__dirname, '..', 'screenshots');
const USER_DATA_DIR   = process.env.USER_DATA_DIR   || path.join(__dirname, '..', 'browser-profile');
const STATUS_FILE     = process.env.STATUS_FILE     || path.join(SCREENSHOT_DIR, 'status.json');
const SCREENSHOT_FILE = process.env.SCREENSHOT_FILE || path.join(SCREENSHOT_DIR, 'latest.png');
const LOG_FILE        = STATUS_FILE.replace(/status-/, 'log-').replace('.json', '.txt');

[SCREENSHOT_DIR, USER_DATA_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

// ── Logging ──
function log(msg) {
  const line = new Date().toISOString() + ' ' + msg;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch(e) {}
}

function writeStatus(step, error) {
  log('STATUS: ' + step + (error ? ' | ' + error : ''));
  try {
    fs.writeFileSync(STATUS_FILE, JSON.stringify({ step, error: error || null, ts: Date.now() }));
  } catch(e) {}
}

const PORTAL_DOMAINS = {
  naukri: ['naukri.com'], shine: ['shine.com'], hirist: ['hirist.com'],
  linkedin: ['linkedin.com'], indeed: ['indeed.com']
};

function isPortalUrl(value, portal) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return (PORTAL_DOMAINS[portal] || []).some(domain => host === domain || host.endsWith('.' + domain));
  } catch (_) { return false; }
}

async function findExternalApplyUrl(page, portal) {
  const controls = await page.$$('a, button, [role="button"]');
  for (const control of controls) {
    const label = ((await control.innerText().catch(() => '')) + ' ' +
      (await control.getAttribute('aria-label').catch(() => ''))).replace(/\s+/g, ' ').trim().toLowerCase();
    if (!/apply/.test(label) || !await control.isVisible().catch(() => false)) continue;
    const href = await control.getAttribute('href').catch(() => '') ||
      await control.getAttribute('data-href').catch(() => '') || '';
    let target = '';
    try {
      const parsed = new URL(href, page.url());
      if (/^https?:$/.test(parsed.protocol) && !isPortalUrl(parsed.href, portal)) target = parsed.href;
    } catch (_) {}
    if (target || /apply\s+(?:on|via)\s+(?:the\s+)?(?:(?:company|employer)\s+)?site|company\s+website|external\s+application/.test(label)) {
      return target || page.url();
    }
  }
  return '';
}

async function detectExternalRedirect(page, portal, previousUrls) {
  if (page.url() && !isPortalUrl(page.url(), portal)) return page.url();
  for (const candidate of page.context().pages().slice().reverse()) {
    const url = candidate.url();
    if (/^https?:/i.test(url) && !isPortalUrl(url, portal) && !previousUrls.has(url)) return url;
  }
  return '';
}

async function recordExternalApplication({ portal, title, company, location, url, externalApplyUrl, matchScore }) {
  if (!USER_ID || !url || !portal || !title) {
    log('Cannot persist external application: user, job URL, portal, or title is missing');
    return false;
  }
  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGO_URI || 'mongodb://admin:changeme@localhost:27017/jobagent?authSource=admin');
    }
    const Job = require('../models/Job');
    const Application = require('../models/Application');
    const job = await Job.findOneAndUpdate(
      { portal, url },
      { $set: { title, company, location, portal, url, applicationRoute: 'external', externalApplyUrl: externalApplyUrl || '' } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    await Application.findOneAndUpdate(
      { user: USER_ID, job: job._id },
      { $set: { status: 'needs_external_apply', portal, matchScore, applicationRoute: 'external', externalApplyUrl: externalApplyUrl || '' },
        $setOnInsert: { user: USER_ID, job: job._id } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    log('Queued external application for manual completion: ' + title + ' (' + portal + ')');
    return true;
  } catch (error) {
    log('Could not persist external application for ' + title + ': ' + error.message);
    return false;
  }
}

function normalizeQuestion(value) {
  return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function saveUnknownQuestion({ question, options = [], portal, jobTitle, jobUrl }) {
  const normalizedQuestion = normalizeQuestion(question);
  if (!USER_ID || !normalizedQuestion) return;
  try {
    if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGO_URI || 'mongodb://admin:changeme@localhost:27017/jobagent?authSource=admin');
    const User = require('../models/User');
    const user = await User.findById(USER_ID);
    if (!user) return;
    const existing = user.applicationQuestions.find(item => item.normalizedQuestion === normalizedQuestion);
    const data = { question, options, portal, jobTitle, jobUrl, lastSeenAt: new Date() };
    if (existing) Object.assign(existing, data); else user.applicationQuestions.push({ normalizedQuestion, ...data });
    await user.save();
    log('Saved unanswered application question: ' + question);
  } catch (error) { log('Could not save application question: ' + error.message); }
}

async function resolveRequiredFields(dialog, context) {
  const fields = dialog.locator('input[required], textarea[required], select[required], input[aria-required="true"], textarea[aria-required="true"], select[aria-required="true"]');
  let missing = false;
  for (let i = 0; i < await fields.count(); i++) {
    const field = fields.nth(i);
    if (!await field.isVisible().catch(() => false)) continue;
    if (await field.evaluate(el => el.type === 'radio' || el.type === 'checkbox' ? el.checked : !!el.value).catch(() => true)) continue;
    const details = await field.evaluate((el) => {
      const clean = text => (text || '').replace(/\s+/g, ' ').trim();
      const container = el.closest('.fb-dash-form-element, [data-test-form-element], fieldset') || el.parentElement;
      const choice = el.labels?.length ? clean(el.labels[0].innerText) : clean(el.value);
      const prompt = clean(container?.querySelector('legend, label, [id*="label"]')?.innerText);
      const question = prompt || clean(el.getAttribute('aria-label')) || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name')) || 'Required application field';
      const options = el.tagName === 'SELECT'
        ? Array.from(el.options).map(x => clean(x.textContent)).filter(Boolean)
        : Array.from(container?.querySelectorAll('input[type="radio"]') || []).map(x => clean(x.labels?.[0]?.innerText || x.value)).filter(Boolean);
      return { question, options, choice, tag: el.tagName.toLowerCase(), type: el.type };
    }).catch(() => ({ question: 'Required application field', options: [], choice: '', tag: '', type: '' }));
    const answer = APPLICATION_ANSWERS.find(a => a.normalizedQuestion === normalizeQuestion(details.question))?.answer;
    if (answer && details.tag === 'select') { await field.selectOption({ label: answer }).catch(() => field.selectOption(answer).catch(() => {})); continue; }
    if (answer && details.type === 'radio') {
      if (normalizeQuestion(answer) === normalizeQuestion(details.choice)) await field.check().catch(() => {});
      continue;
    }
    if (answer && !['radio', 'checkbox'].includes(details.type)) { await field.fill(answer).catch(() => {}); continue; }
    missing = true;
    await saveUnknownQuestion({ question: details.question, options: details.options, ...context });
  }
  return missing;
}
// ── Helpers ──
const delay = ms => new Promise(r => setTimeout(r, ms + Math.random() * 500));

async function snap(page) {
  try { await page.screenshot({ path: SCREENSHOT_FILE, timeout: 6000 }); } catch(e) {}
}

function matchScore(text, title = '') {
  const hay = `${title} ${text || ''}`.toLowerCase();
  const hits = SKILLS.filter(s => hay.includes(s)).length;
  return SKILLS.length ? Math.round((hits / SKILLS.length) * 100) : 50;
}

const CITY_ALIASES = {
  uae: ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah'],
  'united arab emirates': ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah'],
  india: ['india', 'chennai', 'bangalore', 'bengaluru', 'mumbai', 'hyderabad', 'pune', 'delhi', 'kolkata', 'noida', 'gurgaon', 'gurugram', 'kochi', 'coimbatore', 'ahmedabad', 'jaipur', 'chandigarh'],
  kuwait: ['kuwait', 'kuwait city'],
  oman: ['oman', 'muscat', 'salalah'],
  bahrain: ['bahrain', 'manama'],
  uk: ['uk', 'united kingdom', 'london', 'manchester', 'birmingham'],
  'united kingdom': ['uk', 'united kingdom', 'london', 'manchester', 'birmingham'],
  germany: ['germany', 'berlin', 'munich', 'hamburg', 'frankfurt'],
  canada: ['canada', 'toronto', 'vancouver', 'montreal'],
  australia: ['australia', 'sydney', 'melbourne', 'brisbane'],
  netherlands: ['netherlands', 'amsterdam', 'rotterdam'],
  qatar: ['qatar', 'doha'],
  'saudi arabia': ['saudi arabia', 'riyadh', 'jeddah', 'dammam'],
  bangalore: ['bangalore', 'bengaluru'],
  bengaluru: ['bangalore', 'bengaluru'],
  gurgaon: ['gurgaon', 'gurugram'],
  gurugram: ['gurgaon', 'gurugram'],
  delhi: ['delhi', 'new delhi', 'delhi ncr', 'ncr'],
  mumbai: ['mumbai', 'navi mumbai', 'thane', 'bombay'],
  hyderabad: ['hyderabad', 'secunderabad'],
  kochi: ['kochi', 'cochin'],
  thiruvananthapuram: ['thiruvananthapuram', 'trivandrum'],
  kolkata: ['kolkata', 'calcutta'],
  chennai: ['chennai', 'madras'],
  noida: ['noida', 'greater noida']
};

function buildSearchUrl(portal) {
  const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const physicalCities = CITIES.filter(c => !/^remote$/i.test(c));
  const wantsRemote = CITIES.some(c => /^remote$/i.test(c));
  const primaryCity = physicalCities[0] || (wantsRemote ? 'Remote' : TARGET_COUNTRY);
  const terms = [ROLE, ...SKILLS.slice(0, 2)].filter(Boolean).join(' ');

  if (portal === 'naukri') {
    const pathPart = `${slug(ROLE)}-jobs${physicalCities.length === 1 ? '-in-' + slug(physicalCities[0]) : ''}`;
    const p = new URLSearchParams();
    p.set('k', [ROLE, ...SKILLS.slice(0, 3)].filter(Boolean).join(', '));
    if (physicalCities.length) p.set('l', physicalCities.join(', '));
    if (EXPERIENCE_YEARS > 0) p.set('experience', String(Math.floor(EXPERIENCE_YEARS)));
    if (wantsRemote && !physicalCities.length) p.set('wfhType', '2');
    return `https://www.naukri.com/${pathPart}?${p.toString()}`;
  }
  if (portal === 'shine') {
    const pathPart = `${slug(terms)}-jobs${physicalCities.length === 1 ? '-in-' + slug(physicalCities[0]) : ''}`;
    const p = new URLSearchParams();
    p.set('q', terms);
    if (CITIES.length) p.set('loc', CITIES.join(', '));
    if (EXPERIENCE_YEARS > 0) p.set('minexp', String(Math.floor(EXPERIENCE_YEARS)));
    if (SALARY_MIN_LPA > 0) p.set('minsal', String(SALARY_MIN_LPA));
    return `https://www.shine.com/job-search/${pathPart}?${p.toString()}`;
  }
  if (portal === 'hirist') {
    const p = new URLSearchParams();
    p.set('q', [terms, physicalCities[0]].filter(Boolean).join(' '));
    if (CITIES.length) p.set('loc', CITIES.join(', '));
    if (EXPERIENCE_YEARS > 0) {
      p.set('minexp', String(Math.max(0, Math.floor(EXPERIENCE_YEARS) - 1)));
      p.set('maxexp', String(Math.ceil(EXPERIENCE_YEARS) + 1));
    }
    return `https://www.hirist.com/search/?${p.toString()}`;
  }
  if (portal === 'linkedin') {
    const p = new URLSearchParams();
    p.set('keywords', terms);
    if (physicalCities.length) p.set('location', physicalCities[0]);
    else if (wantsRemote) p.set('location', 'India');
    if (wantsRemote && !physicalCities.length) p.set('f_WT', '2');
    if (EXPERIENCE_YEARS > 0) p.set('f_E', EXPERIENCE_YEARS <= 1 ? '2' : EXPERIENCE_YEARS <= 3 ? '2,3' : '3,4');
    return `https://www.linkedin.com/jobs/search/?${p.toString()}`;
  }
  const useIndia = TARGET_COUNTRY === 'India';
  const p = new URLSearchParams();
  p.set('q', terms);
  if (primaryCity) p.set('l', primaryCity);
  const subdomain = useIndia ? 'in' : ({ UAE: 'ae', 'Saudi Arabia': 'sa', Oman: 'om' }[TARGET_COUNTRY] || 'www');
  return `https://${subdomain}.indeed.com/jobs?${p.toString()}`;
}

const COMPANY_SUFFIX_RE = /\b(?:it\s+systems|systems|technologies|technology|tech|solutions|services|consulting|consultancy|software|infotech|private|pvt|limited|ltd|llp|inc|llc|corp|corporation|india|global|labs|digital|group|enterprises|studio|studios|network|networks)\b/g;

function normEntity(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function findAvoidedCompany(candidates, avoidCompanies = AVOID_COMPANIES, extraText = '') {
  const list = (Array.isArray(avoidCompanies) ? avoidCompanies : [])
    .map(entry => String(entry || '').trim())
    .filter(Boolean);
  if (!list.length) return '';
  const primary = (Array.isArray(candidates) ? candidates : [candidates])
    .map(v => String(v || '').trim())
    .filter(Boolean);
  const domains = [...new Set((String(extraText || '').match(/[a-zA-Z0-9._%+\-]+@([a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g) || [])
    .map(m => (m.split('@')[1] || '').toLowerCase())
    .filter(d => d && !/(?:gmail|yahoo|outlook|hotmail|naukri|indeed|shine|hirist|linkedin)\./i.test(d)))];
  const values = primary.length ? [...primary, ...domains] : [...domains, String(extraText || '').slice(0, 260)].filter(Boolean);
  for (const rawAvoid of list) {
    const base = normEntity(rawAvoid);
    const stripped = base.replace(COMPANY_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
    const variants = stripped && stripped !== base && stripped.replace(/\s+/g, '').length >= 4 ? [base, stripped] : [base];
    for (const avoid of variants) {
      const compactAvoid = avoid.replace(/\s+/g, '');
      if (compactAvoid.length < 2) continue;
      const escaped = avoid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundary = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
      for (const value of values) {
        const comp = normEntity(value);
        if (!comp) continue;
        if (boundary.test(comp)) return rawAvoid;
        if (compactAvoid.length >= 4 && comp.replace(/\s+/g, '').includes(compactAvoid)) return rawAvoid;
      }
    }
  }
  return '';
}

function jobFitsProfile({ title = '', company = '', location = '', text = '' }) {
  const avoided = findAvoidedCompany(company, AVOID_COMPANIES, text);
  if (avoided) {
    log(`Skipping avoided company "${avoided}"`);
    return false;
  }
  const titleLower = String(title || '').toLowerCase();
  if (SKILLS.length) {
    const titlePrimary = ['javascript', 'typescript', 'angular', 'react', 'vue', 'next.js', 'nextjs', 'python', 'django', 'flask', 'java', 'spring boot', 'php', 'laravel', 'ruby', 'c#', '.net', 'dotnet', 'golang', 'rust', 'kotlin', 'swift', 'flutter'];
    const missingFromTitle = titlePrimary.filter(term => {
      const re = new RegExp(`(?:^|[^a-z0-9+#])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9+#])`, 'i');
      if (!re.test(titleLower)) return false;
      const base = term.replace('.js', '').replace('nextjs', 'next').replace('dotnet', '.net').replace('golang', 'go');
      return !SKILLS.some(s => s === term || s.includes(base) || term.includes(s));
    });
    if (missingFromTitle.length) {
      log(`Skipping: title requires ${missingFromTitle.join(', ')} (not in profile skills)`);
      return false;
    }
  }
  const roleLower = String(ROLE || '').toLowerCase();
  if (/\b(test|testing|tester|qa|quality assurance|sdet)\b/i.test(titleLower) &&
      !/\b(test|testing|tester|qa|quality assurance|sdet)\b/i.test(roleLower)) {
    return false;
  }
  const nonTechTitle = /\b(graphic\s*design\w*|visual\s*design\w*|illustrator|video\s*editor|animator|content\s*writer|copywriter|hr\b|human\s*resource|recruiter|sales\s*executive|business\s*development|telecaller|accountant)\b/i;
  if (nonTechTitle.test(titleLower) && roleLower && !nonTechTitle.test(roleLower)) {
    return false;
  }
  if (MATCH_CITIES.length) {
    const place = String(location || '').toLowerCase();
    const cityHit = MATCH_CITIES.some(c => {
      const target = c.toLowerCase();
      return (CITY_ALIASES[target] || [target]).some(name => place.includes(name));
    });
    const remoteHit = /\b(remote|work from home|wfh|anywhere)\b/i.test(place);
    if (!cityHit && !remoteHit) return false;
  }
  if (TARGET_COUNTRY !== 'India') {
    const targetNames = CITY_ALIASES[TARGET_COUNTRY.toLowerCase()] || [TARGET_COUNTRY.toLowerCase()];
    if (!targetNames.some(name => String(location || '').toLowerCase().includes(name))) return false;
  }
  if (REQUIRE_VISA_SPONSORSHIP) {
    const indianLocation = /\b(india|chennai|bangalore|bengaluru|mumbai|hyderabad|pune|delhi|new delhi|kolkata|noida|gurgaon|gurugram|kochi|coimbatore|ahmedabad|jaipur|chandigarh|indore|bhopal|nagpur|mysore|mysuru|surat|goa|visakhapatnam|vizag|vijayawada|thiruvananthapuram|trivandrum|madurai|trichy|tiruchirappalli|salem|vadodara|lucknow|kanpur|patna|bhubaneswar|mangalore|mangaluru|nashik|aurangabad|rajkot|jodhpur|udaipur|guwahati)\b/i;
    const overseasCities = MATCH_CITIES.filter(city => !indianLocation.test(city) && !/\b(remote|work from home|wfh|anywhere)\b/i.test(city));
    const place = String(location || '').toLowerCase();
    const overseasMatch = overseasCities.some(city => (CITY_ALIASES[city.toLowerCase()] || [city.toLowerCase()]).some(name => place.includes(name)));
    if (overseasMatch && !indianLocation.test(place)) {
      const details = `${title} ${text}`;
      const denied = /\b(no visa sponsorship|visa sponsorship (?:is )?not available|cannot sponsor|unable to sponsor|do not sponsor|without sponsorship|must (?:already )?have (?:valid )?work authori[sz]ation)\b/i.test(details);
      const supported = /\b(visa sponsorship (?:available|provided|offered)|visa support (?:available|provided|offered)|(?:will|can) sponsor (?:a )?(?:work )?visa|(?:work|employment) visa (?:provided|sponsored)|work permit (?:sponsorship|provided)|visa and relocation support|sponsorship available)\b/i.test(details);
      if (denied || !supported) { log(`Skipping: ${denied ? 'visa sponsorship unavailable' : 'visa sponsorship not confirmed'}`); return false; }
    }
  }
  if (EXPERIENCE_YEARS > 0) {
    const expText = `${title} ${String(text || '').slice(0, 5000)}`;
    const m = expText.match(/\b(?:minimum(?:\s+of)?|at\s+least|requires?)\s*(\d{1,2})\+?\s*(?:years?|yrs?)\b/i)
      || expText.match(/\b(\d{1,2})\s*(?:to|-|–)\s*\d{1,2}\s*(?:years?|yrs?)\b/i);
    if (m && Number(m[1]) > EXPERIENCE_YEARS) return false;
  }
  if (SALARY_MIN_LPA || SALARY_MAX_LPA) {
    const vals = [...String(text || '').slice(0, 5000).matchAll(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?|lakh\/yr)\b/ig)]
      .map(m => Number(m[1])).filter(n => Number.isFinite(n) && n > 0 && n < 200);
    if (vals.length) {
      const minV = Math.min(...vals), maxV = Math.max(...vals);
      if (SALARY_MIN_LPA && maxV < SALARY_MIN_LPA) return false;
      if (SALARY_MAX_LPA && minV > SALARY_MAX_LPA) return false;
    }
  }
  return true;
}

async function recordApplicationStatus({ portal, title, company = '', location = '', url, externalApplyUrl = '', matchScore = 0, status = 'applied', route = 'portal' }) {
  if (!USER_ID || !url || !portal || !title) return false;
  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGO_URI || 'mongodb://admin:changeme@localhost:27017/jobagent?authSource=admin');
    }
    const Job = require('../models/Job');
    const Application = require('../models/Application');
    const job = await Job.findOneAndUpdate(
      { portal, url },
      { $set: { title, company, location, portal, url, matchScore, applicationRoute: route, externalApplyUrl } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const appUpdate = { status, portal, matchScore, applicationRoute: route, externalApplyUrl };
    if (status === 'applied') appUpdate.appliedAt = new Date();
    await Application.findOneAndUpdate(
      { user: USER_ID, job: job._id },
      { $set: appUpdate, $setOnInsert: { user: USER_ID, job: job._id } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return true;
  } catch (error) {
    log('Could not persist application status: ' + error.message);
    return false;
  }
}

async function attemptCompanyPortalApply(page, details) {
  const { portal, title, company = '', location = '', url, externalApplyUrl, matchScore: score = 0 } = details;
  let extPage = null;
  let ownsPage = false;

  if (findAvoidedCompany([company, externalApplyUrl])) {
    log(`Skipping company portal apply for avoided company: ${company || externalApplyUrl}`);
    return false;
  }

  try {
    const contextPages = page.context().pages();
    extPage = contextPages.slice().reverse().find(p => p.url() && !isPortalUrl(p.url(), portal));
    if (!extPage && externalApplyUrl && externalApplyUrl !== url) {
      extPage = await page.context().newPage();
      ownsPage = true;
      await extPage.goto(externalApplyUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(2000);
    }
    if (!extPage) {
      await recordExternalApplication(details);
      return false;
    }

    const finalExternalUrl = extPage.url() || externalApplyUrl || url;
    const bodyText = (await extPage.locator('body').innerText().catch(() => '')).toLowerCase();
    if (/verify you are human|captcha|checking your browser|otp|verification code/.test(bodyText)
        || await extPage.locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], input[type="password"]:visible').count().catch(() => 0)) {
      log('Company portal requires login/CAPTCHA/verification — leaving for manual apply: ' + finalExternalUrl);
      await recordExternalApplication({ ...details, externalApplyUrl: finalExternalUrl });
      return false;
    }

    // If on company job-description page first, try clicking its Apply CTA
    const visibleInputsCount = await extPage.locator('form input:visible, form textarea:visible, form select:visible').count().catch(() => 0);
    if (visibleInputsCount < 2) {
      const cta = extPage.locator('a:has-text("Apply"), button:has-text("Apply")').first();
      if (await cta.isVisible().catch(() => false)) {
        await cta.click().catch(() => {});
        await delay(2200);
      }
    }

    if (RESUME_PATH && fs.existsSync(RESUME_PATH)) {
      const fileInput = extPage.locator('input[type="file"]').first();
      if (await fileInput.count()) await fileInput.setInputFiles(RESUME_PATH).catch(() => {});
    }

    const parts = CANDIDATE_NAME.trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || '';
    const last = parts.length > 1 ? parts.slice(1).join(' ') : first;
    const inputs = extPage.locator('input:visible:not([type="hidden"]):not([type="file"]):not([type="submit"]), textarea:visible');
    for (let i = 0; i < await inputs.count(); i++) {
      const el = inputs.nth(i);
      const val = await el.inputValue().catch(() => '');
      if (val) continue;
      const meta = (await el.evaluate(node => (
        [node.labels?.[0]?.innerText, node.getAttribute('aria-label'), node.placeholder, node.name, node.id].filter(Boolean).join(' ')
      )).catch(() => '')).toLowerCase();
      let fill = '';
      if (/email/.test(meta)) fill = CANDIDATE_EMAIL;
      else if (/phone|mobile|tel/.test(meta)) fill = CANDIDATE_PHONE;
      else if (/first.*name|fname/.test(meta)) fill = first;
      else if (/last.*name|lname|surname/.test(meta)) fill = last;
      else if (/name/.test(meta) && !/company|school|college/.test(meta)) fill = CANDIDATE_NAME;
      else if (/city|location/.test(meta) && CITIES.length) fill = CITIES[0];
      else if (/experience|years/.test(meta) && EXPERIENCE_YEARS) fill = String(EXPERIENCE_YEARS);
      if (fill) await el.fill(fill).catch(() => {});
    }

    const missing = await resolveRequiredFields(extPage.locator('body'), { portal, jobTitle: title, jobUrl: finalExternalUrl });
    const invalid = await extPage.locator('form :invalid').evaluateAll(els => els.some(e => e.offsetParent !== null)).catch(() => true);
    if (missing || invalid) {
      await recordExternalApplication({ ...details, externalApplyUrl: finalExternalUrl });
      return false;
    }

    const submit = extPage.locator('button:has-text("Submit"), button:has-text("Apply"), input[type="submit"]').first();
    if (!await submit.isVisible().catch(() => false)) {
      await recordExternalApplication({ ...details, externalApplyUrl: finalExternalUrl });
      return false;
    }
    await submit.click();
    await delay(2500);
    if (await confirmApply(extPage)) {
      await recordApplicationStatus({ portal, title, company, location, url, externalApplyUrl: finalExternalUrl, matchScore: score, status: 'applied', route: 'external' });
      log('✓ Applied on company portal: ' + title);
      return true;
    }

    await recordExternalApplication({ ...details, externalApplyUrl: finalExternalUrl });
    return false;
  } catch (err) {
    log('Company portal apply fallback: ' + err.message);
    await recordExternalApplication(details);
    return false;
  } finally {
    if (ownsPage && extPage) await extPage.close().catch(() => {});
  }
}

// ═══════════════════════════════════════════════
//  SHINE
// ═══════════════════════════════════════════════
async function runShine(page) {
  let applied = 0;

  // ── 1. Navigate ──
  writeStatus('Opening Shine…');
  await page.goto('https://www.shine.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2000);
  await snap(page);

  // ── 2. Check login state ──
  const loggedIn = await isLoggedInShine(page);
  if (!loggedIn) {
    if (!EMAIL || !PASS) {
      writeStatus('Error: Shine credentials not configured — go to Profile → Portal Credentials');
      return;
    }
    writeStatus('Logging in to Shine…');
    const ok = await loginShine(page);
    if (!ok) { writeStatus('Error: Shine login failed — check credentials in Profile'); return; }
    writeStatus('Logged in to Shine ✓');
    await snap(page);
  } else {
    writeStatus('Already logged in to Shine ✓');
  }

  // ── 3. Search jobs ──
  writeStatus('Searching: ' + ROLE);
  await page.goto(buildSearchUrl('shine'), { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(3000);
  await snap(page);

  // ── 4. Collect job links ──
  const jobLinks = await collectShineJobs(page);
  log(`Found ${jobLinks.length} job links on Shine`);
  if (!jobLinks.length) { writeStatus('No jobs found on Shine'); return; }

  // ── 5. Apply loop ──
  for (const url of jobLinks) {
    if (applied >= DAILY_CAP) { writeStatus(`Daily cap (${DAILY_CAP}) reached`); break; }

    writeStatus(`Opening job ${applied + 1}/${jobLinks.length}…`);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(2500);
      await snap(page);

      const title = await getJobTitle(page, 'shine');
      const company = await page.locator('.jobDetail_company, .jd-company-name, [class*="companyName"], [class*="compName"]').first().innerText().catch(() => '');
      const location = await page.locator('.job-location, [class*="jobLocation"], [class*="location"]').first().innerText().catch(() => '');
      const desc = await page.locator('.jobDetail, [class*="jobDetail"], main').first().innerText().catch(() => '');
      const score = matchScore(desc, title);
      log(`Job: "${title}" — score ${score}% (min ${MIN_MATCH}%)`);

      if (!jobFitsProfile({ title, company, location, text: desc }) || score < MIN_MATCH) {
        log(`Skipping: profile/score mismatch`);
        writeStatus(`Skipped: "${title}" (${score}% < ${MIN_MATCH}%)`);
        continue;
      }
      // already applied?
      const alreadyApplied = await page.$('text=/already applied/i, .already-applied, [class*="alreadyApplied"]');
      if (alreadyApplied) { log('Already applied to this job'); continue; }
      const externalApplyUrl = await findExternalApplyUrl(page, 'shine');
      if (externalApplyUrl) {
        if (await attemptCompanyPortalApply(page, { portal: 'shine', title, company, location, url, externalApplyUrl, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      // find apply button
      const applyBtn = await findApplyButton(page);
      if (!applyBtn) { log('No apply button — skipping'); continue; }

      writeStatus(`Applying: "${title}"…`);
      const previousUrls = new Set(page.context().pages().map(candidate => candidate.url()));
      await applyBtn.click();
      await delay(3000);
      await snap(page);
      const externalDestination = await detectExternalRedirect(page, 'shine', previousUrls);
      if (externalDestination) {
        if (await attemptCompanyPortalApply(page, { portal: 'shine', title, company, location, url, externalApplyUrl: externalDestination, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      // handle login wall that may pop up after clicking apply
      const loginWall = await page.$('[class*="login"], [class*="signIn"], [id*="login"], [id*="signin"]');
      if (loginWall) {
        log('Login wall appeared — re-logging in');
        const ok = await loginShine(page);
        if (!ok) { writeStatus('Error: re-login failed'); return; }
        // retry apply
        const retryBtn = await findApplyButton(page);
        if (retryBtn) { await retryBtn.click(); await delay(3000); await snap(page); }
      }

      // confirm success
      const success = await confirmApply(page);
      if (success) {
        applied++;
        log(`✓ Applied (${applied}): "${title}"`);
        writeStatus(`Applied (${applied}): "${title}"`);
      } else {
        log(`⚠ Could not confirm application for "${title}" — may need manual steps`);
        writeStatus(`Uncertain: "${title}" — screenshot saved`);
      }

      await delay(2000);
    } catch(e) {
      log('Error on job: ' + e.message);
      await snap(page);
    }
  }

  writeStatus(`Done — ${applied} applied on Shine`);
  log(`Shine complete. Applied: ${applied}`);
}

async function isLoggedInShine(page) {
  try {
    // logged-in indicator: profile menu, user name, or avatar
    const indicator = await page.$('[class*="userProfile"], [class*="userName"], [class*="loggedIn"], .user-name, [data-test="user-name"]');
    if (indicator) return true;
    // check page text
    const content = await page.textContent('body').catch(() => '');
    return /sign out|logout|my profile/i.test(content);
  } catch(e) { return false; }
}

async function loginShine(page) {
  try {
    if (!EMAIL || !PASS) {
      log('Shine login skipped: saved email or password is missing');
      return false;
    }
    // go to login page
    await page.goto('https://www.shine.com/login/', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('input[type="email"]:visible, input[name="email"]:visible, input[autocomplete="username"]:visible', { timeout: 15000 });
    await snap(page);

    // Shine can keep hidden login controls in the page. Only fill visible fields.
    const emailField = page.locator('input[type="email"]:visible, input[name="email"]:visible, input[autocomplete="username"]:visible, input[placeholder*="email" i]:visible').first();
    const passField = page.locator('input[type="password"]:visible').first();
    if (!await emailField.count() || !await passField.count()) {
      log('Shine: visible login fields not found');
      return false;
    }
    await emailField.fill(EMAIL);
    await passField.fill(PASS);
    log('Shine: filled saved credentials; submitting login');

    const submitBtn = page.locator('button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Login"):visible, button:has-text("Sign in"):visible').first();
    if (await submitBtn.count()) await submitBtn.click();
    else await passField.press('Enter');

    await delay(4000);
    await snap(page);

    const loggedIn = await isLoggedInShine(page);
    if (!loggedIn) {
      const errMsg = await page.locator('[class*="error"], [class*="alert"]').first().textContent().catch(() => '');
      log('Shine login check failed. Error on page: ' + (errMsg || 'none'));
    }
    return loggedIn;
  } catch(e) {
    log('loginShine error: ' + e.message);
    return false;
  }
}

async function collectShineJobs(page) {
  // scroll a bit to load more
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 800);
    await delay(600);
  }
  await snap(page);

  const links = await page.$$eval(
    'a[href*="/jobs/"], a.position-title, .job-heading a, [class*="jobTitle"] a, h3 a',
    els => [...new Set(els.map(a => a.href).filter(h => h.includes('shine.com/jobs/')))]
  ).catch(() => []);
  return links.slice(0, DAILY_CAP);
}

async function getJobTitle(page, portal) {
  const selectors = {
    shine:    'h1.job-title, [class*="jobTitle"] h1, .jd-header h1, h1',
    naukri:   'h1.jd-header-title, [class*="jobTitle"] h1, h1',
    linkedin: '.job-details-jobs-unified-top-card__job-title h1, h1',
  };
  const sel = selectors[portal] || 'h1';
  try {
    return (await page.textContent(sel, { timeout: 3000 })).trim();
  } catch(e) {
    return (await page.title()).split('|')[0].trim();
  }
}

async function findApplyButton(page) {
  const selectors = [
    'button:has-text("Apply Now")',
    'button:has-text("Apply")',
    'a:has-text("Apply Now")',
    'a:has-text("Apply")',
    'button:has-text("Easy Apply")',
    '[class*="applyBtn"]',
    '[class*="apply-btn"]',
    '[data-test*="apply"]',
  ];
  for (const sel of selectors) {
    try {
      const el = await page.$(sel);
      if (el && await el.isVisible()) return el;
    } catch(e) {}
  }
  return null;
}

async function confirmApply(page) {
  // positive signals
  const successSelectors = [
    'text=/successfully applied/i',
    'text=/application submitted/i',
    'text=/applied successfully/i',
    'text=/thank you for applying/i',
    'text=/your application has been/i',
    '[class*="success"]',
    '[class*="thankYou"]',
    '[class*="applicationSuccess"]',
    '.application-success',
    '.success-message',
  ];
  for (const sel of successSelectors) {
    try {
      const el = await page.$(sel);
      if (el && await el.isVisible()) return true;
    } catch(e) {}
  }

  // negative signals — login wall or error means NOT applied
  const failSelectors = [
    'text=/login to apply/i',
    'text=/sign in to apply/i',
    'text=/please login/i',
    '[class*="loginModal"]',
    '[id*="loginModal"]',
  ];
  for (const sel of failSelectors) {
    try {
      const el = await page.$(sel);
      if (el && await el.isVisible()) return false;
    } catch(e) {}
  }

  // ambiguous — take screenshot and assume success (user can verify via log)
  return false;
}

// ═══════════════════════════════════════════════
//  NAUKRI
// ═══════════════════════════════════════════════
async function runNaukri(page) {
  let applied = 0;

  writeStatus('Opening Naukri…');
  await page.goto('https://www.naukri.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2000);
  await snap(page);

  const loggedIn = await isLoggedInNaukri(page);
  if (!loggedIn) {
    if (!EMAIL || !PASS) { writeStatus('Error: Naukri credentials not configured'); return; }
    writeStatus('Logging in to Naukri…');
    const ok = await loginNaukri(page);
    if (!ok) { writeStatus('Error: Naukri login failed — check credentials in Profile'); return; }
    writeStatus('Logged in to Naukri ✓');
  } else {
    writeStatus('Already logged in to Naukri ✓');
  }

  writeStatus('Searching: ' + ROLE);
  await page.goto(buildSearchUrl('naukri'), { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(3000);
  await snap(page);

  const jobLinks = await collectNaukriJobs(page);
  log(`Found ${jobLinks.length} job links on Naukri`);
  if (!jobLinks.length) { writeStatus('No jobs found on Naukri'); return; }

  for (const url of jobLinks) {
    if (applied >= DAILY_CAP) { writeStatus(`Daily cap (${DAILY_CAP}) reached`); break; }
    writeStatus(`Opening job ${applied + 1}/${jobLinks.length}…`);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(2500);
      await snap(page);

      const title = await getJobTitle(page, 'naukri');
      const company = await page.locator('.jd-header-comp-name a, [class*="comp-name"] a').first().innerText().catch(() => '');
      const location = await page.locator('[class*="jhc__loc"], [class*="location"] span, .jd-header-location span').first().innerText().catch(() => '');
      const desc = await page.locator('.job-desc, [class*="job-desc"], [class*="jobDescription"], main').first().innerText().catch(() => '');
      const score = matchScore(desc, title);
      log(`Job: "${title}" — score ${score}%`);
      if (!jobFitsProfile({ title, company, location, text: desc }) || score < MIN_MATCH) { log('Skipping: profile/score mismatch'); continue; }
      const externalApplyUrl = await findExternalApplyUrl(page, 'naukri');
      if (externalApplyUrl) {
        if (await attemptCompanyPortalApply(page, { portal: 'naukri', title, company, location, url, externalApplyUrl, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      const applyBtn = await findApplyButton(page);
      if (!applyBtn) { log('No apply button'); continue; }

      writeStatus(`Applying: "${title}"…`);
      const previousUrls = new Set(page.context().pages().map(candidate => candidate.url()));
      await applyBtn.click();
      await delay(3000);
      await snap(page);
      const externalDestination = await detectExternalRedirect(page, 'naukri', previousUrls);
      if (externalDestination) {
        if (await attemptCompanyPortalApply(page, { portal: 'naukri', title, company, location, url, externalApplyUrl: externalDestination, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      const success = await confirmApply(page);
      if (success) { applied++; log(`✓ Applied (${applied}): "${title}"`); writeStatus(`Applied (${applied}): "${title}"`); }
      else { log(`⚠ Uncertain result for "${title}"`); writeStatus(`Uncertain: "${title}" — screenshot saved`); }
      await delay(2000);
    } catch(e) { log('Error on job: ' + e.message); await snap(page); }
  }

  writeStatus(`Done — ${applied} applied on Naukri`);
}

async function isLoggedInNaukri(page) {
  try {
    const el = await page.$('.nI-gNb-drawer__icon, [class*="userInitial"], [class*="avatar"], .user-name');
    if (el) return true;
    const content = await page.textContent('body').catch(() => '');
    return /logout|my profile|my naukri/i.test(content);
  } catch(e) { return false; }
}

async function loginNaukri(page) {
  try {
    await page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await delay(2000);

    const emailField = await page.$('#usernameField, input[placeholder*="Enter Email" i], input[type="email"]');
    if (!emailField) { log('Naukri: email field not found'); return false; }
    await emailField.fill(EMAIL);
    await delay(400);

    const passField = await page.$('#passwordField, input[type="password"]');
    if (!passField) { log('Naukri: password field not found'); return false; }
    await passField.fill(PASS);
    await delay(400);

    const btn = await page.$('button[type="submit"], .loginButton, button:has-text("Login")');
    if (btn) await btn.click(); else await passField.press('Enter');

    await delay(4000);
    await snap(page);
    return await isLoggedInNaukri(page);
  } catch(e) { log('loginNaukri error: ' + e.message); return false; }
}

async function collectNaukriJobs(page) {
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 800); await delay(500); }
  await snap(page);
  const links = await page.$$eval(
    'a.title, .jobtuple a.title, article.jobTuple a, [class*="jobTitle"] a',
    els => [...new Set(els.map(a => a.href).filter(h => h.includes('naukri.com')))]
  ).catch(() => []);
  return links.slice(0, DAILY_CAP);
}

// ═══════════════════════════════════════════════
//  ROUTER — pick portal function
// ═══════════════════════════════════════════════
// Indeed worker implementation is intentionally conservative about unanswered forms.
async function runIndeed(page) {
  let applied = 0;
  writeStatus('Searching Indeed: ' + ROLE);
  const searchUrl = buildSearchUrl('indeed');
  const indeedOrigin = new URL(searchUrl).origin;
  await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2500);
  const links = await page.$$eval('a[href*="/viewjob"], a[href*="jk="]', (anchors, origin) => {
    const found = new Set();
    anchors.forEach((a) => {
      try {
        const u = new URL(a.href);
        const jk = u.searchParams.get('jk');
        if (jk && /indeed\.com$/.test(u.hostname)) found.add(origin + '/viewjob?jk=' + encodeURIComponent(jk));
      } catch (_) {}
    });
    return [...found].slice(0, 25);
  }, indeedOrigin).catch(() => []);
  if (!links.length) return writeStatus('No Indeed jobs found');

  for (const url of links) {
    if (applied >= DAILY_CAP) break;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(1600);
      const title = await page.$eval('[data-testid="jobsearch-JobInfoHeader-title"], h1#jobTitle, h1', (el) => el.innerText.trim()).catch(() => '');
      const company = await page.locator('[data-testid="inlineHeader-companyName"], [data-testid="jobsearch-JobInfoHeader-companyName"]').first().innerText().catch(() => '');
      const location = await page.locator('[data-testid="job-location"], #jobLocationText, [data-testid="jobsearch-JobInfoHeader-companyLocation"]').first().innerText().catch(() => '');
      const desc = await page.locator('#jobDescriptionText, [data-testid="jobDescriptionText"]').first().innerText().catch(() => '');
      const score = matchScore(desc, title);
      if (!title || !jobFitsProfile({ title, company, location, text: desc }) || score < MIN_MATCH) continue;
      const text = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      if (/you have already applied|you applied to this job/.test(text)) continue;
      const externalApplyUrl = await findExternalApplyUrl(page, 'indeed');
      if (externalApplyUrl) {
        if (await attemptCompanyPortalApply(page, { portal: 'indeed', title, company, location, url, externalApplyUrl, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      const controls = await page.$$('button, a');
      let apply = null;
      for (const control of controls) {
        const label = (await control.innerText().catch(() => '')).trim().toLowerCase();
        if (/^(easily apply|apply now)$/.test(label) && await control.isVisible().catch(() => false)) { apply = control; break; }
      }
      if (!apply) continue;
      const previousUrls = new Set(page.context().pages().map(candidate => candidate.url()));
      await apply.click();
      await delay(1800);
      const externalDestination = await detectExternalRedirect(page, 'indeed', previousUrls);
      if (externalDestination) {
        if (await attemptCompanyPortalApply(page, { portal: 'indeed', title, company, location, url, externalApplyUrl: externalDestination, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }
      if (!/indeed\.com$/i.test(new URL(page.url()).hostname)) continue;

      const submit = await page.$('button:has-text("Submit application"), button:has-text("Submit your application"), input[type="submit"]');
      if (!submit || !(await submit.isVisible().catch(() => false))) continue;
      const valid = await page.locator('form').evaluateAll((forms) => forms.every((form) => form.checkValidity())).catch(() => false);
      if (!valid) continue;
      await submit.click();
      await delay(2200);
      if (await confirmApply(page)) {
        applied++;
        writeStatus('Indeed: applied ' + applied + '/' + DAILY_CAP + ' — ' + title);
      } else log('Indeed submission not confirmed: ' + title);
    } catch (error) {
      log('Indeed job error: ' + error.message);
    }
  }
  writeStatus('Indeed complete — applied ' + applied);
}
// ═══════════════════════════════════════════════
//  LINKEDIN — Easy Apply only; external apply routes are skipped
// ═══════════════════════════════════════════════
function portalRoleScore(title, text = '') {
  const titleText = (title || '').toLowerCase();
  const words = ROLE.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const roleScore = words.length ? Math.round(words.filter(word => titleText.includes(word)).length / words.length * 100) : 0;
  return Math.max(matchScore(text, title), roleScore);
}
async function runLinkedIn(page) {
  let applied = 0;
  writeStatus('Searching LinkedIn: ' + ROLE);
  const liSearchUrl = buildSearchUrl('linkedin');
  await page.goto(liSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2500);
  if (await needsLinkedInSignIn(page)) {
    if (!EMAIL || !PASS || !await loginLinkedIn(page)) {
      writeStatus('LinkedIn sign-in or verification required — sign in manually; no challenge is bypassed');
      return;
    }
    await page.goto(liSearchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await delay(2000);
  }

  const links = await page.$$eval('a[href*="/jobs/view/"]', (anchors) => {
    const found = new Set();
    anchors.forEach((a) => {
      try {
        const u = new URL(a.href);
        if (/linkedin\.com$/.test(u.hostname)) found.add(u.origin + u.pathname.split('?')[0]);
      } catch (_) {}
    });
    return [...found].slice(0, 25);
  }).catch(() => []);
  if (!links.length) return writeStatus('No LinkedIn job links found');

  for (const url of links) {
    if (applied >= DAILY_CAP) break;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(1800);
      if (await needsLinkedInSignIn(page)) {
        writeStatus('LinkedIn sign-in or verification required — stopping');
        break;
      }
      const title = await page.locator('.job-details-jobs-unified-top-card__job-title h1, .jobs-unified-top-card__job-title h1, h1').first().innerText().catch(() => '');
      const company = await page.locator('.job-details-jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name a').first().innerText().catch(() => '');
      const location = await page.locator('.job-details-jobs-unified-top-card__tertiary-description-container .tvm__text, .jobs-unified-top-card__bullet').first().innerText().catch(() => '');
      const desc = await page.locator('.jobs-description-content__text, [class*="jobs-description"]').first().innerText().catch(() => '');
      const score = portalRoleScore(title, desc);
      if (!title || !jobFitsProfile({ title, company, location, text: desc }) || score < MIN_MATCH) continue;
      const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      if (/you applied|application submitted|application sent/.test(body)) continue;
      const externalApplyUrl = await findExternalApplyUrl(page, 'linkedin');
      if (externalApplyUrl) {
        if (await attemptCompanyPortalApply(page, { portal: 'linkedin', title, company, location, url, externalApplyUrl, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }

      const buttons = page.locator('button');
      let easyApply = null;
      for (let i = 0; i < await buttons.count(); i++) {
        const button = buttons.nth(i);
        const label = (await button.innerText().catch(() => '')).trim().toLowerCase();
        if (await button.isVisible().catch(() => false) && /easy apply/.test(label)) { easyApply = button; break; }
      }
      if (!easyApply) { log('LinkedIn: external Apply or no Easy Apply; skipped: ' + title); continue; }
      await easyApply.click();
      await delay(1200);

      let finished = false;
      for (let step = 0; step < 8; step++) {
        const currentBody = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
        if (/application submitted|application was sent|your application has been sent|you applied/.test(currentBody)) {
          applied++; writeStatus('LinkedIn: applied ' + applied + ' — ' + title); finished = true; break;
        }
        const dialog = page.locator('[role="dialog"]').last();
        if (!await dialog.count()) break;
        const hasUnansweredFields = await resolveRequiredFields(dialog, { portal: 'linkedin', jobTitle: title, jobUrl: url });
        const invalidRequired = await dialog.locator(':invalid').evaluateAll((els) => els.some((el) => el.offsetParent !== null)).catch(() => true);
        if (hasUnansweredFields || invalidRequired) {
          log('LinkedIn: saved required question(s) for user review; skipped: ' + title);
          writeStatus('Needs answers: ' + title);
          break;
        }

        const dialogButtons = dialog.locator('button');
        let action = null;
        let isSubmit = false;
        for (let i = 0; i < await dialogButtons.count(); i++) {
          const button = dialogButtons.nth(i);
          if (!await button.isVisible().catch(() => false) || await button.isDisabled().catch(() => true)) continue;
          const label = ((await button.getAttribute('aria-label').catch(() => '')) + ' ' + (await button.innerText().catch(() => ''))).trim().toLowerCase();
          if (/submit application|^submit$/.test(label)) { action = button; isSubmit = true; break; }
          if (/continue to next step|review your application|^next$|^review$/.test(label)) action = button;
        }
        if (!action) break;
        await action.click();
        await delay(1300);
        if (isSubmit) {
          const result = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
          if (/application submitted|application was sent|your application has been sent|you applied/.test(result)) {
            applied++; writeStatus('LinkedIn: applied ' + applied + ' — ' + title); finished = true;
          } else log('LinkedIn: submission was not confirmed: ' + title);
          break;
        }
      }
      if (!finished) log('LinkedIn: left for manual review: ' + title);
      await snap(page);
      await delay(1200);
    } catch (error) {
      log('LinkedIn job error: ' + error.message);
      await snap(page);
    }
  }
  writeStatus('LinkedIn complete — ' + applied + ' confirmed applications');
}

async function loginLinkedIn(page) {
  try {
    await page.goto('https://www.linkedin.com/login', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await delay(1000);
    const email = page.locator('#username, input[name="session_key"]').first();
    const password = page.locator('#password, input[name="session_password"]').first();
    if (!await email.isVisible().catch(() => false) || !await password.isVisible().catch(() => false)) return false;
    await email.fill(EMAIL);
    await password.fill(PASS);
    await page.locator('button[type="submit"], .login__form_action_container button').first().click();
    await delay(5000);
    const url = page.url().toLowerCase();
    const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
    if (/checkpoint|challenge|captcha/.test(url) || /verify your identity|security verification|captcha|two-step verification/.test(body)) return false;
    return !await needsLinkedInSignIn(page);
  } catch (error) { log('LinkedIn login failed: ' + error.message); return false; }
}
async function needsLinkedInSignIn(page) {
  const url = page.url().toLowerCase();
  if (/linkedin\.com\/(login|checkpoint|authwall)/.test(url)) return true;
  const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
  return /sign in to view|join linkedin|verify your identity|security verification|captcha/.test(body)
    || await page.locator('input[type="password"]').isVisible().catch(() => false);
}

// ═══════════════════════════════════════════════
//  HIRIST — only confirmed, Hirist-hosted submissions
// ═══════════════════════════════════════════════
async function runHirist(page) {
  let applied = 0;
  writeStatus('Searching Hirist: ' + ROLE);
  await page.goto(buildSearchUrl('hirist'), { waitUntil: 'domcontentloaded', timeout: 30000 });
  await delay(2500);
  const links = await page.$$eval('a[href*="/c/"]', (anchors) => {
    const found = new Set();
    anchors.forEach((a) => {
      try {
        const u = new URL(a.href);
        if (/hirist\.com$/.test(u.hostname) && /\/c\//.test(u.pathname)) found.add(u.origin + u.pathname);
      } catch (_) {}
    });
    return [...found].slice(0, 30);
  }).catch(() => []);
  if (!links.length) return writeStatus('No Hirist job links found');

  for (const url of links) {
    if (applied >= DAILY_CAP) break;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(1700);
      const title = await page.locator('h1.job-title, .jd-title h1, [itemprop="title"], h1').first().innerText().catch(() => '');
      const company = await page.locator('.company-name, [itemprop="hiringOrganization"] [itemprop="name"]').first().innerText().catch(() => '');
      const location = await page.locator('[itemprop="jobLocation"], [class*="location"], .jd-location').first().innerText().catch(() => '');
      const desc = await page.locator('.job-description, [class*="jobDescription"], [itemprop="description"]').first().innerText().catch(() => '');
      const score = portalRoleScore(title, desc);
      if (!title || !jobFitsProfile({ title, company, location, text: desc }) || score < MIN_MATCH) continue;
      const body = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      if (/already applied|you have applied|application submitted|applied successfully/.test(body)) continue;
      const externalApplyUrl = await findExternalApplyUrl(page, 'hirist');
      if (externalApplyUrl) {
        if (await attemptCompanyPortalApply(page, { portal: 'hirist', title, company, location, url, externalApplyUrl, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }
      if (/captcha|verify your identity|security check/.test(body)) {
        log('Hirist verification required; stopping this job: ' + title);
        continue;
      }

      const controls = page.locator('button, a');
      let apply = null;
      for (let i = 0; i < await controls.count(); i++) {
        const control = controls.nth(i);
        const label = (await control.innerText().catch(() => '')).trim().toLowerCase();
        if (await control.isVisible().catch(() => false) && /^(apply|apply now|quick apply)$/.test(label)) { apply = control; break; }
      }
      if (!apply) { log('Hirist: no supported Apply control: ' + title); continue; }
      const previousUrls = new Set(page.context().pages().map(candidate => candidate.url()));
      await apply.click();
      await delay(1600);
      const externalDestination = await detectExternalRedirect(page, 'hirist', previousUrls);
      if (externalDestination) {
        if (await attemptCompanyPortalApply(page, { portal: 'hirist', title, company, location, url, externalApplyUrl: externalDestination, matchScore: score })) applied++;
        else writeStatus('Needs external application: ' + title);
        continue;
      }
      let bodyAfter = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      if (/application submitted|application sent|applied successfully|you have applied/.test(bodyAfter)) {
        applied++; writeStatus('Hirist: applied ' + applied + ' — ' + title); continue;
      }

      const form = page.locator('form').last();
      if (!await form.count()) { log('Hirist application needs manual review: ' + title); continue; }
      const invalidRequired = await form.locator(':invalid').evaluateAll((els) => els.some((el) => el.offsetParent !== null)).catch(() => true);
      if (invalidRequired) { log('Hirist required fields are incomplete; skipped: ' + title); continue; }
      const submitButtons = form.locator('button[type="submit"], input[type="submit"], button');
      let submit = null;
      for (let i = 0; i < await submitButtons.count(); i++) {
        const button = submitButtons.nth(i);
        const label = ((await button.getAttribute('value').catch(() => '')) + ' ' + (await button.innerText().catch(() => ''))).trim().toLowerCase();
        if (await button.isVisible().catch(() => false) && /submit application|^submit$|^apply$/.test(label)) { submit = button; break; }
      }
      if (!submit) { log('Hirist has no explicit final submit; left for manual review: ' + title); continue; }
      await submit.click();
      await delay(2000);
      bodyAfter = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
      if (/application submitted|application sent|applied successfully|you have applied/.test(bodyAfter)) {
        applied++; writeStatus('Hirist: applied ' + applied + ' — ' + title);
      } else log('Hirist submission was not confirmed: ' + title);
      await snap(page);
      await delay(1200);
    } catch (error) {
      log('Hirist job error: ' + error.message);
      await snap(page);
    }
  }
  writeStatus('Hirist complete — ' + applied + ' confirmed applications');
}
async function runPortal(portal) {
  log('Launching browser for ' + portal);
  const HAS_DISPLAY = !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

  const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: !HAS_DISPLAY,
    viewport: { width: 1366, height: 768 },
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox', '--disable-setuid-sandbox',
      ...(!HAS_DISPLAY ? ['--disable-gpu', '--disable-dev-shm-usage'] : [])
    ]
  });

  const page = await ctx.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  // continuous screenshot every second
  const iv = setInterval(() => snap(page), 1000);

  try {
    if (portal === 'naukri')        await runNaukri(page);
    else if (portal === 'shine')    await runShine(page);
    else if (portal === 'indeed')   await runIndeed(page);
    else if (portal === 'linkedin') await runLinkedIn(page);
    else if (portal === 'hirist')   await runHirist(page);
    else { writeStatus(`Portal "${portal}" not yet implemented`); }
  } catch(e) {
    log('Fatal error: ' + e.message);
    writeStatus('Error: ' + e.message, e.message);
  } finally {
    clearInterval(iv);
    await snap(page);
    await delay(1000);
    try { await ctx.close(); } catch(e) {}
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect().catch(() => {});
  }
}

// ── Pass user profile data from automation route via env ──
// ROLE, SKILLS, MIN_MATCH, DAILY_CAP are read at the top from process.env

(async () => {
  log('Worker started. Portals: ' + PORTALS.join(', '));
  log(`Role: ${ROLE} | Skills: ${SKILLS.join(', ')} | MinMatch: ${MIN_MATCH}% | Cap: ${DAILY_CAP}`);
  log(`Email configured: ${EMAIL ? 'YES (' + EMAIL + ')' : 'NO — will fail if not logged in'}`);
  for (const p of PORTALS) {
    await runPortal(p);
  }
  log('All portals done.');
})().catch(e => {
  log('Fatal: ' + e.message);
  writeStatus('Error: ' + e.message, e.message);
  process.exit(1);
});
