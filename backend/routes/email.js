const express = require('express');
const auth = require('../middleware/auth');
const User = require('../models/User');
const Application = require('../models/Application');
const crypto = require('crypto');
const { draft, sendOne } = require('../services/emailService');
const router = express.Router();

// create a draft (no send) for review
router.post('/draft', auth, async (req, res) => {
  const { to, subject, body } = req.body;
  res.json(draft({ to, subject, body }));
});

// send after explicit approval
router.post('/send', auth, async (req, res) => {
  const { confirm, to, subject, body, applicationId, trackOpens } = req.body;
  if (confirm !== true) return res.status(400).json({ error: 'confirm:true required (review before send)' });
  if (!to || !subject || !body) return res.status(400).json({ error: 'to, subject and body are required' });
  const u = await User.findById(req.user.id);
  if (!u?.gmailRefreshToken) return res.status(400).json({ error: 'Gmail not connected' });
  let app = null;
  let trackingToken;
  if (applicationId) {
    app = await Application.findOne({ _id: applicationId, user: req.user.id });
    if (!app) return res.status(404).json({ error: 'Application not found' });
    if (trackOpens === true) trackingToken = crypto.randomBytes(24).toString('hex');
  }
  const baseUrl = (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}/api`).replace(/\/$/, '');
  const pixel = trackingToken ? `<img src="${baseUrl}/email/open/${trackingToken}.gif" width="1" height="1" alt="" style="display:none" />` : '';
  const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = `<div>${escapeHtml(body).replace(/\n/g, '<br>')}</div>${pixel}`;
  const info = await sendOne({ refreshToken: u.gmailRefreshToken, to, subject, body, html });
  if (app) {
    app.emailSent = true;
    app.emailOpened = false;
    app.emailTrackingToken = trackingToken;
    app.emailSentAt = new Date();
    app.emailMessageId = info.messageId;
    app.recruiterEmail = to;
    await app.save();
  }
  res.json({ sent: true, messageId: info.messageId });
});

router.get('/open/:token.gif', async (req, res) => {
  await Application.findOneAndUpdate({ emailTrackingToken: req.params.token }, { emailOpened: true }).catch(() => {});
  const gif = Buffer.from('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'base64');
  res.set({ 'Content-Type': 'image/gif', 'Content-Length': gif.length, 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate', Pragma: 'no-cache', Expires: '0' }).send(gif);
});

router.get('/stats', auth, async (req, res) => {
  const [sent, opened] = await Promise.all([
    Application.countDocuments({ user: req.user.id, emailSent: true }),
    Application.countDocuments({ user: req.user.id, emailOpened: true })
  ]);
  res.json({ sent, opened, note: 'Opens are pixel-based estimates; privacy settings and mail scanners can affect them.' });
});
module.exports = router;
