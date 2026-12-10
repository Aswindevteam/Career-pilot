const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/User');
const PortalProfileSync = require('../models/PortalProfileSync');

const router = express.Router();
const PORTALS = ['naukri', 'shine', 'linkedin', 'indeed', 'hirist', 'foundit', 'instahyre'];

function snapshot(user, profile) {
  return {
    name: user.name || '', email: user.email || '', phone: user.phone || '',
    role: profile.role || '', skills: profile.skills || [], cities: profile.cities || [],
    targetCountry: profile.targetCountry || 'India', experienceYears: profile.experienceYears || 0,
    salaryMinLpa: profile.salaryMinLpa || 0, salaryMaxLpa: profile.salaryMaxLpa || 0,
    requireVisaSponsorship: !!profile.requireVisaSponsorship,
    resumeFile: profile.resumeFile?.storedName || '', resumeText: profile.resumeText || ''
  };
}

function fingerprint(user, profile) {
  return crypto.createHash('sha256').update(JSON.stringify(snapshot(user, profile))).digest('hex');
}

function selectProfile(user, id) {
  if (id && !mongoose.isValidObjectId(id)) return null;
  return id ? user.jobProfiles.id(id) : user.jobProfiles.find(p => p.isActive) || user.jobProfiles[0];
}

function syncView(user, profile, records) {
  const current = fingerprint(user, profile);
  return PORTALS.map(portal => {
    const record = records.find(item => item.portal === portal);
    const stale = !!record && record.fingerprint !== current;
    const enabled = portal !== 'instahyre' && !!user.portals?.[portal]?.email;
    return {
      portal, enabled, applicationSupport: portal === 'instahyre' ? 'discovery_only' : 'extension',
      automaticProfileSync: false,
      state: stale ? 'needs_sync' : record?.state || 'not_synced',
      reason: stale ? 'CareerPilot profile changed after this portal was last confirmed.'
        : record?.reason || 'Automatic profile sync is not supported for this portal. Update it on the portal, then confirm here.',
      confirmedAt: !stale && record?.state === 'confirmed_by_user' ? record.updatedAt : null
    };
  });
}

router.get('/', auth, async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const profile = selectProfile(user, req.query.profileId);
  if (!profile) return res.status(404).json({ error: 'Profile not found' });
  const records = await PortalProfileSync.find({ userId: user._id, profileId: profile._id });
  res.json({ profileId: String(profile._id), portals: syncView(user, profile, records) });
});

// This records a user's manual confirmation; it does not claim CareerPilot
// updated or verified the remote profile.
router.post('/:portal/confirm', auth, async (req, res) => {
  const portal = String(req.params.portal || '').toLowerCase();
  if (!PORTALS.includes(portal)) return res.status(400).json({ error: 'Unknown portal' });
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const profile = selectProfile(user, req.body?.profileId);
  if (!profile) return res.status(404).json({ error: 'Profile not found' });
  const record = await PortalProfileSync.findOneAndUpdate(
    { userId: user._id, profileId: profile._id, portal },
    { $set: { fingerprint: fingerprint(user, profile), state: 'confirmed_by_user', reason: 'Manually confirmed by you; CareerPilot did not verify the portal.' } },
    { upsert: true, new: true }
  );
  res.json({ portal, state: record.state, confirmedAt: record.updatedAt });
});

module.exports = router;
