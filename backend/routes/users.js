const express = require('express');
const auth = require('../middleware/auth');
const User = require('../models/User');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const { resolveResumeFile } = require('../services/resumeResolver');
const router = express.Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const KNOWN_SKILLS = [
  'JavaScript','TypeScript','JS','TS','RxJS','HTML','CSS','React','Angular','Vue','Node.js','Express',
  'Python','Django','Flask','Java','Spring','Spring Boot','C#','.NET','Go','Rust','PHP','Laravel','Ruby','Rails',
  'SQL','PostgreSQL','MySQL','MongoDB','Redis','Docker','Kubernetes','AWS','GCP','Azure','Git','Linux',
  'Tailwind','Bootstrap','Redux','GraphQL','REST','Microservices','Kafka','RabbitMQ','Jenkins','CI/CD',
  'Terraform','Machine Learning','TensorFlow','PyTorch','Pandas','NumPy','Figma'
];
const INDIAN_CITIES = [
  'Bangalore','Bengaluru','Chennai','Mumbai','Delhi','Hyderabad','Pune','Kolkata','Ahmedabad',
  'Jaipur','Lucknow','Chandigarh','Indore','Bhopal','Nagpur','Coimbatore','Kochi','Mysore',
  'Surat','Vadodara','Noida','Gurgaon','Gurugram'
];
const ROLE_WORDS = [
  'developer','engineer','designer','analyst','manager','architect','consultant','specialist',
  'lead','intern','scientist','devops','sre','qa','tester','product','frontend','backend','fullstack','full stack','mobile'
];

function extractResumeFields(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let name = '';
  for (const l of lines) {
    if (l.length < 60 && !/[@\d{3,}|http]/.test(l) && /^[A-Z][a-zA-Z .'-]{2,}$/.test(l)) { name = l; break; }
  }
  const emailMatch = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = text.match(/(?:\+91[\s\-]?)?[6-9]\d{9}\b|\+?\d[\d\s\-().]{8,15}\d/);
  const role = lines.find(l => l.length < 80 && ROLE_WORDS.some(w => l.toLowerCase().includes(w))) || '';
  const lower = text.toLowerCase();
  const skills = KNOWN_SKILLS.filter(s => lower.includes(s.toLowerCase()));
  const cities = INDIAN_CITIES.filter(c => lower.includes(c.toLowerCase()));
  const expMatch = text.match(/\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience\b/i)
    || text.match(/\bexperience\s*[:\-]?\s*(\d{1,2})\+?\s*(?:years?|yrs?)\b/i);
  const experienceYears = expMatch ? Number(expMatch[1]) : 0;
  return {
    name,
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0].replace(/\s+/g, ' ').trim() : '',
    role: role.replace(/^[-•*]\s*/, ''),
    skills,
    cities,
    experienceYears
  };
}

function normalizeQuestion(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Parse resume and extract structured fields (no auth required — also used at registration)
router.post('/parse-resume', upload.single('resume'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    let text = '';
    if (req.file.mimetype === 'application/pdf') {
      const data = await pdfParse(req.file.buffer);
      text = data.text;
    } else {
      text = req.file.buffer.toString('utf8');
    }
    const extracted = extractResumeFields(text);
    res.json({ ...extracted, rawText: text.slice(0, 8000) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/me', auth, async (req, res) => {
  const u = await User.findById(req.user.id);
  // ── auto-migrate legacy single-role fields → jobProfiles ──
  if ((!u.jobProfiles || u.jobProfiles.length === 0) && (u.role || (u.skills && u.skills.length))) {
    u.jobProfiles.push({
      label: 'Primary Profile',
      role: u.role || '',
      skills: u.skills || [],
      cities: u.cities || [],
      isActive: true
    });
    await u.save();
  }
  const out = u.toObject();
  delete out.passwordHash;
  delete out.gmailRefreshToken;
  delete out.gmailTokenEnc;
  delete out.gmailOAuthStateHash;
  delete out.gmailOAuthStateExpiresAt;
  delete out.openaiKeyEnc;
  res.json(out);
});

router.patch('/me', auth, async (req, res) => {
  const allowed = ['name', 'phone', 'role', 'skills', 'cities', 'avoidCompanies', 'jobProfiles', 'portals', 'settings'];
  const changes = Object.fromEntries(allowed.filter(key => Object.hasOwn(req.body || {}, key)).map(key => [key, req.body[key]]));
  const u = await User.findByIdAndUpdate(req.user.id, { $set: changes }, { new: true }).select('-passwordHash');
  res.json(u);
});

// Questions that stopped an automated application. Answers are saved on the
// profile and passed to later automation runs for matching questions.
router.get('/me/application-questions', auth, async (req, res) => {
  const u = await User.findById(req.user.id).select('applicationQuestions');
  const questions = (u?.applicationQuestions || []).sort((a, b) =>
    Number(!a.answer) - Number(!b.answer) || new Date(b.lastSeenAt) - new Date(a.lastSeenAt)
  );
  res.json(questions);
});

router.post('/me/application-questions', auth, async (req, res) => {
  const items = Array.isArray(req.body?.questions) ? req.body.questions : [req.body];
  const u = await User.findById(req.user.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  let saved = 0;
  for (const item of items.slice(0, 25)) {
    const question = String(item?.question || '').trim();
    const normalizedQuestion = normalizeQuestion(question);
    if (!normalizedQuestion) continue;
    const options = Array.isArray(item?.options) ? item.options.map(String).filter(Boolean).slice(0, 40) : [];
    const data = {
      question,
      options,
      portal: String(item?.portal || ''),
      jobTitle: String(item?.jobTitle || ''),
      jobUrl: String(item?.jobUrl || ''),
      lastSeenAt: new Date()
    };
    const existing = u.applicationQuestions.find(q => q.normalizedQuestion === normalizedQuestion);
    if (existing) Object.assign(existing, data);
    else u.applicationQuestions.push({ normalizedQuestion, ...data });
    saved++;
  }
  await u.save();
  res.json({ saved, questions: u.applicationQuestions });
});

router.patch('/me/application-questions/:questionId', auth, async (req, res) => {
  const answer = typeof req.body.answer === 'string' ? req.body.answer.trim() : '';
  const u = await User.findById(req.user.id);
  const question = u?.applicationQuestions.id(req.params.questionId);
  if (!question) return res.status(404).json({ error: 'Question not found' });
  question.answer = answer;
  question.answeredAt = answer ? new Date() : undefined;
  await u.save();
  res.json(question);
});

// ── Job Profiles ──

// Add a new job profile
router.post('/me/job-profiles', auth, async (req, res) => {
  const { label, role, skills, cities, experienceYears, postedWithinDays, salaryMinLpa, salaryMaxLpa } = req.body;
  const u = await User.findById(req.user.id);
  const isFirst = u.jobProfiles.length === 0;
  u.jobProfiles.push({
    label: label || 'New Profile',
    role: role || '',
    skills: skills || [],
    cities: cities || [],
    experienceYears: Number(experienceYears || 0),
    postedWithinDays: [-1, 0, 3, 7, 14, 30].includes(Number(postedWithinDays)) ? Number(postedWithinDays) : 0,
    salaryMinLpa: Number(salaryMinLpa || 0),
    salaryMaxLpa: Number(salaryMaxLpa || 0),
    requireVisaSponsorship: !!req.body.requireVisaSponsorship,
    targetCountry: req.body.targetCountry || 'India',
    isActive: isFirst
  });
  if (isFirst) { u.role = role || ''; u.skills = skills || []; u.cities = cities || []; }
  await u.save();
  res.json(u.jobProfiles);
});

// Update a job profile
router.patch('/me/job-profiles/:profileId', auth, async (req, res) => {
  const u = await User.findById(req.user.id);
  const prof = u.jobProfiles.id(req.params.profileId);
  if (!prof) return res.status(404).json({ error: 'Not found' });
  const { label, role, skills, cities, targetCountry, experienceYears, postedWithinDays, salaryMinLpa, salaryMaxLpa, requireVisaSponsorship, isActive } = req.body;
  if (label !== undefined) prof.label = label;
  if (role !== undefined) prof.role = role;
  if (skills !== undefined) prof.skills = skills;
  if (cities !== undefined) prof.cities = cities;
  if (targetCountry !== undefined) prof.targetCountry = targetCountry;
  if (experienceYears !== undefined) prof.experienceYears = Number(experienceYears) || 0;
  if (postedWithinDays !== undefined) {
    const days = Number(postedWithinDays);
    if (![-1, 0, 3, 7, 14, 30].includes(days)) return res.status(400).json({ error: 'Posting age must be today, any time, or 3, 7, 14, or 30 days' });
    prof.postedWithinDays = days;
  }
  if (salaryMinLpa !== undefined) prof.salaryMinLpa = Number(salaryMinLpa) || 0;
  if (salaryMaxLpa !== undefined) prof.salaryMaxLpa = Number(salaryMaxLpa) || 0;
  if (requireVisaSponsorship !== undefined) prof.requireVisaSponsorship = !!requireVisaSponsorship;
  // setting active — deactivate others
  if (isActive) {
    u.jobProfiles.forEach(p => { p.isActive = p._id.toString() === req.params.profileId; });
    u.role = prof.role; u.skills = prof.skills; u.cities = prof.cities;
  }
  await u.save();
  res.json(u.jobProfiles);
});

// A résumé belongs to the selected job profile. Its extracted role, skills and
// cities populate that profile so searches are tailored to this specific CV.
router.post('/me/job-profiles/:profileId/resume', auth, upload.single('resume'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const u = await User.findById(req.user.id);
    const profile = u?.jobProfiles.id(req.params.profileId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });

    const text = req.file.mimetype === 'application/pdf'
      ? (await pdfParse(req.file.buffer)).text
      : req.file.buffer.toString('utf8');
    const extracted = extractResumeFields(text);
    const role = extracted.role || profile.role || '';

    const path = require('path');
    const fs = require('fs');
    const ext = req.file.mimetype === 'application/pdf' ? '.pdf' : '.txt';
    const storedName = `${req.user.id}-${profile._id}${ext}`;
    const uploadDir = path.join(__dirname, '..', 'uploads', 'resumes');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, storedName), req.file.buffer);

    profile.resumeText = text;
    profile.resumeFile = { originalName: req.file.originalname, storedName, mimetype: req.file.mimetype, size: req.file.size, uploadedAt: new Date() };
    profile.role = role;
    profile.skills = extracted.skills;
    profile.cities = extracted.cities;
    if (!profile.experienceYears && extracted.experienceYears) profile.experienceYears = extracted.experienceYears;
    if (!u.phone && extracted.phone) u.phone = extracted.phone;
    if (profile.isActive) { u.role = role; u.skills = extracted.skills; u.cities = extracted.cities; }
    await u.save();
    res.json(profile);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Delete a job profile
router.delete('/me/job-profiles/:profileId', auth, async (req, res) => {
  const u = await User.findById(req.user.id);
  u.jobProfiles = u.jobProfiles.filter(p => p._id.toString() !== req.params.profileId);
  // if deleted was active, activate first remaining
  if (!u.jobProfiles.some(p => p.isActive) && u.jobProfiles.length) {
    u.jobProfiles[0].isActive = true;
    u.role = u.jobProfiles[0].role; u.skills = u.jobProfiles[0].skills; u.cities = u.jobProfiles[0].cities;
  }
  await u.save();
  res.json(u.jobProfiles);
});

// Save resume text after upload (authenticated) — also stores the file on disk
router.post('/me/resume', auth, upload.single('resume'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file' });

    // Extract text
    let text = '';
    if (req.file.mimetype === 'application/pdf') {
      const data = await pdfParse(req.file.buffer);
      text = data.text;
    } else {
      text = req.file.buffer.toString('utf8');
    }
    const extracted = extractResumeFields(text);

    // Save file to disk: uploads/resumes/<userId>.<ext>
    const path = require('path');
    const fs = require('fs');
    const ext = req.file.mimetype === 'application/pdf' ? '.pdf' : '.txt';
    const storedName = req.user.id + ext;
    const uploadDir = path.join(__dirname, '..', 'uploads', 'resumes');
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, storedName), req.file.buffer);

    const updateFields = {
      resumeText: text,
      resumeFile: {
        originalName: req.file.originalname,
        storedName,
        mimetype: req.file.mimetype,
        size: req.file.size,
        uploadedAt: new Date()
      }
    };
    const existingUser = await User.findById(req.user.id).select('phone');
    if (!existingUser?.phone && extracted.phone) updateFields.phone = extracted.phone;

    const u = await User.findByIdAndUpdate(req.user.id, updateFields, { new: true }).select('-passwordHash');

    // Keep the active profile in sync when the main résumé page is used.
    const profile = u.jobProfiles.find(item => item.isActive) || u.jobProfiles[0];
    if (profile) {
      profile.role = extracted.role || profile.role || '';
      profile.skills = extracted.skills;
      profile.cities = extracted.cities;
      if (!profile.experienceYears && extracted.experienceYears) profile.experienceYears = extracted.experienceYears;
      profile.resumeText = text;
      profile.resumeFile = u.resumeFile;
      if (profile.isActive) { u.role = profile.role; u.skills = profile.skills; u.cities = profile.cities; }
      await u.save();
    }

    res.json({ ok: true, length: text.length, resumeFile: u.resumeFile });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Download resume file (supports optional ?profileId= and active-profile fallback)
router.get('/me/resume/download', auth, async (req, res) => {
  const u = await User.findById(req.user.id).select('resumeFile jobProfiles');
  const resolved = resolveResumeFile(u, req.query.profileId);
  if (!resolved) return res.status(404).json({ error: 'No resume uploaded' });
  res.setHeader('Content-Disposition', `attachment; filename="${resolved.resumeFile.originalName}"`);
  res.setHeader('Content-Type', resolved.resumeFile.mimetype);
  res.sendFile(resolved.filePath);
});

// Preview resume inline in browser
router.get('/me/resume/preview', auth, async (req, res) => {
  const u = await User.findById(req.user.id).select('resumeFile jobProfiles');
  const resolved = resolveResumeFile(u, req.query.profileId);
  if (!resolved) return res.status(404).json({ error: 'No resume uploaded' });
  res.setHeader('Content-Disposition', `inline; filename="${resolved.resumeFile.originalName}"`);
  res.setHeader('Content-Type', resolved.resumeFile.mimetype);
  res.sendFile(resolved.filePath);
});

module.exports = router;
