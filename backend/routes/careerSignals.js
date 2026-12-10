const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const Application = require('../models/Application');
const CareerContact = require('../models/CareerContact');
const User = require('../models/User');
const WalkInPlan = require('../models/WalkInPlan');
const { isWalkInJob, normalizeRecruiterEmail } = require('../services/careerSignals');

const router = express.Router();

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function contactInput(body) {
  const type = String(body?.type || '').trim();
  const name = String(body?.name || '').trim().slice(0, 120);
  const company = String(body?.company || '').trim().slice(0, 120);
  const email = String(body?.email || '').trim().toLowerCase().slice(0, 254);
  const linkedInUrl = String(body?.linkedInUrl || '').trim().slice(0, 500);
  const notes = String(body?.notes || '').trim().slice(0, 1000);
  if (!['recruiter', 'referral'].includes(type)) return { error: 'Choose recruiter or referral' };
  if (!name && !email) return { error: 'Add a name or email address' };
  if (email && !normalizeRecruiterEmail(email)) return { error: 'Enter a valid email address' };
  if (linkedInUrl) {
    try {
      const url = new URL(linkedInUrl);
      if (url.protocol !== 'https:' || !['linkedin.com', 'www.linkedin.com'].includes(url.hostname.toLowerCase())) throw new Error('invalid');
    } catch (_) { return { error: 'Use an https://linkedin.com profile URL' }; }
  }
  return { type, name, company, email, linkedInUrl, notes };
}

router.get('/', auth, async (req, res) => {
  const [user, applications, plans, contacts] = await Promise.all([
    User.findById(req.user.id).select('settings.minMatch'),
    Application.find({ user: req.user.id, status: { $ne: 'skipped' } })
      .select('job portal matchScore recruiterEmail status profileId')
      .populate('job', 'title company location portal url description'),
    WalkInPlan.find({ user: req.user.id }).lean(),
    CareerContact.find({ user: req.user.id }).sort({ createdAt: -1 }).lean()
  ]);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const threshold = Number(user.settings?.minMatch ?? 75);
  const planByJob = new Map(plans.map(plan => [String(plan.job), plan]));
  const walkIns = applications
    .filter(app => app.job && Number(app.matchScore) >= threshold && isWalkInJob(app.job))
    .map(app => {
      const plan = planByJob.get(String(app.job._id));
      return {
        jobId: String(app.job._id), title: app.job.title || 'Walk-in opportunity',
        company: app.job.company || '', location: app.job.location || '',
        portal: app.portal || app.job.portal || '', url: app.job.url || '',
        matchScore: app.matchScore,
        plan: plan ? { status: plan.status, date: plan.date, venue: plan.venue } : null
      };
    });
  const recruiterByEmail = new Map();
  for (const app of applications) {
    const email = normalizeRecruiterEmail(app.recruiterEmail);
    if (!email || recruiterByEmail.has(email)) continue;
    recruiterByEmail.set(email, {
      email, company: app.job?.company || '', jobTitle: app.job?.title || '',
      portal: app.portal || '', source: 'recorded_application'
    });
  }
  res.json({ threshold, walkIns, recruiters: [...recruiterByEmail.values()], contacts });
});

router.post('/walk-ins/:jobId/plan', auth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.jobId)) return res.status(400).json({ error: 'Invalid job' });
  const status = String(req.body?.status || 'interested');
  const date = String(req.body?.date || '').trim();
  const venue = String(req.body?.venue || '').trim().slice(0, 300);
  if (!['interested', 'going', 'dismissed'].includes(status)) return res.status(400).json({ error: 'Invalid walk-in status' });
  if (date && !validDate(date)) return res.status(400).json({ error: 'Enter a valid date' });
  if (status === 'going' && !date) return res.status(400).json({ error: 'Add a verified date before marking Going' });
  const user = await User.findById(req.user.id).select('settings.minMatch');
  if (!user) return res.status(404).json({ error: 'User not found' });
  const app = await Application.findOne({
    user: req.user.id, job: req.params.jobId, status: { $ne: 'skipped' },
    matchScore: { $gte: Number(user.settings?.minMatch ?? 75) }
  }).populate('job', 'title description');
  if (!app || !isWalkInJob(app.job)) return res.status(404).json({ error: 'Matching walk-in not found in your recorded jobs' });
  const plan = await WalkInPlan.findOneAndUpdate(
    { user: req.user.id, job: app.job._id },
    { $set: { status, date, venue } },
    { upsert: true, new: true, runValidators: true }
  );
  res.json({ status: plan.status, date: plan.date, venue: plan.venue });
});

router.post('/contacts', auth, async (req, res) => {
  const input = contactInput(req.body);
  if (input.error) return res.status(400).json({ error: input.error });
  const contact = await CareerContact.create({ user: req.user.id, ...input });
  res.status(201).json(contact);
});

router.delete('/contacts/:id', auth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid contact' });
  const deleted = await CareerContact.findOneAndDelete({ _id: req.params.id, user: req.user.id });
  if (!deleted) return res.status(404).json({ error: 'Contact not found' });
  res.status(204).end();
});

module.exports = router;
