const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/User');
const Application = require('../models/Application');
const {
  SCOPE, configurationError, oauthClient, encryptRefreshToken,
  createGmailDraft, getGmailAddress
} = require('../services/gmailDrafts');
const { resolveResumeFile } = require('../services/resumeResolver');

const router = express.Router();
const webAppUrl = () => (process.env.WEB_APP_URL || 'http://localhost:4201').replace(/\/$/, '');
const stateHash = value => crypto.createHash('sha256').update(value).digest('hex');

router.get('/status', auth, async (req, res) => {
  const user = await User.findById(req.user.id).select('gmailEmail gmailConnectedAt');
  res.json({
    connected: !!user?.gmailConnectedAt,
    email: user?.gmailEmail || '',
    configured: !configurationError()
  });
});

router.post('/connect', auth, async (req, res) => {
  const error = configurationError();
  if (error) return res.status(503).json({ error });
  const state = crypto.randomBytes(32).toString('base64url');
  await User.findByIdAndUpdate(req.user.id, {
    $set: {
      gmailOAuthStateHash: stateHash(state),
      gmailOAuthStateExpiresAt: new Date(Date.now() + 10 * 60 * 1000)
    }
  });
  const url = oauthClient().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [SCOPE],
    state
  });
  res.json({ url });
});

router.get('/callback', async (req, res) => {
  const redirect = code => res.redirect(webAppUrl() + '/profile?gmail=' + encodeURIComponent(code));
  if (req.query.error) return redirect('denied');
  const state = String(req.query.state || '');
  const code = String(req.query.code || '');
  if (!state || !code) return redirect('invalid_callback');
  const user = await User.findOneAndUpdate(
    { gmailOAuthStateHash: stateHash(state), gmailOAuthStateExpiresAt: { $gt: new Date() } },
    { $unset: { gmailOAuthStateHash: '', gmailOAuthStateExpiresAt: '' } },
    { new: true }
  );
  if (!user) return redirect('expired');
  try {
    const { tokens } = await oauthClient().getToken(code);
    if (!tokens.refresh_token) return redirect('no_refresh_token');
    const encrypted = encryptRefreshToken(tokens.refresh_token);
    const email = await getGmailAddress(encrypted);
    await User.findByIdAndUpdate(user._id, {
      $set: { gmailTokenEnc: encrypted, gmailEmail: email, gmailConnectedAt: new Date() }
    });
    return redirect('connected');
  } catch (error) {
    console.error('Gmail OAuth callback failed:', error.message);
    return redirect('failed');
  }
});

router.delete('/connect', auth, async (req, res) => {
  await User.findByIdAndUpdate(req.user.id, {
    $unset: { gmailTokenEnc: '', gmailEmail: '', gmailConnectedAt: '' }
  });
  res.json({ connected: false });
});

router.post('/drafts', auth, async (req, res) => {
  const error = configurationError();
  if (error) return res.status(503).json({ error });
  const { applicationId, to, subject, body, profileId } = req.body || {};
  if (!mongoose.isValidObjectId(applicationId)) return res.status(400).json({ error: 'Valid applicationId required' });
  if (!/^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(String(to || '')) ||
      !String(subject || '').trim() || !String(body || '').trim()) {
    return res.status(400).json({ error: 'Recipient, subject and body required' });
  }
  const user = await User.findById(req.user.id).select('+gmailTokenEnc gmailEmail resumeFile jobProfiles');
  if (!user?.gmailTokenEnc) return res.status(409).json({ error: 'Connect Gmail in Profile first', code: 'gmail_not_connected' });
  const existing = await Application.findOne({ _id: applicationId, user: req.user.id }).populate('job');
  if (!existing) return res.status(404).json({ error: 'Application not found' });
  if (existing.gmailDraftId) return res.json({ saved: true, draftId: existing.gmailDraftId, application: existing });
  if (existing.status !== 'email_draft' || existing.applicationRoute !== 'email') {
    return res.status(400).json({ error: 'Only prepared email applications can be saved as Gmail drafts' });
  }
  if (existing.recruiterEmail && existing.recruiterEmail.toLowerCase() !== String(to).toLowerCase()) {
    return res.status(400).json({ error: 'Recipient differs from the prepared application' });
  }
  const resolved = resolveResumeFile(user, profileId || existing.profileId);
  const attachment = resolved ? {
    filePath: resolved.filePath,
    filename: resolved.resumeFile.originalName || resolved.resumeFile.storedName,
    mimeType: resolved.resumeFile.mimetype || 'application/pdf'
  } : null;
  const lock = await Application.findOneAndUpdate(
    { _id: applicationId, user: req.user.id, gmailDraftId: { $exists: false },
      $or: [{ gmailDraftCreatingAt: { $exists: false } }, { gmailDraftCreatingAt: { $lt: new Date(Date.now() - 120000) } }] },
    { $set: { gmailDraftCreatingAt: new Date() } }, { new: true }
  );
  if (!lock) return res.status(409).json({ error: 'Draft creation already in progress; refresh and try again' });
  try {
    const draftId = await createGmailDraft(user.gmailTokenEnc, String(to).trim(), String(subject).trim(), String(body), attachment);
    const reasonText = attachment
      ? `Saved to Gmail Drafts with ${attachment.filename} (not sent)`
      : 'Saved to Gmail Drafts (not sent)';
    const app = await Application.findByIdAndUpdate(
      applicationId,
      {
        $set: { gmailDraftId: draftId, gmailDraftCreatedAt: new Date(), skipReason: reasonText },
        $unset: { gmailDraftCreatingAt: '' }
      },
      { new: true }
    ).populate('job');
    res.json({ saved: true, draftId, attachedResume: attachment?.filename || '', application: app });
  } catch (e) {
    await Application.findByIdAndUpdate(applicationId, { $unset: { gmailDraftCreatingAt: '' } });
    console.error('Gmail draft creation failed:', e.message);
    res.status(502).json({ error: 'Could not save Gmail draft; reconnect Gmail or try again' });
  }
});

module.exports = router;
