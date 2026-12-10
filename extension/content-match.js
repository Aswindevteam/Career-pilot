// Shared conservative skill matching, profile filtering, email drafting, and external-apply detection.
(function () {
  'use strict';

  const aliases = {
    javascript: ['javascript', 'java script', 'js'],
    typescript: ['typescript', 'type script', 'ts'],
    angular: ['angular', 'angularjs'],
    react: ['react', 'reactjs', 'react.js'],
    'react native': ['react native'],
    'node.js': ['node.js', 'nodejs', 'node js', 'node'],
    html: ['html', 'html5'],
    css: ['css', 'css3'],
    sass: ['sass', 'scss'],
    tailwind: ['tailwind', 'tailwindcss'],
    bootstrap: ['bootstrap'],
    redux: ['redux'],
    rxjs: ['rxjs', 'rx js'],
    sql: ['sql'],
    postgresql: ['postgresql', 'postgres'],
    mysql: ['mysql'],
    java: ['java'],
    python: ['python'],
    django: ['django'],
    flask: ['flask'],
    php: ['php'],
    laravel: ['laravel'],
    ruby: ['ruby', 'ruby on rails', 'rails'],
    mongodb: ['mongodb', 'mongo db'],
    redis: ['redis'],
    git: ['git'],
    rest: ['rest api', 'restful', 'rest'],
    graphql: ['graphql'],
    microservices: ['microservices', 'micro services'],
    docker: ['docker'],
    aws: ['aws', 'amazon web services'],
    gcp: ['gcp', 'google cloud'],
    azure: ['azure'],
    vue: ['vue', 'vue.js', 'vuejs'],
    'next.js': ['next.js', 'nextjs'],
    'express.js': ['express.js', 'expressjs', 'express'],
    'spring boot': ['spring boot', 'spring'],
    'c#': ['c#', 'c sharp'],
    '.net': ['.net', 'dotnet', 'asp.net'],
    go: ['golang', 'go language'],
    rust: ['rust'],
    kotlin: ['kotlin'],
    swift: ['swift'],
    flutter: ['flutter'],
    kubernetes: ['kubernetes', 'k8s'],
    'ci/cd': ['ci/cd', 'continuous integration', 'jenkins'],
    terraform: ['terraform'],
    linux: ['linux'],
    nestjs: ['nestjs', 'nest.js'],
    kafka: ['kafka'],
    elasticsearch: ['elasticsearch'],
    jest: ['jest'],
    cypress: ['cypress'],
    playwright: ['playwright'],
    selenium: ['selenium']
  };

  const PRIMARY_STACK_SKILLS = [
    'javascript', 'typescript', 'angular', 'react', 'react native', 'vue',
    'next.js', 'node.js', 'nestjs', 'express.js',
    'python', 'django', 'flask',
    'java', 'spring boot', 'php', 'laravel', 'ruby',
    'c#', '.net', 'go', 'rust', 'kotlin', 'swift', 'flutter'
  ];

  const CITY_ALIASES = {
    uae: ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah', 'al ain'],
    'united arab emirates': ['uae', 'united arab emirates', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah', 'al ain'],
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

  const ROLE_FAMILIES = {
    software: ['software', 'developer', 'engineer', 'full stack', 'fullstack', 'backend', 'frontend', 'web', 'programmer', 'sde'],
    testing: ['tester', 'testing', 'qa', 'quality assurance', 'automation test', 'sdet'],
    data: ['data', 'analyst', 'analytics', 'scientist', 'ml', 'machine learning', 'bi'],
    design: ['design', 'designer', 'ui', 'ux', 'figma'],
    devops: ['devops', 'sre', 'cloud', 'site reliability', 'infrastructure', 'platform'],
    mobile: ['mobile', 'android', 'ios', 'flutter', 'react native'],
    product: ['product manager', 'product owner', 'scrum', 'project manager']
  };

  const norm = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const readText = el => String(el?.innerText ?? el?.textContent ?? '').trim();
  const words = value => ' ' + norm(value).replace(/[^a-z0-9+#.]+/g, ' ').trim() + ' ';
  const contains = (text, term) => words(text).includes(words(term));
  const visible = el => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  function canonical(skill) {
    const value = norm(skill);
    return Object.keys(aliases).find(key => key === value || aliases[key].some(alias => alias === value)) || value;
  }

  function skillTerms(key) {
    return aliases[key] || [key];
  }

  function scoreDetails(text, profileSkills) {
    if (!norm(text)) return { score: 0, missingSkills: [], matchedSkills: [] };
    const ownedList = (profileSkills || []).map(canonical).filter(Boolean);
    const owned = new Set(ownedList);

    const requiredKeys = new Set(
      Object.keys(aliases).filter(key => aliases[key].some(term => contains(text, term)))
    );
    // Also detect custom profile skills not present in the built-in alias table.
    for (const key of owned) {
      if (skillTerms(key).some(term => contains(text, term))) requiredKeys.add(key);
    }

    const required = [...requiredKeys];
    if (!required.length) {
      return { score: owned.size ? 0 : 50, missingSkills: [], matchedSkills: [] };
    }
    const matchedSkills = required.filter(key => owned.has(key));
    const missingSkills = required.filter(key => !owned.has(key));
    const score = Math.round((100 * matchedSkills.length) / required.length);
    return { score, missingSkills, matchedSkills };
  }

  function score(text, profileSkills) {
    return scoreDetails(text, profileSkills).score;
  }

  function jobText(selectors) {
    for (const selector of selectors) {
      const text = readText(document.querySelector(selector));
      if (text.length >= 80) return text.slice(0, 60000);
    }
    const main = readText(document.querySelector('main'));
    if (main.length >= 80) return main.slice(0, 60000);
    const body = readText(document.body);
    return body.length >= 80 ? body.slice(0, 60000) : '';
  }

  function cityMatches(place, city) {
    const target = norm(city);
    if (!target) return false;
    const candidates = CITY_ALIASES[target] || [target];
    return candidates.some(name => contains(place, name) || place.includes(name));
  }

  function parseExperienceYears(text) {
    const clean = String(text || '');
    const match = clean.match(/\b(?:minimum(?:\s+of)?|at\s+least|min\.?|requires?)\s*(\d{1,2})\+?\s*(?:years?|yrs?)\b/i)
      || clean.match(/\b(\d{1,2})\s*(?:to|-|–)\s*\d{1,2}\s*(?:years?|yrs?)\b/i)
      || clean.match(/\b(\d{1,2})\+\s*(?:years?|yrs?)\b/i);
    return match ? Number(match[1]) : 0;
  }

  function parseLpaValues(text) {
    const values = [];
    const raw = String(text || '');
    for (const m of raw.matchAll(/(\d+(?:\.\d+)?)\s*(?:(?:-|to|–)\s*(\d+(?:\.\d+)?)\s*)?(?:lpa|lakhs?(?:\s*(?:per\s*)?(?:annum|year|p\.?a\.?))?|lakh\/yr)\b/ig)) {
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : null;
      if (Number.isFinite(a) && a > 0 && a < 200) values.push(a);
      if (Number.isFinite(b) && b > 0 && b < 200) values.push(b);
    }
    for (const m of raw.matchAll(/₹\s*([\d,]{6,})\s*(?:(?:-|to|–)\s*₹?\s*([\d,]{6,}))?(?:\s*(?:p\.?a\.?|per\s*annum|\/\s*year|a\s*year))?/ig)) {
      const a = Number(m[1].replace(/,/g, '')) / 100000;
      const b = m[2] ? Number(m[2].replace(/,/g, '')) / 100000 : null;
      if (Number.isFinite(a) && a >= 1 && a < 200) values.push(a);
      if (Number.isFinite(b) && b >= 1 && b < 200) values.push(b);
    }
    return values;
  }

  const COMPANY_SUFFIX_RE = /\b(?:it\s+systems|systems|technologies|technology|tech|solutions|services|consulting|consultancy|software|infotech|private|pvt|limited|ltd|llp|inc|llc|corp|corporation|india|global|labs|digital|group|enterprises|studio|studios|network|networks)\b/g;
  const FREE_MAIL_DOMAINS = /(?:^|\.)(?:gmail\.com|yahoo\.(?:com|co\.in)|outlook\.com|hotmail\.com|live\.com|icloud\.com|proton\.me|protonmail\.com|naukri\.com|indeed\.com|shine\.com|hirist\.com|linkedin\.com)$/i;

  function normEntity(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function companyVariants(raw) {
    const base = normEntity(raw);
    if (!base) return [];
    const stripped = base.replace(COMPANY_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
    const out = [base];
    if (stripped && stripped !== base && stripped.replace(/\s+/g, '').length >= 4) {
      out.push(stripped);
    }
    return out;
  }

  function extractBusinessEmailDomains(text) {
    const matches = String(text || '').match(/[a-zA-Z0-9._%+\-]+@([a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/g) || [];
    const domains = [];
    for (const m of matches) {
      const domain = (m.split('@')[1] || '').toLowerCase().trim();
      if (domain && !FREE_MAIL_DOMAINS.test(domain)) domains.push(domain);
    }
    return [...new Set(domains)];
  }

  function findAvoidedCompany(candidates, avoidCompanies = [], extraText = '') {
    const list = (Array.isArray(avoidCompanies) ? avoidCompanies : [])
      .map(entry => String(entry || '').trim())
      .filter(Boolean);
    if (!list.length) return '';
    const primary = (Array.isArray(candidates) ? candidates : [candidates])
      .map(v => String(v || '').trim())
      .filter(Boolean);
    const emailDomains = extractBusinessEmailDomains(extraText);
    const values = primary.length
      ? [...primary, ...emailDomains]
      : [...emailDomains, String(extraText || '').slice(0, 260)].filter(Boolean);

    for (const rawAvoid of list) {
      const variants = companyVariants(rawAvoid);
      for (const avoid of variants) {
        const compactAvoid = avoid.replace(/\s+/g, '');
        if (compactAvoid.length < 2) continue;
        const escaped = avoid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundary = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
        for (const value of values) {
          const comp = normEntity(value);
          if (!comp) continue;
          if (boundary.test(comp)) return rawAvoid;
          if (compactAvoid.length >= 4 && comp.replace(/\s+/g, '').includes(compactAvoid)) {
            return rawAvoid;
          }
        }
      }
    }
    return '';
  }

  function postingAgeDays(description = '') {
    const parseAge = value => {
      const raw = String(value || '').trim();
      if (!raw) return null;
      const relative = raw.toLowerCase().match(/\b(today|just now|yesterday|\d+\s*(?:minutes?|mins?|hours?|hrs?|days?|d|weeks?|wks?|months?|mos?|years?|yrs?)\s*ago)\b/i);
      if (relative) {
        const phrase = relative[1].toLowerCase();
        if (phrase === 'today' || phrase === 'just now') return 0;
        if (phrase === 'yesterday') return 1;
        const amount = Number(phrase.match(/\d+/)?.[0] || 0);
        if (/minute|min\b|hour|hr\b/.test(phrase)) return 0;
        if (/week|wk/.test(phrase)) return amount * 7;
        if (/month|mo\b/.test(phrase)) return amount * 30;
        if (/year|yr\b/.test(phrase)) return amount * 365;
        return amount;
      }
      const date = new Date(raw);
      if (Number.isNaN(date.getTime())) return null;
      return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
    };

    const fromJobPosting = node => {
      if (!node || typeof node !== 'object') return null;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (types.some(type => String(type || '').toLowerCase().includes('jobposting')) && node.datePosted) {
        return parseAge(node.datePosted);
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            const found = fromJobPosting(item);
            if (found !== null) return found;
          }
        } else if (value && typeof value === 'object') {
          const found = fromJobPosting(value);
          if (found !== null) return found;
        }
      }
      return null;
    };

    try {
      for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const age = fromJobPosting(JSON.parse(script.textContent || 'null'));
          if (age !== null) return age;
        } catch {}
      }
      for (const el of document.querySelectorAll('[itemprop="datePosted"], [data-testid*="posted" i], [aria-label*="posted" i], [class*="posted" i], [class*="date-posted" i]')) {
        const value = el.getAttribute('datetime') || el.getAttribute('content') || el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent;
        const age = parseAge(value);
        if (age !== null) return age;
      }
    } catch {}

    const pageText = String(description || '').slice(0, 5000) + ' ' + (typeof document !== 'undefined' ? (document.body?.innerText || '').slice(0, 7000) : '');
    const labelled = pageText.match(/(?:posted|published|reposted|date\s+posted)\s*(?:on|at|:)?\s*(today|just now|yesterday|\d+\s*(?:minutes?|mins?|hours?|hrs?|days?|d|weeks?|wks?|months?|mos?|years?|yrs?)\s*ago|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2},?\s+\d{4})/i);
    return labelled ? parseAge(labelled[1]) : null;
  }

  function formatPostingAge(days) {
    if (days === 0) return 'today';
    if (days >= 365) { const years = Math.floor(days / 365); return years + (years === 1 ? ' year ago' : ' years ago'); }
    if (days >= 30) { const months = Math.floor(days / 30); return months + (months === 1 ? ' month ago' : ' months ago'); }
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  function jobFitsProfile({ title = '', company = '', location = '', text = '', expText = '', salaryText = '' }, settings = {}) {
    const postingLimit = Number(settings.postedWithinDays) || 0;
    const postingWindow = postingLimit === -1
      ? 'today'
      : 'the last ' + postingLimit + (postingLimit === 1 ? ' day' : ' days');
    if (postingLimit !== 0) {
      const ageDays = postingAgeDays(text);
      if (ageDays === null) {
        return { ok: false, reason: 'Posting date could not be verified; this profile accepts only jobs posted within ' + postingWindow, missingSkills: [] };
      }
      if (postingLimit === -1 ? ageDays > 0 : ageDays > postingLimit) {
        return { ok: false, reason: 'Posted ' + formatPostingAge(ageDays) + '; this profile accepts only jobs posted within ' + postingWindow, missingSkills: [] };
      }
    }
    const role = norm(settings.role || '');
    const titleLower = norm(title);
    const headerContext = norm(`${title} ${text.slice(0, 900)}`);
    const { missingSkills } = scoreDetails(text, settings.skills || []);

    const avoided = findAvoidedCompany(company, settings.avoidCompanies, text);
    if (avoided) {
      return { ok: false, reason: `Avoided company "${avoided}"`, missingSkills };
    }

    // 1. Role / QA / unrelated-discipline check (always check against TITLE, never description prose)
    const jobIsTesting = /\b(test|testing|tester|qa|quality assurance|sdet)\b/i.test(titleLower);
    const profileTargetsTesting = /\b(test|testing|tester|qa|quality assurance|sdet)\b/i.test(role);
    if (jobIsTesting && !profileTargetsTesting) {
      return { ok: false, reason: `Role mismatch: testing/QA job; profile targets ${settings.role || 'Software'}`, missingSkills };
    }
    const nonTechTitle = /\b(graphic\s*design\w*|visual\s*design\w*|illustrator|video\s*editor|animator|content\s*writer|copywriter|hr\b|human\s*resource|recruiter|talent\s*acquisition|sales\s*executive|business\s*development|telecaller|bpo|accountant|chartered\s*accountant)\b/i;
    if (nonTechTitle.test(titleLower) && role && !nonTechTitle.test(role)) {
      return { ok: false, reason: `Role mismatch: "${title}" does not match ${settings.role}`, missingSkills };
    }
    if (role) {
      const roleWords = (role.match(/[a-z0-9+#.]+/g) || []).filter(w => w.length >= 2 && !['and', 'the', 'for', 'with'].includes(w));
      const familyKey = Object.keys(ROLE_FAMILIES).find(k => ROLE_FAMILIES[k].some(term => role.includes(term)));
      const familyMatch = familyKey ? ROLE_FAMILIES[familyKey].some(term => titleLower.includes(term)) : false;
      const directWordMatch = roleWords.some(w => titleLower.includes(w));
      const nonSoftwareRoleNoun = /\b(manager|director|vp|vice president|head|support|admin|administrator|sales|marketing|recruiter|hr|accountant|designer|writer|editor)\b/i.test(titleLower);
      const titleSkillMatch = familyKey === 'software' && !nonSoftwareRoleNoun && (
        (settings.skills || []).some(skill => {
          const key = canonical(skill);
          return skillTerms(key).some(term => contains(titleLower, term)) || contains(titleLower, skill);
        })
      );
      if ((familyKey || roleWords.length) && !familyMatch && !directWordMatch && !titleSkillMatch) {
        return { ok: false, reason: `Role mismatch: "${title}" does not match ${settings.role}`, missingSkills };
      }
    }

    // 2. Skills overlap & required unowned primary-stack check
    const skills = settings.skills || [];
    if (skills.length) {
      const owned = new Set(skills.map(canonical).filter(Boolean));
      const missingTitlePrimary = PRIMARY_STACK_SKILLS.filter(key =>
        !owned.has(key) && skillTerms(key).some(term => contains(titleLower, term))
      );
      if (missingTitlePrimary.length) {
        return {
          ok: false,
          reason: `Skills mismatch: title requires ${missingTitlePrimary.join(', ')} (not in profile skills)`,
          missingSkills
        };
      }

      const rawLower = norm(text);
      const missingRequiredPrimary = PRIMARY_STACK_SKILLS.filter(key => {
        if (owned.has(key)) return false;
        return skillTerms(key).some(term => {
          const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const reqRe = new RegExp(`(?:looking for|hiring|seeking|must have|required|mandatory|hands[- ]on|experience (?:in|with)|proficient in|expertise in)[^.\\n;]{0,50}(?:^|[^a-z0-9+#])${escaped}(?:$|[^a-z0-9+#])`, 'i');
          const m = rawLower.match(reqRe);
          if (!m) return false;
          return !/\b(?:nice to have|good to have|preferred|plus|bonus|optional|or)\b/i.test(m[0]);
        });
      });
      if (missingRequiredPrimary.length) {
        return {
          ok: false,
          reason: `Skills mismatch: job requires ${missingRequiredPrimary.join(', ')} (not in profile skills)`,
          missingSkills
        };
      }

      const anySkillHit = skills.some(skill => {
        const key = canonical(skill);
        return skillTerms(key).some(term => contains(text, term)) || contains(text, skill);
      });
      if (!anySkillHit) {
        return { ok: false, reason: 'Skills mismatch: no profile skills found in job description', missingSkills };
      }
    }

    // 3. Cities / location check
    const cities = (settings.cities?.length ? settings.cities : [settings.targetCountry || 'India']).map(norm).filter(Boolean);
    const place = norm(location);
    if (cities.length) {
      const remoteWanted = cities.some(c => /remote|work from home|wfh|anywhere/.test(c));
      const isRemoteJob = /\b(remote|work from home|wfh|anywhere)\b/i.test(place);
      const isRemoteIndia = (settings.targetCountry || 'India') === 'India' && isRemoteJob && !/\b(united states|usa|us only|uk only|europe only|canada only)\b/i.test(`${place} ${text.slice(0, 600)}`);
      if (place) {
        const matchedCity = cities.some(c => cityMatches(place, c));
        if (!matchedCity && !(isRemoteJob && (remoteWanted || isRemoteIndia))) {
          return { ok: false, reason: `Location "${location}" is outside ${(settings.cities?.length ? settings.cities : [settings.targetCountry || 'India']).join(', ')}`, missingSkills };
        }
      } else {
        const headerCityHit = cities.some(c => cityMatches(headerContext, c));
        const headerRemoteHit = /\b(remote|work from home|wfh)\b/i.test(headerContext);
        if (!headerCityHit && !headerRemoteHit) {
          return { ok: false, reason: 'Job location could not be verified against profile cities', missingSkills };
        }
      }
    }

    const targetCountry = settings.targetCountry || 'India';
    if (targetCountry !== 'India' && !cityMatches(place || headerContext, targetCountry)) {
      return { ok: false, reason: `Job location does not confirm ${targetCountry}`, missingSkills };
    }

    // Explicit sponsorship is required for overseas matches only when this profile opts in.
    if (settings.requireVisaSponsorship) {
      const indianLocation = /\b(india|chennai|bangalore|bengaluru|mumbai|hyderabad|pune|delhi|new delhi|kolkata|noida|gurgaon|gurugram|kochi|coimbatore|ahmedabad|jaipur|chandigarh|indore|bhopal|nagpur|mysore|mysuru|surat|goa|visakhapatnam|vizag|vijayawada|thiruvananthapuram|trivandrum|madurai|trichy|tiruchirappalli|salem|vadodara|lucknow|kanpur|patna|bhubaneswar|mangalore|mangaluru|nashik|aurangabad|rajkot|jodhpur|udaipur|guwahati)\b/i;
      const overseasCities = cities.filter(c => !indianLocation.test(c) && !/\b(remote|work from home|wfh|anywhere)\b/i.test(c));
      const overseasMatch = overseasCities.some(c => cityMatches(place || headerContext, c));
      if (overseasMatch && !indianLocation.test(place)) {
        const details = `${title} ${text}`;
        const denied = /\b(no visa sponsorship|visa sponsorship (?:is )?not available|cannot sponsor|unable to sponsor|do not sponsor|without sponsorship|must (?:already )?have (?:valid )?work authori[sz]ation)\b/i.test(details);
        const supported = /\b(visa sponsorship (?:available|provided|offered)|visa support (?:available|provided|offered)|(?:will|can) sponsor (?:a )?(?:work )?visa|(?:work|employment) visa (?:provided|sponsored)|work permit (?:sponsorship|provided)|visa and relocation support|sponsorship available)\b/i.test(details);
        if (denied || !supported) return { ok: false, reason: denied ? 'Visa sponsorship explicitly unavailable' : 'Visa sponsorship not confirmed for overseas role', missingSkills };
      }
    }

    // 4. Experience check
    const candidateYears = Number(settings.experienceYears || 0);
    if (candidateYears > 0) {
      const requiredYears = parseExperienceYears([expText, title, text.slice(0, 6000)].filter(Boolean).join(' '));
      if (requiredYears > candidateYears) {
        return { ok: false, reason: `Experience requires ${requiredYears}+ years; profile has ${candidateYears} years`, missingSkills };
      }
    }

    // 5. Salary check
    const salaryMin = Number(settings.salaryMinLpa || 0);
    const salaryMax = Number(settings.salaryMaxLpa || 0);
    if (salaryMin || salaryMax) {
      const lpaValues = parseLpaValues([salaryText, text.slice(0, 6000)].filter(Boolean).join(' '));
      if (lpaValues.length) {
        const advertisedMin = Math.min(...lpaValues);
        const advertisedMax = Math.max(...lpaValues);
        if (salaryMin && advertisedMax < salaryMin) {
          return { ok: false, reason: `Salary (${advertisedMax} LPA) is below ${salaryMin} LPA minimum`, missingSkills };
        }
        if (salaryMax && advertisedMin > salaryMax) {
          return { ok: false, reason: `Salary (${advertisedMin} LPA) is above ${salaryMax} LPA maximum`, missingSkills };
        }
      }
    }

    return { ok: true, reason: '', missingSkills };
  }

  function findExternalApplyControl(portalDomain) {
    const explicit = /apply\s+(?:on|via)\s+(?:the\s+)?(?:(?:company|employer)\s+)?site|company\s+website|external\s+application|apply\s+externally/i;
    const controls = [...document.querySelectorAll('a, button, [role="button"]')].filter(el => visible(el) && !el.disabled);

    for (const el of controls) {
      const label = norm(el.innerText || el.textContent || el.getAttribute('aria-label'));
      if (!label || !/apply/i.test(label) || label.length > 80) continue;
      if (/easy apply|apply with indeed/i.test(label)) continue;

      const href = el.href || el.getAttribute('data-href') || el.closest('a')?.href || el.querySelector('a')?.href || '';
      if (href) {
        try {
          const target = new URL(href, window.location.href);
          const host = target.hostname.toLowerCase();
          const isPortal = host === portalDomain || host.endsWith('.' + portalDomain);
          if (/^https?:$/.test(target.protocol) && !isPortal) {
            return { element: el, url: target.href, redirectUrl: target.href, clickRequired: false };
          }
          // Portal redirect endpoints (e.g., Indeed /applystart or /rc/clk, LinkedIn /redir/) on Apply controls
          if (isPortal && (/\/applystart/i.test(target.pathname) || /\/rc\/clk/i.test(target.pathname) || /\/redir\//i.test(target.pathname))) {
            return { element: el, url: window.location.href, redirectUrl: target.href, clickRequired: false };
          }
        } catch (_) {}
      }

      if (explicit.test(label)) {
        return { element: el, url: window.location.href, redirectUrl: '', clickRequired: true };
      }
    }
    return null;
  }

  function findApplyEmailRecipient(portal, descriptionText) {
    const applyLinks = [...document.querySelectorAll('a[href^="mailto:"]')].filter(link => {
      const context = readText(link) + ' ' + readText(link.closest('p, li, section, div')).slice(0, 300);
      return /apply|application|send\s+(?:your\s+)?(?:resume|cv)|email\s+(?:your\s+)?(?:resume|cv)/i.test(context);
    });
    if (applyLinks.length) {
      try {
        const recipient = new URL(applyLinks[0].href).pathname.trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) return recipient;
      } catch (_) {}
    }

    // Also match explicit plain-text instructions in the job description (excluding portal/support emails).
    const lines = String(descriptionText || '').split(/(?:\n|[!?;]+|\.(?=\s|$))/);
    const intent = /(?:apply|send\s+(?:your\s+)?(?:resume|cv)|email\s+(?:your\s+)?(?:resume|cv)|share\s+(?:your\s+)?(?:resume|cv)|drop\s+(?:your\s+)?(?:resume|cv))/i;
    const blockedLocal = /^(?:noreply|no-reply|donotreply|support|privacy|abuse|grievance|help|feedback)$/i;
    const blockedDomain = /(?:naukri|shine|hirist|linkedin|indeed)\./i;
    for (const line of lines) {
      if (!intent.test(line)) continue;
      const emailMatch = line.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
      if (!emailMatch) continue;
      const candidate = emailMatch[0].trim();
      const [local, domain] = candidate.split('@');
      if (blockedLocal.test(local) || blockedDomain.test(domain)) continue;
      return candidate;
    }
    return '';
  }

  function cleanEmailTitle(rawTitle, rawLocation) {
    let clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    clean = clean.replace(/\s*[-–|]\s*job\s*post$/i, '').trim();
    const loc = String(rawLocation || '').replace(/\s+/g, ' ').trim();
    if (loc) {
      const escapedLoc = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      clean = clean.replace(new RegExp(`\\s*[-–|,]\\s*${escapedLoc}$`, 'i'), '').trim();
      const firstCity = loc.split(',')[0].trim();
      if (firstCity.length >= 3) {
        const escapedCity = firstCity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        clean = clean.replace(new RegExp(`\\s*[-–|,]\\s*${escapedCity}(?:\\s*,\\s*[A-Za-z\\s]+)?$`, 'i'), '').trim();
      }
    }
    clean = clean.replace(/\s*[-–|,]\s*(?:chennai|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|new delhi|noida|gurgaon|gurugram|coimbatore|kochi|kolkata|ahmedabad|jaipur|chandigarh|indore|india|remote|wfh)(?:\s*,\s*[A-Za-z\s]+)?$/i, '').trim();
    return clean || 'this role';
  }

  async function fillLocalAiFields(scope) {
    const controls = [...(scope || document).querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, select')];
    const fields = [];
    const elements = [];
    const sensitive = /email|phone|mobile|password|captcha|otp|verification|passport|national id|social security|visa|work authori[sz]ation|authorized to work|citizen|sponsor|gender|disability|race|ethnic|veteran|consent|privacy|terms|salary|compensation|ctc|date of birth|birth date|address|\bname\b/i;
    for (const el of controls) {
      if (!visible(el) || el.disabled || ['checkbox', 'radio', 'password', 'email', 'tel', 'date', 'file', 'hidden'].includes(el.type)) continue;
      if (String(el.value || '').trim() && !(el.tagName === 'SELECT' && el.selectedIndex <= 0)) continue;
      if (!['SELECT', 'TEXTAREA'].includes(el.tagName) && !['text', 'number', 'url'].includes(el.type)) continue;
      const group = el.closest('fieldset, .form-group, .field, [class*="question"], [role="group"]');
      const label = String(group?.querySelector('legend, label, [class*="label"], [class*="question"]')?.innerText || el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name || el.id || '').replace(/\s+/g, ' ').trim();
      if (!label || sensitive.test(label) || /@|\b\d{10,}\b/.test(label)) continue;
      const options = el.tagName === 'SELECT'
        ? [...el.options].filter(option => !option.disabled && option.value).map(option => String(option.textContent || '').trim()).filter(Boolean).slice(0, 20)
        : [];
      fields.push({ label: label.slice(0, 200), type: el.tagName === 'SELECT' ? 'select' : el.tagName.toLowerCase(), options });
      elements.push(el);
      if (fields.length >= 12) break;
    }
    if (!fields.length) return 0;

    const result = await new Promise(resolve => {
      chrome.runtime.sendMessage({ type: 'AI_FORM_SUGGEST', fields }, response => {
        resolve(chrome.runtime.lastError ? { ok: false } : response || { ok: false });
      });
    });
    if (!result?.ok) return 0;

    let count = 0;
    for (const suggestion of result.suggestions || []) {
      const index = Number(String(suggestion.id || '').replace(/^f/, ''));
      const el = elements[index];
      if (!Number.isInteger(index) || !el || el.disabled || (String(el.value || '').trim() && !(el.tagName === 'SELECT' && el.selectedIndex <= 0))) continue;
      const value = el.tagName === 'SELECT'
        ? [...el.options].find(candidate => !candidate.disabled && candidate.value && norm(candidate.textContent) === norm(suggestion.answer))?.value
        : String(suggestion.answer || '');
      if (!value) continue;
      const prototype = el.tagName === 'SELECT' ? HTMLSelectElement.prototype
        : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      count++;
    }
    return count;
  }

  async function maybeEmailDraft(portal, job) {
    const recipient = findApplyEmailRecipient(portal, job.description);
    if (!recipient) return false;
    const data = await chrome.storage.local.get([`settings_${portal}`]);
    const profile = data[`settings_${portal}`] || {};
    const cleanTitle = cleanEmailTitle(job.title, job.location);
    const description = String(job.description || '').replace(/\s+/g, ' ').trim();
    const matched = (profile.skills || []).filter(skill => contains(description, skill)).slice(0, 6);
    const name = String(profile.candidateName || '').trim();
    const responsibility = (description.match(/(?:key )?responsibilities\s*[:\-]?\s*(.{30,140})/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    const body = [
      'Hello,',
      '',
      `I am interested in the ${cleanTitle} role${job.company ? ` at ${job.company}` : ''}.`,
      responsibility ? `I am interested in the responsibilities described for this role, including ${responsibility}.` : '',
      matched.length
        ? `My profile includes ${matched.join(', ')}, which appear in the role requirements.`
        : 'I would welcome the opportunity to discuss how my background fits the responsibilities of this role.',
      'Please find my résumé attached for your review.',
      '',
      'Regards,',
      name,
      profile.candidatePhone || ''
    ].filter((line, index, all) => line || (index > 0 && all[index - 1])).join('\n');
    chrome.runtime.sendMessage({
      type: 'EMAIL_APPLY_DRAFT',
      portal,
      ...job,
      title: cleanTitle,
      recipient,
      subject: `Application for ${cleanTitle}`,
      body,
      url: location.href
    });
    return true;
  }

  async function alreadyTracked(portal, job) {
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'CHECK_DUPLICATE_JOB', portal, job });
    } catch (error) {
      result = { ok: false, reason: error?.message || 'duplicate check unavailable' };
    }
    if (result?.ok && !result.duplicate) return false;
    const reason = result?.reason || 'Could not confirm this job has not been handled';
    chrome.runtime.sendMessage({ type: 'LOG', portal, text: `${portal}: apply blocked — ${reason}` });
    chrome.runtime.sendMessage({ type: 'PAGE_DONE' });
    return true;
  }

  globalThis.CareerPilotMatch = {
    visible,
    norm,
    score,
    scoreDetails,
    jobText,
    findAvoidedCompany,
    jobFitsProfile,
    findExternalApplyControl,
    maybeEmailDraft,
    fillLocalAiFields,
    alreadyTracked
  };
})();
