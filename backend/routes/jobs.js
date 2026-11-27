const express = require('express');
const auth = require('../middleware/auth');
const Job = require('../models/Job');
const router = express.Router();

router.get('/', auth, async (req, res) => {
  const { portal, minMatch } = req.query;
  const q = {};
  if (portal) q.portal = portal;
  if (minMatch) q.matchScore = { $gte: Number(minMatch) };
  const jobs = await Job.find(q).sort({ createdAt: -1 }).limit(200);
  res.json(jobs);
});

router.post('/', auth, async (req, res) => {
  const { title, company, location, portal, url, description, skills, salary, matchScore, source,
    applicationRoute, externalApplyUrl } = req.body;
  const fields = { title, company, location, portal, url, description, skills, salary, matchScore, source };
  if (applicationRoute && ['portal', 'external', 'unknown'].includes(applicationRoute)) fields.applicationRoute = applicationRoute;
  if (externalApplyUrl) fields.externalApplyUrl = externalApplyUrl;
  const job = url
    ? await Job.findOneAndUpdate({ portal, url }, { $set: fields }, { new: true, upsert: true, setDefaultsOnInsert: true })
    : await Job.create(fields);
  res.json(job);
});

module.exports = router;
