const express = require('express');
const auth = require('../middleware/auth');
const Application = require('../models/Application');
const Job = require('../models/Job');
const ExcludedJob = require('../models/ExcludedJob');
const router = express.Router();

function canonicalJobUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const indeedId = /(?:^|\.)indeed\.com$/i.test(host) ? url.searchParams.get('jk') : null;
    if (indeedId) return 'indeed:' + indeedId.toLowerCase();
    if (/(?:^|\.)naukri\.com$/.test(host)) {
      const id = url.pathname.match(/-(\d{9,})(?:\/)?$/)?.[1];
      if (id) return 'naukri:' + id;
    }
    if (/(?:^|\.)linkedin\.com$/.test(host)) {
      const id = url.pathname.match(/\/jobs\/view\/[^/]*?(\d{6,})(?:\/|$)/)?.[1] || url.searchParams.get('currentJobId');
      if (id) return 'linkedin:' + id;
    }
    if (/(?:^|\.)(?:shine|hirist)\.com$/.test(host)) {
      const id = url.pathname.match(/(?:\/|-)(\d{6,})\/?$/)?.[1];
      if (id) return host.replace(/^www\./, '') + ':' + id;
    }
    if (/(?:^|\.)(?:foundit\.in|founditgulf\.com)$/.test(host)) {
      const id = url.pathname.match(/(?:\/|-)(\d{6,})\/?$/)?.[1];
      if (id) return 'foundit:' + id;
    }
    return (url.origin + url.pathname).replace(/\/$/, '').toLowerCase();
  } catch { return String(value || '').trim().toLowerCase(); }
}

function normalizeJobFingerprintPart(value) {
  return String(value || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bjobs?\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function jobFingerprint(job) {
  let title = normalizeJobFingerprintPart(job?.title);
  const company = normalizeJobFingerprintPart(job?.company);
  const location = normalizeJobFingerprintPart(job?.location);
  if (!title || company.length < 3 || location.length < 3) return '';
  if (title.endsWith(location)) title = title.slice(0, -location.length).trim();
  if (title.length < 5) return '';
  return [title, company, location].join('|');
}

router.get('/analytics', auth, async (req, res) => {
  const mongoose = require('mongoose');
  const userId = new mongoose.Types.ObjectId(req.user.id);
  const since = new Date(Date.now() - 13 * 86400000);
  since.setHours(0, 0, 0, 0);
  const [total, applied, skipped, reasons, missing, daily] = await Promise.all([
    Application.countDocuments({ user: req.user.id }),
    Application.countDocuments({ user: req.user.id, status: { $in: ['applied','interview','offer'] } }),
    Application.countDocuments({ user: req.user.id, status: 'skipped' }),
    Application.aggregate([{ $match: { user: userId, status: 'skipped' } }, { $group: { _id: { $ifNull: ['$skipReason', 'other'] }, count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
    Application.aggregate([{ $match: { user: userId, status: 'skipped' } }, { $unwind: '$missingSkills' }, { $group: { _id: '$missingSkills', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 20 }]),
    Application.aggregate([{ $match: { user: userId, createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } }, applied: { $sum: { $cond: [{ $in: ['$status', ['applied','interview','offer']] }, 1, 0] } }, skipped: { $sum: { $cond: [{ $eq: ['$status', 'skipped'] }, 1, 0] } } } }, { $sort: { _id: 1 } }])
  ]);
  res.json({ total, applied, skipped, reasons: reasons.map(r => ({ reason: r._id, count: r.count })), missingSkills: missing.map(r => ({ skill: r._id, count: r.count })), daily: daily.map(r => ({ date: r._id, applied: r.applied, skipped: r.skipped })) });
});

router.get('/exclusions', auth, async (req, res) => {
  const filter = { user: req.user.id };
  if (req.query.portal) filter.portal = String(req.query.portal);
  const entries = await ExcludedJob.find(filter).select('portal identityKey url').lean();
  res.json(entries);
});

router.get('/', auth, async (req, res) => {
  const apps = await Application.find({ user: req.user.id })
    .populate('job').sort({ appliedAt: -1 });
  res.json(apps);
});

router.post('/', auth, async (req, res) => {
  const { jobId, portal, matchScore, recruiterEmail, profileId, status, applicationRoute, externalApplyUrl, skipReason, missingSkills, filterSnapshot, trackingType } = req.body;
  if (!jobId || !await Job.exists({ _id: jobId })) return res.status(400).json({ error: 'valid jobId is required' });
  const job = await Job.findById(jobId).select('portal identityKey url title company location');
  const exclusions = await ExcludedJob.find({ user: req.user.id }).select('url').lean();
  const jobKey = canonicalJobUrl(job.url);
  if (exclusions.some(item => item.url && canonicalJobUrl(item.url) === jobKey)) {
    return res.status(409).json({ error: 'Job was removed from tracker and is excluded from future applications', code: 'job_excluded' });
  }
  const previouslyHandled = await Application.find({
    user: req.user.id,
    status: { $in: ['applied', 'interview', 'offer', 'rejected', 'needs_external_apply', 'email_draft', 'saved'] },
    job: { $ne: jobId }
  }).select('job status').populate('job', 'url title company location');
  const currentFingerprint = jobFingerprint(job);
  const duplicate = previouslyHandled.find(app => {
    const sameUrl = app.job?.url && canonicalJobUrl(app.job.url) === jobKey;
    const previousFingerprint = jobFingerprint(app.job);
    const sameRole = currentFingerprint && previousFingerprint && currentFingerprint === previousFingerprint;
    return sameUrl || sameRole;
  });
  if (duplicate) {
    return res.status(409).json({ error: 'This job is already tracked from another portal and will not be applied again', code: 'already_tracked' });
  }
  const set = { portal: portal || job.portal, matchScore, recruiterEmail, status: 'saved' };
  if (trackingType === 'walk_in' || trackingType === 'application') set.trackingType = trackingType;
  if (profileId) set.profileId = String(profileId);
  if (status && ['saved','needs_external_apply','email_draft','applied','interview','offer','rejected','skipped'].includes(status)) set.status = status;
  if (applicationRoute && ['portal', 'external', 'email', 'unknown'].includes(applicationRoute)) set.applicationRoute = applicationRoute;
  if (externalApplyUrl) set.externalApplyUrl = externalApplyUrl;
  if (set.status === 'applied' && !skipReason) set.skipReason = '';
  if (skipReason) set.skipReason = String(skipReason);
  if (Array.isArray(missingSkills)) set.missingSkills = missingSkills.map(String).slice(0, 30);
  if (filterSnapshot && typeof filterSnapshot === 'object') set.filterSnapshot = filterSnapshot;
  if (set.status === 'skipped') set.skippedAt = new Date();
  if (['applied', 'interview', 'offer', 'rejected'].includes(set.status)) set.appliedAt = new Date();
  const existing = await Application.findOne({ user: req.user.id, job: jobId });
  const terminalStatuses = ['applied', 'interview', 'offer', 'rejected', 'email_draft', 'saved'];
  const confirmedTransition = set.status === 'applied' && ['needs_external_apply', 'saved'].includes(existing?.status);
  if (existing && terminalStatuses.includes(existing.status) && !confirmedTransition) return res.json(existing);
  const app = await Application.findOneAndUpdate(
    { user: req.user.id, job: jobId },
    { $set: set, $setOnInsert: { user: req.user.id, job: jobId } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  res.json(app);
});

router.post('/bulk-delete', auth, async (req, res) => {
  const mongoose = require('mongoose');
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 1000 ||
      !ids.every(id => typeof id === 'string' && mongoose.isValidObjectId(id))) {
    return res.status(400).json({ error: 'Select 1 to 1000 valid applications to delete' });
  }
  const selected = await Application.find({ _id: { $in: [...new Set(ids)] }, user: req.user.id })
    .populate('job', 'portal identityKey url');
  const exclusions = selected.filter(app => app.job?.url).map(app => ({
    updateOne: {
      filter: { user: req.user.id, portal: app.job.portal, url: app.job.url },
      update: { $setOnInsert: { user: req.user.id, portal: app.job.portal, url: app.job.url,
        identityKey: app.job.identityKey || '', reason: 'Deleted from tracker' } },
      upsert: true
    }
  }));
  if (exclusions.length) await ExcludedJob.bulkWrite(exclusions, { ordered: false });
  const result = await Application.deleteMany({
    _id: { $in: [...new Set(ids)] },
    user: req.user.id
  });
  res.json({ deletedCount: result.deletedCount });
});

router.patch('/:id', auth, async (req, res) => {
  const set = {};
  if (['interested', 'going', 'attended', 'not_interested'].includes(req.body.walkInStatus)) set.walkInStatus = req.body.walkInStatus;
  if (req.body.status && ['saved','needs_external_apply','email_draft','applied','interview','offer','rejected','skipped'].includes(req.body.status)) {
    set.status = req.body.status;
    if (req.body.status === 'applied') {
      set.appliedAt = new Date();
      set.skipReason = '';
    } else if (req.body.status === 'skipped') {
      set.skippedAt = new Date();
    }
  }
  if (typeof req.body.notes === 'string') set.notes = req.body.notes;
  if (typeof req.body.skipReason === 'string') set.skipReason = req.body.skipReason.slice(0, 500);
  const app = await Application.findOneAndUpdate(
    { _id: req.params.id, user: req.user.id }, { $set: set }, { new: true }).populate('job');
  if (!app) return res.status(404).json({ error: 'application not found' });
  res.json(app);
});

module.exports = router;
