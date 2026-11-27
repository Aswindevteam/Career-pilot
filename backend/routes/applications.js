const express = require('express');
const auth = require('../middleware/auth');
const Application = require('../models/Application');
const Job = require('../models/Job');
const router = express.Router();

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

router.get('/', auth, async (req, res) => {
  const apps = await Application.find({ user: req.user.id })
    .populate('job').sort({ appliedAt: -1 });
  res.json(apps);
});

router.post('/', auth, async (req, res) => {
  const { jobId, portal, matchScore, recruiterEmail, status, applicationRoute, externalApplyUrl, skipReason, missingSkills, filterSnapshot } = req.body;
  if (!jobId || !await Job.exists({ _id: jobId })) return res.status(400).json({ error: 'valid jobId is required' });
  const set = { portal, matchScore, recruiterEmail, status: 'applied' };
  if (status && ['saved','needs_external_apply','applied','interview','offer','rejected','skipped'].includes(status)) set.status = status;
  if (applicationRoute && ['portal', 'external', 'unknown'].includes(applicationRoute)) set.applicationRoute = applicationRoute;
  if (externalApplyUrl) set.externalApplyUrl = externalApplyUrl;
  if (skipReason) set.skipReason = String(skipReason);
  if (Array.isArray(missingSkills)) set.missingSkills = missingSkills.map(String).slice(0, 30);
  if (filterSnapshot && typeof filterSnapshot === 'object') set.filterSnapshot = filterSnapshot;
  if (set.status === 'skipped') set.skippedAt = new Date();
  if (['applied', 'interview', 'offer', 'rejected'].includes(set.status)) set.appliedAt = new Date();
  const app = await Application.findOneAndUpdate(
    { user: req.user.id, job: jobId },
    { $set: set, $setOnInsert: { user: req.user.id, job: jobId } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  res.json(app);
});

router.patch('/:id', auth, async (req, res) => {
  const set = {};
  if (req.body.status && ['saved','needs_external_apply','applied','interview','offer','rejected','skipped'].includes(req.body.status)) {
    set.status = req.body.status;
    if (req.body.status === 'applied') set.appliedAt = new Date();
  }
  if (typeof req.body.notes === 'string') set.notes = req.body.notes;
  const app = await Application.findOneAndUpdate(
    { _id: req.params.id, user: req.user.id }, { $set: set }, { new: true });
  if (!app) return res.status(404).json({ error: 'application not found' });
  res.json(app);
});

module.exports = router;
