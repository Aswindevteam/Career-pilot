// CareerPilot Extension — Popup Script
// Full dashboard with working left-panel nav, auto-apply, matches, applications, résumé, profile, admin

const API = 'http://localhost:4001/api';

// ── Toast ──
const toastEl = document.getElementById('toast');
function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 3000);
}

// ── Auth ──
function getToken() { return localStorage.getItem('cp_token'); }
function setToken(t) { localStorage.setItem('cp_token', t); }
function clearToken() { localStorage.removeItem('cp_token'); }

async function apiFetch(path, opts = {}) {
  const t = getToken();
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (t) headers.Authorization = 'Bearer ' + t;
  const r = await fetch(API + path, { ...opts, headers });
  if (r.status === 401) { clearToken(); showLoginPage(); throw new Error('unauth'); }
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

// ── Page routing ──
let _currentPage = 'dashboard';
function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const target = document.getElementById('page-' + name);
  if (target) target.classList.add('active');

  document.querySelectorAll('.side-nav a').forEach(a => {
    a.classList.toggle('active', a.dataset.page === name);
  });
  _currentPage = name;

  // lazy-load page content
  if (name === 'dashboard') loadDashboard();
  if (name === 'applications') loadApplications();
  if (name === 'resume') loadResume();
  if (name === 'profile') loadProfile();
  if (name === 'admin') loadAdmin();
}

// wire nav
document.querySelectorAll('.side-nav a[data-page]').forEach(a => {
  a.addEventListener('click', e => {
    e.preventDefault();
    showPage(a.dataset.page);
  });
});

// ── Chip helpers ──
const SKILLS = ['JavaScript','TypeScript','React','Angular','Vue.js','Node.js','Express','Python','Django','Flask','Java','Spring Boot','C#','.NET','Go','Rust','PHP','SQL','PostgreSQL','MySQL','MongoDB','Redis','Docker','Kubernetes','AWS','GCP','Azure','Git','HTML','CSS','Tailwind','Redux','GraphQL','REST API','Microservices','Machine Learning','TensorFlow','Data Science'];
const CITIES = ['Bangalore','Chennai','Mumbai','Delhi','Hyderabad','Pune','Kolkata','Ahmedabad','Jaipur','Noida','Gurgaon','Kochi','Chandigarh','Indore','Bhopal','Nagpur','Coimbatore','Mysore','Surat','Vadodara','Rajkot','Nashik','Dehradun','Ranchi','Patna','Guwahati','Bhubaneswar','Raipur','Agra','Kanpur','Meerut','Goa','Dubai','Abu Dhabi','Sharjah','Ajman','Ras Al Khaimah','Fujairah','Riyadh','Jeddah','Dammam','Doha','Kuwait City','Muscat','Salalah','Manama','Remote'];

function renderChips(containerId, items) {
  const c = document.getElementById(containerId); if (!c) return;
  c.innerHTML = items.map(v =>
    `<span class="chip">${v}<button data-v="${v}">×</button></span>`
  ).join('');
  c.querySelectorAll('button').forEach(b =>
    b.addEventListener('click', () => b.parentElement.remove())
  );
}
function chipValues(containerId) {
  const c = document.getElementById(containerId); if (!c) return [];
  return [...c.querySelectorAll('.chip')].map(ch => ch.textContent.replace('×','').trim());
}
function bindChipInput(inputId, containerId, suggestions) {
  const input = document.getElementById(inputId); if (!input) return;
  const dl = document.getElementById(inputId.replace('-input','-dl') + '') || document.getElementById(inputId + '-list');
  if (dl) suggestions.forEach(s => { const o = document.createElement('option'); o.value = s; dl.appendChild(o); });

  const addChip = v => {
    const entries = String(v || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!entries.length) { input.value = ''; return; }
    const cur = chipValues(containerId);
    const seen = new Set(cur.map(x => x.toLowerCase()));
    const next = [...cur];
    for (const entry of entries) {
      if (seen.has(entry.toLowerCase())) continue;
      seen.add(entry.toLowerCase());
      next.push(entry);
    }
    renderChips(containerId, next);
    input.value = '';
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addChip(input.value); }
  });
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if (v && (!suggestions.length || suggestions.some(s => s.toLowerCase() === v.toLowerCase()))) addChip(v);
  });
  if (!suggestions.length) {
    input.addEventListener('blur', () => {
      if (input.value.trim()) addChip(input.value);
    });
  }
}

// populate datalists once
(function() {
  const sdl = document.getElementById('skills-dl');
  SKILLS.forEach(s => { const o = document.createElement('option'); o.value = s; sdl?.appendChild(o); });
  const cdl = document.getElementById('cities-dl');
  CITIES.forEach(s => { const o = document.createElement('option'); o.value = s; cdl?.appendChild(o); });
})();
bindChipInput('skills-input', 'skills-chips', SKILLS);
bindChipInput('cities-input', 'cities-chips', CITIES);
document.getElementById('prof-country')?.addEventListener('change', () => {
  renderChips('cities-chips', []);
  showToast('Add preferred cities for the new country before saving');
});
bindChipInput('avoid-companies-input', 'avoid-companies-chips', []);

// ── Auto-apply state ──
// Tracks running portals locally { portal: { tabId, applied, skipped } }
const _aaSessions = {};
let _aaEnabledPortals = [];
let _selectedProfileId = localStorage.getItem('cp_selectedProfileId') || '';
document.getElementById('aa-profile')?.addEventListener('change', event => {
  _selectedProfileId = event.target.value;
  localStorage.setItem('cp_selectedProfileId', _selectedProfileId);
  renderProfileSummary();
  if (_dashboardUser) renderAutoApplyPortals(_dashboardUser, _todayAppliedByPortal);
});
document.getElementById('aa-select-all')?.addEventListener('change', event => {
  document.querySelectorAll('.aa-portal-select').forEach(input => { input.checked = event.target.checked; });
  localStorage.setItem('cp_selectedPortals', [...document.querySelectorAll('.aa-portal-select:checked')].map(input => input.value).join(','));
  updateRunControls();
});
const SUPPORTED_PORTALS = ['naukri', 'shine', 'linkedin', 'indeed', 'hirist', 'foundit', 'workable'];
const GULF_COUNTRIES = ['UAE', 'Saudi Arabia', 'Qatar', 'Kuwait', 'Oman', 'Bahrain'];
function portalAllowedForCountry(portal, country) {
  return !GULF_COUNTRIES.includes(country) || ['linkedin', 'indeed', 'foundit', 'workable'].includes(portal);
}
function cityCountry(city) {
  const value = String(city || '').trim().toLowerCase();
  const groups = {
    India: /\b(bangalore|bengaluru|chennai|mumbai|delhi|hyderabad|pune|kolkata|ahmedabad|jaipur|noida|gurgaon|gurugram|kochi|chandigarh|indore|bhopal|nagpur|coimbatore|mysore|surat|vadodara|rajkot|nashik|dehradun|ranchi|patna|guwahati|bhubaneswar|raipur|agra|kanpur|meerut|goa|india)\b/,
    UAE: /\b(dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|uae|united arab emirates)\b/,
    'Saudi Arabia': /\b(riyadh|jeddah|dammam|saudi arabia)\b/,
    Qatar: /\b(doha|qatar)\b/, Kuwait: /\b(kuwait)\b/,
    Oman: /\b(muscat|salalah|oman)\b/, Bahrain: /\b(manama|bahrain)\b/
  };
  return Object.entries(groups).find(([, pattern]) => pattern.test(value))?.[0] || '';
}
function mismatchedCity(cities, country) {
  return (cities || []).find(city => cityCountry(city) && cityCountry(city) !== country);
}
let _todayAppliedByPortal = {};
let _todayAppliedTotal = 0;
let _dailyCap = 50;
let _dashboardUser = null;

function updateRunControls() {
  const checked = [...document.querySelectorAll('.aa-portal-select:checked')].map(input => input.value);
  const waiting = checked.filter(portal => !_aaSessions[portal]);
  const running = Object.keys(_aaSessions).length;
  const startAll = document.getElementById('aa-start-all');
  const stopAll = document.getElementById('aa-stop-all');
  if (startAll) {
    startAll.style.display = waiting.length ? 'inline-flex' : 'none';
    if (!startAll.disabled) startAll.textContent = waiting.length ? `▶ Start selected (${waiting.length})` : '▶ Start selected';
  }
  if (stopAll) stopAll.style.display = running ? 'inline-flex' : 'none';
  const selectedCount = document.getElementById('aa-selected-count');
  if (selectedCount) selectedCount.textContent = `${checked.length} selected`;
  const activeCount = document.getElementById('aa-active-count');
  if (activeCount) activeCount.textContent = `${running} portal${running === 1 ? '' : 's'} running`;
  document.querySelector('.aa-action-status')?.classList.toggle('is-idle', !running);
}

function setPortalRunning(portal, running) {
  const startBtn = document.getElementById(`aa-start-${portal}`);
  const stopBtn = document.getElementById(`aa-stop-${portal}`);
  if (startBtn) startBtn.style.display = running ? 'none' : '';
  if (stopBtn) stopBtn.style.display = running ? 'inline-flex' : 'none';
  document.getElementById(`aa-row-${portal}`)?.classList.toggle('is-running', running);
  updateRunControls();
}

function setPortalStatus(portal, text) {
  const el = document.getElementById(`aa-status-${portal}`);
  if (el) { el.textContent = text; el.title = text; }
}

function renderDailyProgress(applied) {
  const total = Math.max(0, Number(applied) || 0);
  const cap = Math.max(1, Number(_dailyCap) || 50);
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = String(value); };
  set('kpi-applied', total);
  set('kpi-cap', cap);
  set('kpi-remaining', Math.max(0, cap - total));
  const bar = document.getElementById('kpi-progress');
  if (bar) { bar.style.width = `${Math.min(100, Math.round(total * 100 / cap))}%`; bar.parentElement?.setAttribute('aria-label', `${total} of ${cap} daily applications confirmed`); }
}

function setPortalCount(portal, applied = 0, skipped = 0) {
  const total = (_todayAppliedByPortal[portal] || 0) + Number(applied || 0);
  const el = document.getElementById(`aa-count-${portal}`);
  if (el) el.textContent = `${total} applied today · ${Number(skipped || 0)} skipped this run`;
  const liveTotal = _todayAppliedTotal + Object.values(_aaSessions).reduce((sum, session) => sum + Number(session.applied || 0), 0);
  renderDailyProgress(liveTotal);
}
function renderProfileSummary() {
  const host = document.getElementById('aa-profile-summary');
  if (!host) return;
  host.replaceChildren();
  const user = _dashboardUser;
  const profile = user?.jobProfiles?.find(item => String(item._id) === _selectedProfileId) || user?.jobProfiles?.find(item => item.isActive) || user?.jobProfiles?.[0];
  const add = (value, warning = false) => { const chip = document.createElement('span'); chip.textContent = value; if (warning) chip.className = 'warn'; host.appendChild(chip); };
  if (!profile) { add('No job profile — set one up before starting', true); return; }
  add(profile.role || 'Role not set', !profile.role);
  add(`Country: ${profile.targetCountry || user?.targetCountry || 'India'}`);
  const moreBoards = document.getElementById('aa-more-boards');
  if (moreBoards) moreBoards.textContent = (profile.targetCountry || user?.targetCountry || 'India') !== 'India' ? 'Explore Gulf boards ↗' : 'Explore 4 more India boards ↗';
  const preferredSkills = profile.skills?.length ? profile.skills : (user?.skills || []);
  add(`${preferredSkills.length} skills`, !preferredSkills.length);
  const preferredCities = profile.cities?.length ? profile.cities : (user?.cities || []);
  add(preferredCities.join(', ') || 'Country-wide search; verify location');
  const postedDays = Number(profile.postedWithinDays || 0);
  add(postedDays === -1 ? 'Posted today' : postedDays ? 'Posted within ' + postedDays + (postedDays === 1 ? ' day' : ' days') : 'Any posting age');
  const resume = profile.resumeFile?.originalName || user?.resumeFile?.originalName;
  add(resume ? `Résumé: ${resume}` : 'Résumé file missing', !resume);
  const threshold = document.getElementById('aa-threshold');
  if (threshold) threshold.textContent = `Minimum match · ${Number(user?.settings?.minMatch || 75)}%`;
  const avoided = document.getElementById('aa-avoid-count');
  if (avoided) avoided.textContent = `Avoided companies · ${(user?.avoidCompanies || []).length}`;
  if (profile.requireVisaSponsorship) add('Overseas visa sponsorship required');
}


// ── Start: send START message to background — opens tab in THIS Chrome window ──
async function startPortalApply(portal, { activateTab = true, jobUrl = '' } = {}) {
  if (_aaSessions[portal]) return true;
  const startBtn = document.getElementById(`aa-start-${portal}`);
  if (startBtn) { startBtn.disabled = true; startBtn.textContent = 'Starting…'; }
  setPortalStatus(portal, 'Starting…');
  const dot = document.getElementById(`aa-dot-${portal}`);
  if (dot) dot.className = 'aa-dot running';

  try {
    // fetch user settings to pass to background
    const [user, applications] = await Promise.all([apiFetch('/users/me'), apiFetch('/applications')]);
    const today = new Date().toDateString();
    const dailyApplied = (applications || []).filter(a => ['applied','interview','offer'].includes(a.status) && new Date(a.appliedAt || a.createdAt).toDateString() === today).length;
    const profiles = user.jobProfiles || [];
    const active = profiles.find(p => String(p._id) === _selectedProfileId) || profiles.find(p => p.isActive) || profiles[0];
    const resumeText = active?.resumeText || user.resumeText || '';
    const phoneMatch = resumeText.match(/(?:\+91[\s\-]?)?[6-9]\d{9}\b|\+?\d[\d\s\-().]{8,15}\d/);
    const settings = {
      role:      active?.role     || user.role     || 'Software Engineer',
      skills:    (active?.skills?.length ? active.skills : user.skills) || [],
      targetCountry: active?.targetCountry || user.targetCountry || 'India',
      cities:    active?.cities?.length ? active.cities : (user.cities || []),
      avoidCompanies: Array.isArray(user.avoidCompanies) ? user.avoidCompanies : [],
      minMatch:  user.settings?.minMatch  || 75,
      dailyCap:  user.settings?.dailyCap  || 20,
      autoApply: !!user.settings?.autoApply,
      dailyApplied,
      candidateName: user.name || '',
      candidateEmail: user.email || '',
      candidatePhone: user.phone || (phoneMatch ? phoneMatch[0].replace(/\s+/g, ' ').trim() : ''),
      activeProfileId: active?._id || '',
      applicationAnswers: (user.applicationQuestions || []).filter(q => q.answer && q.normalizedQuestion)
        .map(q => ({ normalizedQuestion: q.normalizedQuestion, answer: q.answer })),
      experienceYears: Number(active?.experienceYears || user.experienceYears || resumeText.match(/(\d+)\+?\s*years?/i)?.[1] || 0),
      postedWithinDays: Number(active?.postedWithinDays || 0),
      salaryMinLpa: Number(active?.salaryMinLpa ?? user.salaryMinLpa ?? 0),
      salaryMaxLpa: Number(active?.salaryMaxLpa ?? user.salaryMaxLpa ?? 0),
      requireVisaSponsorship: !!(active?.requireVisaSponsorship ?? user.requireVisaSponsorship),
      linkedinConnectionAssist: !!user.settings?.linkedinConnectionAssist,
      email:     user.portals?.[portal]?.email       || '',
      password:  user.portals?.[portal]?.passwordEnc || ''
    };

    if (!settings.autoApply) throw new Error('Auto-apply is off in your saved profile. Turn it on and click Save profile before starting a portal.');
    const wrongCity = mismatchedCity(settings.cities, settings.targetCountry);
    if (wrongCity) throw new Error(`${wrongCity} is outside ${settings.targetCountry}; update preferred cities in Profile`);
    if (!portalAllowedForCountry(portal, settings.targetCountry)) throw new Error(`${portal} is not enabled for ${settings.targetCountry}; use LinkedIn, Indeed, or Foundit`);
    if (portal !== 'workable' && !settings.email) {
      throw new Error(`No credentials for ${portal} — add them in Profile → Portal Credentials`);
    }

    // send to background service worker → opens tab in same Chrome window
    const resp = await chrome.runtime.sendMessage({
      type: 'START',
      portal,
      token: getToken(),
      settings,
      active: activateTab,
      jobUrl
    });

    if (!resp?.ok) throw new Error(resp?.error || 'Background start failed');

    _aaSessions[portal] = { tabId: resp.tabId, applied: 0, skipped: 0 };
    setPortalRunning(portal, true);
    setPortalCount(portal, 0, 0);
    showToast(`${portal} — opening in this browser`);
    setPortalStatus(portal, 'Tab opened — logging in…');

    // poll background for log updates every 2s
    _aaSessions[portal].interval = setInterval(() => pollBackground(portal), 2000);
    // hard stop after 30 min if popup stays open
    _aaSessions[portal].timeout  = setTimeout(() => stopPortalApply(portal, true, 'Safety timeout: 30-minute run limit reached'), 1800000);
    return true;

  } catch(e) {
    setPortalRunning(portal, false);
    if (startBtn) { startBtn.disabled = false; startBtn.textContent = '▶ Start'; }
    if (dot) dot.className = 'aa-dot error';
    setPortalStatus(portal, e.message);
    showToast(`${portal}: ${e.message}`);
    return false;
  }
}

// ── Stop: tell background to close the tab ──
async function stopPortalApply(portal, auto = false, reason = '') {
  const s = _aaSessions[portal];
  if (s?.interval) clearInterval(s.interval);
  if (s?.timeout)  clearTimeout(s.timeout);
  delete _aaSessions[portal];

  const dot = document.getElementById(`aa-dot-${portal}`);
  setPortalRunning(portal, false);
  if (dot && (!auto || !dot.classList.contains('error'))) dot.className = 'aa-dot done';

  if (!auto || reason) {
    chrome.runtime.sendMessage({ type: 'STOP', portal, reason: reason || 'Stopped by user', status: 'stopped' });
  }
  setPortalStatus(portal, reason ? (auto ? reason : `Stopped: ${reason}`) : auto ? 'Finished' : 'Stopped');
  if (!auto) showToast(`${portal} stopped`);
}

// ── Poll background log every 2s and update UI ──
async function pollBackground(portal) {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    const session = resp?.sessions?.[portal];
    if (!session) {
      const storedError = resp?.errors?.[portal]?.message;
      const error = _dashboardUser?.settings?.autoApply && /auto-apply is off/i.test(storedError || '') ? null : storedError;
      const run = resp?.runs?.[portal];
      if (_aaSessions[portal] && error) {
        clearInterval(_aaSessions[portal].interval);
        clearTimeout(_aaSessions[portal].timeout);
        delete _aaSessions[portal];
        setPortalRunning(portal, false);
        const dot = document.getElementById(`aa-dot-${portal}`);
        if (dot) dot.className = 'aa-dot error';
        setPortalStatus(portal, `Last run error: ${error}`);
        showToast(`${portal}: ${error}`);
      } else if (_aaSessions[portal]) {
        const s = _aaSessions[portal];
        if (s?.interval) clearInterval(s.interval);
        if (s?.timeout)  clearTimeout(s.timeout);
        delete _aaSessions[portal];
        setPortalRunning(portal, false);
        const staleAutoApplyOff = _dashboardUser?.settings?.autoApply && /auto-apply is off/i.test(run?.reason || '');
        const dot = document.getElementById(`aa-dot-${portal}`);
        if (dot) dot.className = !staleAutoApplyOff && run?.status === 'error' ? 'aa-dot error' : run?.status === 'completed' ? 'aa-dot done' : 'aa-dot';
        setPortalStatus(portal, run?.reason && !staleAutoApplyOff ? `Last run: ${run.reason}` : 'Ready to start');
        refreshLog(portal);
      } else if (error) {
        const dot = document.getElementById(`aa-dot-${portal}`);
        if (dot) dot.className = 'aa-dot error';
        setPortalStatus(portal, `Last run error: ${error}`);
      }
      return;
    }

    const { applied, skipped, lastLog, done } = session;
    if (portal === 'linkedin') renderLinkedInAssist(session.currentJob);
    const dot = document.getElementById(`aa-dot-${portal}`);

    if (lastLog) setPortalStatus(portal, lastLog);
    if (applied !== undefined) {
      _aaSessions[portal].applied = applied;
      _aaSessions[portal].skipped = skipped;
      setPortalCount(portal, applied, skipped);
    }
    refreshLog(portal);

    if (done) {
      const runReason = resp?.runs?.[portal]?.reason || resp?.errors?.[portal]?.message;
      if (dot) dot.className = done === 'error' ? 'aa-dot error' : 'aa-dot done';
      stopPortalApply(portal, true);
      setPortalStatus(portal, runReason ? `Last run: ${runReason}` : done === 'error' ? 'Last run ended with an error' : 'Last run finished');
      refreshLog(portal);
    }
  } catch(e) {}
}

// ── Refresh the inline log panel from background storage ──
function refreshLog(portal) {
  const panel = document.getElementById(`aa-log-panel-${portal}`);
  if (!panel || getComputedStyle(panel).display === 'none') return;
  chrome.storage.local.get(['log'], d => {
    const lines = (d.log || []).filter(l => l.toLowerCase().includes(portal));
    panel.innerHTML = lines.length
      ? lines.map(l => `<div>${String(l).replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]))}</div>`).join('')
      : '<div>No log entries for this portal yet.</div>';
    panel.scrollTop = panel.scrollHeight;
  });
}

function togglePortalLog(portal) {
  const panel = document.getElementById(`aa-log-panel-${portal}`);
  if (!panel) return;
  if (getComputedStyle(panel).display !== 'none') { panel.style.display = 'none'; return; }
  panel.style.display = 'block';
  refreshLog(portal);
}


let _linkedinAssistJob = null;
function renderLinkedInAssist(job) {
  const host = document.getElementById('aa-linkedin-assist');
  if (!host) return;
  _linkedinAssistJob = job?.company ? job : null;
  host.hidden = !_dashboardUser?.settings?.linkedinConnectionAssist || !_linkedinAssistJob;
  if (host.hidden) document.getElementById('aa-linkedin-panel')?.setAttribute('hidden', '');
}

function prepareLinkedInNote() {
  const job = _linkedinAssistJob;
  if (!job) return;
  const profile = (_dashboardUser?.jobProfiles || []).find(item => String(item._id) === _selectedProfileId);
  const skills = (profile?.skills || []).slice(0, 2).join(' and ');
  const note = `Hi, I noticed the ${job.title || 'open role'} opportunity at ${job.company}. My background${skills ? ` in ${skills}` : ''} may be relevant. I'd welcome connecting and learning more about the team.`;
  const field = document.getElementById('aa-linkedin-note');
  if (field) field.value = note.slice(0, 280);
  document.getElementById('aa-linkedin-panel')?.removeAttribute('hidden');
}

function renderAutoApplyPortals(user, todayByPortal = {}) {
  _todayAppliedByPortal = todayByPortal;
  const container = document.getElementById('aa-portals'); if (!container) return;
  const savedSelection = localStorage.getItem('cp_selectedPortals');
  const selected = new Set(container.dataset.rendered ? [...container.querySelectorAll('.aa-portal-select:checked')].map(input => input.value) : savedSelection === null ? SUPPORTED_PORTALS : savedSelection.split(','));
  const portals = user?.portals || {};
  const activeProfile = (user?.jobProfiles || []).find(p => String(p._id) === _selectedProfileId) || (user?.jobProfiles || []).find(p => p.isActive);
  const enabled = SUPPORTED_PORTALS.filter(p => (p === 'workable' ? portals[p]?.enabled : portals[p]?.email) && portalAllowedForCountry(p, activeProfile?.targetCountry || 'India'));
  _aaEnabledPortals = enabled;

  if (!enabled.length) {
    container.innerHTML = `<p class="aa-no-portal">No portals configured. <a id="go-profile-link">Set up portals →</a></p>`;
    document.getElementById('go-profile-link')?.addEventListener('click', () => chrome.tabs.create({ url: 'http://localhost:4201/profile' }));
    updateRunControls();
    return;
  }

  container.innerHTML = enabled.map(p => `
    <div class="aa-portal-row" id="aa-row-${p}">
      <div class="aa-portal-header">
        <div>
          <label class="aa-portal-name">
            <input class="aa-portal-select" type="checkbox" value="${p}" aria-label="Select ${p}" ${selected.has(p) ? 'checked' : ''}>
            <span class="aa-dot" id="aa-dot-${p}"></span>
            <span>${p === 'workable' ? 'Workable · public listings' : p.charAt(0).toUpperCase() + p.slice(1)}</span>
            ${p === 'foundit' ? '<small class="aa-portal-region">INDIA · UAE</small>' : ''}
          </label>
          <div class="aa-portal-status" id="aa-status-${p}" role="status">Ready to start</div>
          <div class="aa-portal-status aa-portal-count" id="aa-count-${p}">${todayByPortal[p] || 0} applied today · 0 skipped this run</div>
        </div>
        <div class="aa-actions">
          <button class="aa-log-btn" id="aa-logbtn-${p}" title="Show recent activity" aria-label="Show ${p} activity">Activity</button>
          <button class="aa-stop" id="aa-stop-${p}" data-portal="${p}">◼ Stop</button>
          <button class="aa-start" id="aa-start-${p}" data-portal="${p}">▶ Start</button>
        </div>
      </div>
      <div class="aa-log-panel" id="aa-log-panel-${p}"></div>
      ${p === 'linkedin' ? `<div class="aa-linkedin-assist" id="aa-linkedin-assist" hidden>
        <button id="aa-linkedin-prepare" type="button">Prepare recruiter connection note</button>
        <div class="aa-linkedin-panel" id="aa-linkedin-panel" hidden>
          <textarea id="aa-linkedin-note" aria-label="LinkedIn connection note"></textarea>
          <div class="aa-linkedin-panel-actions"><button id="aa-linkedin-copy" type="button">Copy note</button><button id="aa-linkedin-find" type="button">Find recruiters ↗</button></div>
        </div>
      </div>` : ''}
    </div>
  `).join('');

  enabled.forEach(p => {
    document.getElementById(`aa-start-${p}`)?.addEventListener('click', () => startPortalApply(p));
    document.getElementById(`aa-stop-${p}`)?.addEventListener('click', () => stopPortalApply(p));
    document.getElementById(`aa-logbtn-${p}`)?.addEventListener('click', () => togglePortalLog(p));
  });

  document.getElementById('aa-linkedin-prepare')?.addEventListener('click', prepareLinkedInNote);
  document.getElementById('aa-linkedin-copy')?.addEventListener('click', async () => {
    const note = document.getElementById('aa-linkedin-note')?.value.trim();
    if (!note) return;
    try { await navigator.clipboard.writeText(note); showToast('Connection note copied; review before sending on LinkedIn'); }
    catch { showToast('Copy failed; select the note text manually'); }
  });
  document.getElementById('aa-linkedin-find')?.addEventListener('click', () => {
    if (!_linkedinAssistJob?.company) return;
    const keywords = `${_linkedinAssistJob.company} recruiter`;
    chrome.tabs.create({ url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}` });
  });

  // Persist selections; the popup closes whenever the user clicks away.
  container.querySelectorAll('.aa-portal-select').forEach(input => input.addEventListener('change', () => {
    const all = [...container.querySelectorAll('.aa-portal-select')];
    document.getElementById('aa-select-all').checked = all.every(item => item.checked);
    localStorage.setItem('cp_selectedPortals', all.filter(item => item.checked).map(item => item.value).join(','));
    updateRunControls();
  }));
  document.getElementById('aa-select-all').checked = [...container.querySelectorAll('.aa-portal-select')].every(item => item.checked);
  container.dataset.rendered = '1';
  updateRunControls();

  // Restore active sessions from the background worker so Stop stays available.
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }).then(resp => {
    const sessions = resp?.sessions || {};
    const restoredApplied = enabled.reduce((sum, p) => sum + Number(sessions[p]?.applied || 0), 0);
    _todayAppliedTotal = Math.max(0, _todayAppliedTotal - restoredApplied);
    enabled.forEach(p => {
      _todayAppliedByPortal[p] = Math.max(0, Number(_todayAppliedByPortal[p] || 0) - Number(sessions[p]?.applied || 0));
    });
    enabled.forEach(p => {
      const session = sessions[p];
      const error = resp?.errors?.[p]?.message;
      const run = resp?.runs?.[p];
      const staleAutoApplyOff = !!user?.settings?.autoApply && /auto-apply is off/i.test(`${error || ''} ${run?.reason || ''}`);
      const visibleError = staleAutoApplyOff ? null : error;
      if (visibleError && (!session || session.done)) {
        const dot = document.getElementById(`aa-dot-${p}`);
        if (dot) dot.className = 'aa-dot error';
        setPortalStatus(p, `Last run error: ${visibleError}`);
      }
      if (!session || session.done) {
        if (!visibleError && run?.reason && !staleAutoApplyOff) {
          const dot = document.getElementById(`aa-dot-${p}`);
          if (dot) dot.className = run.status === 'error' ? 'aa-dot error' : run.status === 'completed' ? 'aa-dot done' : 'aa-dot';
          setPortalStatus(p, `Last run: ${run.reason}`);
        }
        return;
      }
      _aaSessions[p] = { ...session };
      if (p === 'linkedin') renderLinkedInAssist(session.currentJob);
      setPortalRunning(p, true);
      const dot = document.getElementById(`aa-dot-${p}`);
      if (dot) dot.className = 'aa-dot running';
      setPortalStatus(p, session.lastLog || 'Running…');
      setPortalCount(p, session.applied || 0, session.skipped || 0);
      _aaSessions[p].interval = setInterval(() => pollBackground(p), 2000);
    });
  }).catch(() => {});


}

// ── Dashboard ──
async function loadDashboard() {
  if (!getToken()) return;
  try {
    const [user, apps] = await Promise.all([apiFetch('/users/me'), apiFetch('/applications')]);
    _dashboardUser = user;
    _dailyCap = Math.max(1, Number(user.settings?.dailyCap || 50));

    const profiles = user.jobProfiles || [];
    const profileSelect = document.getElementById('aa-profile');
    if (profileSelect) {
      const chosen = profiles.some(profile => String(profile._id) === _selectedProfileId)
        ? _selectedProfileId
        : String((profiles.find(profile => profile.isActive) || profiles[0])?._id || '');
      profileSelect.replaceChildren();
      for (const profile of profiles) {
        const option = document.createElement('option');
        option.value = String(profile._id);
        option.textContent = profile.label || profile.role || 'Job profile';
        profileSelect.appendChild(option);
      }
      profileSelect.value = chosen;
      _selectedProfileId = profileSelect.value;
    }
    renderProfileSummary();

    const appliedStatuses = ['applied','interview','offer'];
    const today = new Date().toDateString();
    const todayApps = apps.filter(a => appliedStatuses.includes(a.status) && new Date(a.appliedAt || a.createdAt).toDateString() === today);
    const todayByPortal = {};
    todayApps.forEach(a => { const p = String(a.portal || 'unknown').toLowerCase(); todayByPortal[p] = (todayByPortal[p] || 0) + 1; });
    _todayAppliedByPortal = todayByPortal;
    _todayAppliedTotal = todayApps.length;

    renderDailyProgress(todayApps.length);

    if (!document.getElementById('aa-portals')?.dataset.rendered) {
      renderAutoApplyPortals(user, todayByPortal);
      const c = document.getElementById('aa-portals');
      if (c) c.dataset.rendered = '1';
    } else {
      Object.keys(user?.portals || {}).forEach(p => setPortalCount(p, _aaSessions[p]?.applied || 0, 0));
    }

  } catch(e) {
    console.error('loadDashboard', e);
    const host = document.getElementById('aa-profile-summary');
    if (host) host.textContent = 'Could not load profile. Check that the CareerPilot server is running.';
  }
}

// Start all configured portals in sequence.
document.getElementById('aa-start-all')?.addEventListener('click', async () => {
  const btn = document.getElementById('aa-start-all');
  const portals = _aaEnabledPortals.filter(portal => document.querySelector('#aa-row-' + portal + ' .aa-portal-select')?.checked && !_aaSessions[portal]);
  if (!portals.length) {
    showToast('Select at least one idle portal to start');
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Starting…'; }
  try {
    let started = 0;
    for (const portal of portals) {
      if (await startPortalApply(portal, { activateTab: false })) started++;
    }
    showToast(`Started ${started} of ${portals.length} portals`);
  } finally {
    if (btn) btn.disabled = false;
    updateRunControls();
  }
});

document.getElementById('aa-google-search')?.addEventListener('click', () => {
  const profiles = _dashboardUser?.jobProfiles || [];
  const profile = profiles.find(item => String(item._id) === _selectedProfileId) || profiles.find(item => item.isActive) || profiles[0];
  const role = profile?.role || _dashboardUser?.role || 'software engineer';
  const country = profile?.targetCountry || 'India';
  const skills = (profile?.skills || []).slice(0, 2).join(' ');
  const city = profile?.cities?.[0] || country;
  const visa = profile?.requireVisaSponsorship ? ' visa sponsorship' : '';
  const query = `${role} ${skills} ${city} ${country}${visa} jobs (site:linkedin.com/jobs/view/ OR site:indeed.com/viewjob OR site:naukri.com/job-listings- OR site:shine.com/jobs OR site:hirist.com OR site:foundit.in OR site:founditgulf.com OR site:jobs.workable.com/view/)`;
  chrome.tabs.create({ url: `https://www.google.com/search?q=${encodeURIComponent(query)}` });
});

document.getElementById('aa-more-boards')?.addEventListener('click', () => {
  const profiles = _dashboardUser?.jobProfiles || [];
  const profile = profiles.find(item => String(item._id) === _selectedProfileId) || profiles.find(item => item.isActive) || profiles[0];
  const country = profile?.targetCountry || 'India';
  const sites = country === 'India'
    ? ['cutshort.io', 'instahyre.com', 'timesjobs.com', 'freshersworld.com']
    : ['bayt.com', 'gulftalent.com', 'naukrigulf.com'];
  const query = `${profile?.role || 'software engineer'} ${(profile?.skills || []).slice(0, 2).join(' ')} ${profile?.cities?.[0] || country} ${country}${profile?.requireVisaSponsorship ? ' visa sponsorship' : ''} jobs (${sites.map(site => `site:${site}`).join(' OR ')})`;
  chrome.tabs.create({ url: `https://www.google.com/search?q=${encodeURIComponent(query)}` });
});

document.getElementById('manual-track-save')?.addEventListener('click', async () => {
  const type = document.getElementById('manual-track-type')?.value || 'google_jobs';
  const title = document.getElementById('manual-track-title')?.value.trim();
  const company = document.getElementById('manual-track-company')?.value.trim();
  const location = document.getElementById('manual-track-location')?.value.trim();
  const rawUrl = document.getElementById('manual-track-url')?.value.trim();
  if (!title) { showToast('Enter the job title'); return; }
  let url = '';
  if (rawUrl) {
    try { const parsed = new URL(rawUrl); if (parsed.protocol !== 'https:') throw new Error(); url = parsed.href; }
    catch { showToast('Use a valid HTTPS listing or event URL'); return; }
  }
  const portal = type === 'walk_in' ? 'company' : 'other';
  try {
    const job = await apiFetch('/jobs', { method: 'POST', body: JSON.stringify({ title, company, location, portal, url: url || undefined, source: type }) });
    await apiFetch('/applications', { method: 'POST', body: JSON.stringify({ jobId: job._id, portal, status: 'saved', applicationRoute: 'unknown', trackingType: type === 'walk_in' ? 'walk_in' : 'application', skipReason: type === 'google_jobs' ? 'Found via Google Jobs; saved for review' : undefined }) });
    for (const id of ['manual-track-title', 'manual-track-company', 'manual-track-location', 'manual-track-url']) document.getElementById(id).value = '';
    showToast(type === 'walk_in' ? 'Walk-in added to its tracker' : 'Google Jobs listing added to applications');
    if (_currentPage === 'applications') loadApplications();
    loadDashboard();
  } catch (error) { showToast('Could not save listing; check for an existing entry'); }
});

document.getElementById('aa-apply-job-url')?.addEventListener('click', async () => {
  const raw = document.getElementById('aa-google-job-url')?.value.trim();
  let jobUrl;
  try { jobUrl = new URL(raw); } catch { showToast('Paste a direct job listing URL'); return; }
  if (jobUrl.protocol !== 'https:') { showToast('Use an HTTPS job listing URL'); return; }
  const host = jobUrl.hostname.toLowerCase();
  const domains = { naukri: ['naukri.com'], shine: ['shine.com'], linkedin: ['linkedin.com'], indeed: ['indeed.com'], hirist: ['hirist.com'], foundit: ['foundit.in', 'founditgulf.com'], workable: ['jobs.workable.com'] };
  const portal = Object.entries(domains).find(([, names]) => names.some(name => host === name || host.endsWith('.' + name)))?.[0];
  if (!portal) { showToast('Unsupported site: review this application manually'); return; }
  if (_aaSessions[portal]) { showToast(`${portal} is already running; stop it before checking one URL`); return; }
  if (!_aaEnabledPortals.includes(portal)) { showToast(`Enable ${portal} credentials in Profile first`); return; }
  await startPortalApply(portal, { jobUrl: jobUrl.href });
});

// Stop-all
document.getElementById('aa-stop-all')?.addEventListener('click', async () => {
  const btn = document.getElementById('aa-stop-all');
  if (btn) { btn.disabled = true; btn.textContent = 'Stopping…'; }
  try {
    // stop all locally tracked sessions
    for (const portal of Object.keys(_aaSessions)) {
      await stopPortalApply(portal, false);
    }
    showToast('All portals stopped');
  } catch(e) { showToast('Stop failed: ' + e.message); }
  finally { if (btn) { btn.disabled = false; btn.textContent = '◼ Stop all'; } setPortalRunning('', false); }
});

// ── Job Matches ──
async function loadMatches() {
  const list = document.getElementById('match-list'); if (!list) return;
  list.innerHTML = '<div class="empty-card">Loading…</div>';
  const btn = document.getElementById('btn-find-jobs');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try {
    const jobs = await apiFetch('/jobs');
    if (!jobs.length) { list.innerHTML = '<div class="empty-card">No matches yet — your profile needs a role and skills set first.</div>'; return; }
    list.innerHTML = jobs.map(j => `
      <div class="job-card">
        <div class="co-logo" style="background:${logoColor(j.company)}">${(j.company||'?')[0].toUpperCase()}</div>
        <div>
          <div class="job-title">${j.title || 'Job'}</div>
          <div class="job-meta">${j.company || ''} · ${j.location || ''}</div>
          <div class="tags">${(j.skills||[]).slice(0,4).map(s=>`<span class="tag">${s}</span>`).join('')}</div>
        </div>
        <span class="match-score">${j.matchScore||0}%</span>
      </div>
    `).join('');
    showToast(jobs.length + ' matches loaded');
  } catch(e) {
    list.innerHTML = `<div class="empty-card">Failed to load — is the backend running?</div>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Refresh →'; }
  }
}
document.getElementById('btn-find-jobs')?.addEventListener('click', loadMatches);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function formatAppDate(a) {
  const d = a.appliedAt || a.skippedAt || a.createdAt;
  if (!d || Number.isNaN(new Date(d).getTime())) return 'Date unavailable';
  return new Date(d).toLocaleDateString('en-IN', { day:'numeric', month:'short', year:'numeric' });
}

function logoColor(co) {
  const colors = ['#a67f48','#536f9a','#c66f62','#79b991','#5aaed6','#d9a94c'];
  let h = 0; for (const c of (co||'')) h = ((h << 5) - h + c.charCodeAt(0)) | 0;
  return colors[Math.abs(h) % colors.length];
}

// ── Applications ──
async function loadApplications() {
  const board = document.getElementById('kanban-board'); if (!board) return;
  board.innerHTML = '<div style="font-size:11px;color:var(--muted);grid-column:span 2">Loading…</div>';
  const totalEl = document.getElementById('app-total');
  try {
    const apps = await apiFetch('/applications');
    if (totalEl) totalEl.textContent = apps.length + ' total';
    if (!apps.length) {
      board.innerHTML = '<div class="empty-card" style="grid-column:span 2">No applications yet — start auto-apply or add one manually.</div>';
      return;
    }
    const walkIns = apps.filter(a => a.trackingType === 'walk_in' || a.job?.source === 'walk_in' || /\bwalk[ -]?ins?\b/i.test(`${a.job?.title || ''} ${a.job?.description || ''}`));
    const trackedApps = apps.filter(a => a.trackingType !== 'walk_in');
    const cols = { applied: [], interview: [], offer: [], saved: [], skipped: [], needs_external_apply: [], email_draft: [], rejected: [] };
    trackedApps.forEach(a => {
      const key = cols[a.status] ? a.status : 'saved';
      cols[key].push(a);
    });
    const walkinBoard = document.getElementById('walkin-board');
    const walkinTotal = document.getElementById('walkin-total');
    if (walkinTotal) walkinTotal.textContent = `${walkIns.length} total`;
    if (walkinBoard) walkinBoard.innerHTML = walkIns.length ? walkIns.map(a => `<div class="track-card" style="margin:6px 0"><b>${escapeHtml(a.job?.title || 'Walk-in')}</b><div style="font-size:10px;color:var(--muted);margin:2px 0">${escapeHtml(a.job?.company || '')} · ${escapeHtml(a.job?.location || '')}</div><small>${escapeHtml(String(a.job?.source || 'Walk-in').replaceAll('_', ' '))} · Added ${formatAppDate(a)}</small><div style="display:flex;gap:8px;align-items:center;margin-top:6px"><label style="font-size:10px">Status</label><select data-walkin-status="${a._id}"><option value="interested" ${a.walkInStatus === 'interested' ? 'selected' : ''}>Interested</option><option value="going" ${a.walkInStatus === 'going' ? 'selected' : ''}>Going</option><option value="attended" ${a.walkInStatus === 'attended' ? 'selected' : ''}>Attended</option><option value="not_interested" ${a.walkInStatus === 'not_interested' ? 'selected' : ''}>Not interested</option></select>${a.job?.url ? `<a href="${escapeHtml(a.job.url)}" target="_blank" rel="noopener">Open listing ↗</a>` : ''}</div></div>`).join('') : '<div class="empty-card">No walk-ins tracked yet. Add one from Discover beyond portals.</div>';
    walkinBoard?.querySelectorAll('[data-walkin-status]').forEach(select => select.addEventListener('change', async () => { try { await apiFetch(`/applications/${encodeURIComponent(select.dataset.walkinStatus)}`, { method: 'PATCH', body: JSON.stringify({ walkInStatus: select.value }) }); showToast('Walk-in status updated'); } catch { showToast('Could not update walk-in'); } }));
    board.innerHTML = '';
    Object.entries(cols).forEach(([status, list]) => {
      const col = document.createElement('div');
      col.innerHTML = `<div class="kanban-col-title">${status.toUpperCase()} <span>${list.length}</span></div>` +
        (list.length
          ? list.map(a => `<div class="track-card ${status === 'interview' ? 'interview' : ''}">
              <b>${escapeHtml(a.job?.title || 'Job')}</b>
              <div style="font-size:10px;color:var(--muted);margin:2px 0">${escapeHtml(a.job?.company || '')}</div>
              <small>${a.portal || ''} · ${status === 'skipped' ? 'Skipped' : 'Applied'}: ${formatAppDate(a)}</small>
              ${status === 'skipped' ? `<div style="font-size:10px;color:#b44;margin-top:5px">Reason: ${escapeHtml(a.skipReason || 'filtered')}</div><div style="font-size:10px;color:var(--muted);margin-top:3px">Missing skills: ${escapeHtml((a.missingSkills || []).join(', ') || 'None')}</div>` : ''}
              ${a.job?.description ? `<details style="margin-top:5px;font-size:10px;color:var(--muted)"><summary>Job description</summary><p style="white-space:pre-wrap;max-height:100px;overflow:auto">${escapeHtml(a.job.description)}</p></details>` : ''}
            </div>`).join('')
          : '<div class="empty-card">None</div>'
        );
      board.appendChild(col);
    });
  } catch(e) {
    board.innerHTML = `<div class="empty-card" style="grid-column:span 2">Failed to load — is the backend running?</div>`;
  }
}

// ── Résumé ──
async function loadResume() {
  if (!getToken()) return;
  try {
    const user = await apiFetch('/users/me');
    if (user.resumeFile?.storedName) {
      const panel = document.getElementById('resume-stored-panel');
      if (panel) panel.style.display = '';
      const nameEl = document.getElementById('resume-stored-name');
      const metaEl = document.getElementById('resume-stored-meta');
      if (nameEl) nameEl.textContent = user.resumeFile.originalName || user.resumeFile.storedName;
      if (metaEl) {
        const kb = user.resumeFile.size ? Math.round(user.resumeFile.size / 1024) + ' KB · ' : '';
        const date = user.resumeFile.uploadedAt ? new Date(user.resumeFile.uploadedAt).toLocaleDateString('en-IN', {day:'numeric',month:'short',year:'numeric'}) : '';
        metaEl.textContent = kb + date;
      }
      const t = getToken();
      const previewBtn = document.getElementById('resume-preview-btn');
      const downloadBtn = document.getElementById('resume-download-btn');
      if (previewBtn) previewBtn.href = `${API}/users/me/resume/preview?t=${t}`;
      if (downloadBtn) downloadBtn.href = `${API}/users/me/resume/download?t=${t}`;
    }
  } catch(e) {}
}

// Resume drop zone
(function() {
  const drop = document.getElementById('resume-drop');
  const fileInput = document.getElementById('resume-file');
  const status = document.getElementById('resume-status');
  if (!drop || !fileInput) return;

  async function handleFile(file) {
    if (!file) return;
    if (status) status.textContent = 'Uploading…';
    try {
      const fd = new FormData(); fd.append('resume', file);
      const res = await fetch(API + '/users/me/resume', {
        method: 'POST', headers: { Authorization: 'Bearer ' + getToken() }, body: fd
      });
      if (!res.ok) throw new Error('Upload failed');
      const data = await res.json();
      if (status) status.textContent = '✓ Résumé uploaded';
      drop.style.borderColor = '#79b991';
      showToast('Résumé uploaded');
      if (data.resumeFile) {
        const panel = document.getElementById('resume-stored-panel');
        if (panel) panel.style.display = '';
        const nameEl = document.getElementById('resume-stored-name');
        if (nameEl) nameEl.textContent = data.resumeFile.originalName || data.resumeFile.storedName;
      }
    } catch(e) { if (status) status.textContent = '✗ Upload failed — try again'; }
  }

  fileInput.addEventListener('change', () => handleFile(fileInput.files[0]));
  drop.addEventListener('click', e => { if (e.target.tagName !== 'LABEL') fileInput.click(); });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.style.borderColor = '#79b991'; });
  drop.addEventListener('dragleave', () => drop.style.borderColor = '#d0d9d0');
  drop.addEventListener('drop', e => { e.preventDefault(); drop.style.borderColor = '#d0d9d0'; handleFile(e.dataTransfer.files[0]); });
})();

// ── Profile ──
let _activeProfileId = '';
async function loadProfile() {
  if (!getToken()) return;
  const saveBtn = document.getElementById('prof-save-btn');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Loading…'; }
  try {
    const u = await apiFetch('/users/me');
    const nameEl = document.getElementById('prof-name'); if (nameEl) nameEl.value = u.name || '';
    const phoneEl = document.getElementById('prof-phone'); if (phoneEl) phoneEl.value = u.phone || '';

    const profiles = u.jobProfiles || [];
    const active = profiles.find(p => p.isActive) || profiles[0];
    _activeProfileId = active?._id || '';
    const roleEl = document.getElementById('prof-role');
    if (roleEl) roleEl.value = active?.role || u.role || '';
    const expEl = document.getElementById('prof-exp');
    if (expEl) expEl.value = active?.experienceYears || '';
    const postedWithinEl = document.getElementById('prof-posted-within');
    if (postedWithinEl) postedWithinEl.value = String(active?.postedWithinDays || 0);
    const salMinEl = document.getElementById('prof-salmin');
    if (salMinEl) salMinEl.value = active?.salaryMinLpa || '';
    const salMaxEl = document.getElementById('prof-salmax');
    if (salMaxEl) salMaxEl.value = active?.salaryMaxLpa || '';
    const countryEl = document.getElementById('prof-country'); if (countryEl) countryEl.value = active?.targetCountry || 'India';
    const visaEl = document.getElementById('prof-visa'); if (visaEl) visaEl.checked = !!active?.requireVisaSponsorship;
    renderChips('skills-chips', (active?.skills?.length ? active.skills : u.skills) || []);
    renderChips('cities-chips', active?.cities?.length ? active.cities : (u.cities || []));
    renderChips('avoid-companies-chips', Array.isArray(u.avoidCompanies) ? u.avoidCompanies : []);

    const s = u.settings || {};
    const aaEl  = document.getElementById('prof-autoapply'); if (aaEl)  aaEl.checked  = !!s.autoApply;
    const capEl = document.getElementById('prof-dailycap');  if (capEl) capEl.value   = s.dailyCap || 50;
    const minEl = document.getElementById('prof-minmatch');  if (minEl) minEl.value   = s.minMatch || 75;
    const connectEl = document.getElementById('prof-linkedin-connect'); if (connectEl) connectEl.checked = !!s.linkedinConnectionAssist;

    renderPortalCreds(u.portals || {});
  } catch(e) {
    showToast('Failed to load profile — is the backend running?');
  } finally {
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save →'; }
  }
}

function renderPortalCreds(portals) {
  const container = document.getElementById('portal-creds'); if (!container) return;
  const PORTALS = SUPPORTED_PORTALS;
  container.innerHTML = PORTALS.map(p => {
    const pc = portals?.[p] || {};
    const enabled = p === 'workable' ? !!pc.enabled : !!pc.email;
    if (p === 'workable') return `<div class="portal-row portal-row-workable"><div class="portal-row-header"><input type="checkbox" id="pc-workable-cb" ${enabled ? 'checked' : ''}><span>Workable job board</span></div><p style="font-size:10px;color:var(--muted);margin:5px 0 0 24px">Public job search; no login needed. Application forms open on company pages and may need review.</p></div>`;
    const emailVal = (pc.email && pc.email !== 'enabled') ? pc.email : '';
    return `<div class="portal-row">
      <div class="portal-row-header">
        <input type="checkbox" id="pc-${p}-cb" ${enabled ? 'checked' : ''}>
        <span>${p.charAt(0).toUpperCase() + p.slice(1)}</span>
      </div>
      <div class="portal-row-fields">
        <input type="email" id="pc-${p}-email" placeholder="Email" value="${emailVal}" />
        <input type="password" id="pc-${p}-pass" placeholder="Password" value="${pc.passwordEnc || ''}" />
      </div>
    </div>`;
  }).join('');
}

document.getElementById('prof-save-btn')?.addEventListener('click', async () => {
  const portals = {};
  SUPPORTED_PORTALS.forEach(p => {
    const cb    = document.getElementById(`pc-${p}-cb`);
    const email = document.getElementById(`pc-${p}-email`)?.value.trim() || '';
    const pass  = document.getElementById(`pc-${p}-pass`)?.value || '';
    portals[p] = p === 'workable' ? { enabled: !!cb?.checked } : (cb?.checked ? { email, passwordEnc: pass } : { email: '', passwordEnc: '' });
  });

  const avoidInputEl = document.getElementById('avoid-companies-input');
  if (avoidInputEl && avoidInputEl.value.trim()) {
    avoidInputEl.dispatchEvent(new Event('change'));
  }
  const role = document.getElementById('prof-role')?.value.trim() || '';
  const skills = chipValues('skills-chips');
  const cities = chipValues('cities-chips');
  const targetCountry = document.getElementById('prof-country')?.value || 'India';
  const wrongCity = mismatchedCity(cities, targetCountry);
  if (wrongCity) { showToast(`${wrongCity} is outside ${targetCountry}; remove it or change country`); return; }
  const avoidCompanies = chipValues('avoid-companies-chips');
  const experienceYears = Number(document.getElementById('prof-exp')?.value || 0);
  const postedWithinDays = Number(document.getElementById('prof-posted-within')?.value || 0);
  const salaryMinLpa = Number(document.getElementById('prof-salmin')?.value || 0);
  const salaryMaxLpa = Number(document.getElementById('prof-salmax')?.value || 0);
  const requireVisaSponsorship = !!document.getElementById('prof-visa')?.checked;

  const body = {
    name: document.getElementById('prof-name')?.value.trim() || '',
    phone: document.getElementById('prof-phone')?.value.trim() || '',
    role,
    skills,
    cities,
    avoidCompanies,
    portals,
    settings: {
      autoApply: document.getElementById('prof-autoapply')?.checked || false,
      dailyCap:  parseInt(document.getElementById('prof-dailycap')?.value) || 50,
      minMatch:  parseInt(document.getElementById('prof-minmatch')?.value) || 75,
      linkedinConnectionAssist: !!document.getElementById('prof-linkedin-connect')?.checked
    }
  };

  try {
    await apiFetch('/users/me', { method: 'PATCH', body: JSON.stringify(body) });
    if (_activeProfileId) {
      await apiFetch(`/users/me/job-profiles/${encodeURIComponent(_activeProfileId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, skills, cities, targetCountry, experienceYears, postedWithinDays, salaryMinLpa, salaryMaxLpa, requireVisaSponsorship })
      }).catch(() => {});
    }
    showToast('Profile saved');
    // reset aa-portals so it re-renders with fresh portals
    const c = document.getElementById('aa-portals');
    if (c) { c.dataset.rendered = ''; }
    showPage('dashboard');
  } catch(e) { showToast('Save failed: ' + e.message); }
});

// ── Admin ──
async function loadAdmin() {
  if (!getToken()) return;
  const list = document.getElementById('admin-users');
  const countEl = document.getElementById('admin-count');
  if (list) list.innerHTML = '<div style="font-size:11px;color:var(--muted)">Loading…</div>';
  try {
    const data = await apiFetch('/admin/users');
    if (countEl) countEl.textContent = data.count;
    if (list) {
      if (!data.users?.length) {
        list.innerHTML = '<div class="empty-card">No users yet.</div>';
        return;
      }
      list.innerHTML = (data.users || []).map(u =>
        `<div class="admin-row">
          <span>${u.name || u.email} <span style="color:var(--muted);font-size:9px">(${u.email})</span></span>
          <button class="del-user" data-id="${u._id}">Delete</button>
        </div>`
      ).join('');
      list.querySelectorAll('.del-user').forEach(b => b.addEventListener('click', async () => {
        if (!confirm('Delete this user?')) return;
        try { await apiFetch('/admin/users/' + b.dataset.id, { method: 'DELETE' }); showToast('Deleted'); loadAdmin(); }
        catch(e) { showToast(e.message); }
      }));
    }
  } catch(e) {
    if (countEl) countEl.textContent = '—';
    if (list) list.innerHTML = '<div class="empty-card">Not available — admin access required.</div>';
  }
}
document.getElementById('btn-refresh-admin')?.addEventListener('click', loadAdmin);

// ── Auth flows ──
function showLoginPage() {
  document.getElementById('login-wrap').style.display = 'flex';
  document.getElementById('login-card').style.display = '';
  document.getElementById('register-card').style.display = 'none';
}
function hideLoginPage() {
  document.getElementById('login-wrap').style.display = 'none';
}

document.getElementById('show-register')?.addEventListener('click', () => {
  document.getElementById('login-card').style.display = 'none';
  document.getElementById('register-card').style.display = '';
});
document.getElementById('show-login')?.addEventListener('click', () => {
  document.getElementById('register-card').style.display = 'none';
  document.getElementById('login-card').style.display = '';
});

document.getElementById('login-submit')?.addEventListener('click', async () => {
  const email    = document.getElementById('login-email')?.value.trim();
  const password = document.getElementById('login-password')?.value;
  if (!email || !password) { showToast('Enter email and password'); return; }
  try {
    const res = await fetch(API + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (data.token) {
      setToken(data.token);
      hideLoginPage();
      showToast('Welcome ' + (data.user?.name || email.split('@')[0]));
      showPage('dashboard');
    } else { showToast(data.error || 'Login failed'); }
  } catch(e) { showToast('Login failed: ' + e.message); }
});

// Register — résumé upload auto-fill
let _regResumeFile = null;
let _regParsed = null;

document.getElementById('reg-resume-pick')?.addEventListener('click', () => {
  document.getElementById('reg-resume-file')?.click();
});
document.getElementById('reg-resume-file')?.addEventListener('change', async function() {
  const file = this.files[0]; if (!file) return;
  const status = document.getElementById('reg-resume-status');
  if (status) status.textContent = 'Parsing…';
  try {
    const fd = new FormData(); fd.append('resume', file);
    const res = await fetch(API + '/users/parse-resume', { method: 'POST', body: fd });
    if (!res.ok) throw new Error('Parse failed');
    const data = await res.json();
    _regParsed = data;
    _regResumeFile = file;
    if (data.name) { const el = document.getElementById('reg-name'); if (el) el.value = data.name; }
    if (data.email) { const el = document.getElementById('reg-email'); if (el) el.value = data.email; }
    if (data.role) { const el = document.getElementById('reg-role-reg'); if (el) el.value = data.role; }
    const zone = document.getElementById('reg-zone');
    if (zone) zone.classList.add('uploaded');
    if (status) status.textContent = '✓ Auto-filled from résumé';
  } catch(e) {
    if (status) status.textContent = '✗ Could not parse — fill manually';
  }
});

document.getElementById('register-submit')?.addEventListener('click', async () => {
  const email   = document.getElementById('reg-email')?.value.trim();
  const name    = document.getElementById('reg-name')?.value.trim();
  const role    = document.getElementById('reg-role-reg')?.value.trim() || '';
  const password = document.getElementById('reg-password')?.value;
  const confirm  = document.getElementById('reg-confirm')?.value;
  if (!email || !password) { showToast('Email and password required'); return; }
  if (password !== confirm) { showToast('Passwords do not match'); return; }
  try {
    const res = await fetch(API + '/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name: name || email.split('@')[0] })
    });
    const data = await res.json();
    if (data.token) {
      setToken(data.token);
      // patch profile with resume data if available
      const parsed = _regParsed;
      if (parsed || role) {
        const patchBody = { role: role || parsed?.role || '' };
        if (parsed?.skills?.length) patchBody.skills = parsed.skills;
        if (parsed?.cities?.length) patchBody.cities = parsed.cities;
        fetch(API + '/users/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.token }, body: JSON.stringify(patchBody) }).catch(() => {});
        if (_regResumeFile) {
          const fd = new FormData(); fd.append('resume', _regResumeFile);
          fetch(API + '/users/me/resume', { method: 'POST', headers: { Authorization: 'Bearer ' + data.token }, body: fd }).catch(() => {});
        }
      }
      hideLoginPage();
      showToast('Account created!');
      showPage('dashboard');
    } else { showToast(data.error || 'Register failed'); }
  } catch(e) { showToast('Register failed: ' + e.message); }
});

// ── Open full web dashboard ──
document.getElementById('aa-edit-profile')?.addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://localhost:4201/profile' });
});
document.querySelector('.brand')?.addEventListener('click', event => { event.preventDefault(); showPage('dashboard'); });
document.getElementById('open-webapp')?.addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://localhost:4201/dashboard' });
});

document.getElementById('extension-logout')?.addEventListener('click', async () => {
  for (const portal of Object.keys(_aaSessions)) await stopPortalApply(portal, false);
  clearToken();
  document.getElementById('login-email').value = '';
  document.getElementById('login-password').value = '';
  showLoginPage();
  showToast('Signed out of the extension');
});

// ── Boot ──
(function init() {
  if (!getToken()) {
    showLoginPage();
  } else {
    hideLoginPage();
    showPage('dashboard');
  }
})();
