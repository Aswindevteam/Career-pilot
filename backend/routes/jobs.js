const express = require('express');
const auth = require('../middleware/auth');
const Job = require('../models/Job');
const router = express.Router();

function jobIdentity(portal, rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (portal === 'naukri') {
      const id = parsed.pathname.match(/-(\d{9,})\/?$/)?.[1];
      if (id) return `naukri:${id}`;
    }
    if (portal === 'indeed') {
      const id = parsed.searchParams.get('jk');
      if (id) return `indeed:${id.toLowerCase()}`;
    }
    if (portal === 'linkedin') {
      const id = parsed.pathname.match(/\/jobs\/view\/[^/]*?(\d{6,})(?:\/|$)/)?.[1] || parsed.searchParams.get('currentJobId');
      if (id) return `linkedin:${id}`;
    }
    if (portal === 'shine' || portal === 'hirist') {
      const id = parsed.pathname.match(/(?:\/|-)(\d{6,})\/?$/)?.[1];
      if (id) return `${portal}:${id}`;
    }
    if (portal === 'foundit') {
      const id = parsed.pathname.match(/-(\d{6,})\/?$/)?.[1];
      if (id) return `foundit:${host}:${id}`;
    }
    return `${portal}:${host}${parsed.pathname.replace(/\/$/, '').toLowerCase()}`;
  } catch { return null; }
}

function legacyJobUrlPattern(identityKey, rawUrl) {
  const [portal, id] = identityKey.split(':');
  if (portal === 'naukri' && /^\d{9,}$/.test(id)) return new RegExp(`-${id}(?:[/?#]|$)`, 'i');
  if (portal === 'linkedin' && /^\d{6,}$/.test(id)) return new RegExp(`/jobs/view/[^?#]*${id}(?:[/?#]|$)`, 'i');
  if (['shine', 'hirist'].includes(portal) && /^\d{6,}$/.test(id)) return new RegExp(`(?:/|-)${id}(?:[/?#]|$)`, 'i');
  if (portal === 'indeed' && /^[a-z0-9]+$/i.test(id)) return new RegExp(`[?&]jk=${id}(?:[&#]|$)`, 'i');
  const path = new URL(rawUrl).pathname.replace(/\/$/, '');
  return new RegExp(`^${rawUrl.split('/').slice(0, 3).join('/').replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')}${path.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')}(?:[/?#]|$)`, 'i');
}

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
  const identityKey = url ? jobIdentity(portal, url) : null;
  const fields = { title, company, location, portal, url, skills, salary, matchScore, source };
  if (identityKey) fields.identityKey = identityKey;
  if (typeof description === 'string' && description.trim()) fields.description = description.slice(0, 60000);
  if (applicationRoute && ['portal', 'external', 'email', 'unknown'].includes(applicationRoute)) fields.applicationRoute = applicationRoute;
  if (externalApplyUrl) fields.externalApplyUrl = externalApplyUrl;
  if (!identityKey) return res.json(await Job.create(fields));

  let existing = await Job.findOne({ portal, identityKey });
  if (!existing) existing = await Job.findOne({ portal, url });
  if (!existing) existing = await Job.findOne({ portal, url: legacyJobUrlPattern(identityKey, url) });
  try {
    const job = await Job.findOneAndUpdate(
      existing ? { _id: existing._id } : { portal, identityKey },
      { $set: fields },
      { new: true, upsert: !existing, setDefaultsOnInsert: true }
    );
    res.json(job);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const job = await Job.findOneAndUpdate({ portal, identityKey }, { $set: fields }, { new: true });
    if (!job) throw error;
    res.json(job);
  }
});

module.exports = router;
