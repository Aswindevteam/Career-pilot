const express = require('express');
const auth = require('../middleware/auth');
const Application = require('../models/Application');
const { draft } = require('../services/emailService');
const router = express.Router();

// create a draft (no send) for review
router.post('/draft', auth, async (req, res) => {
  const { to, subject, body } = req.body;
  res.json(draft({ to, subject, body }));
});

// Draft-only mode: sending is intentionally disabled.
router.post('/send', auth, (_req, res) => {
  res.status(410).json({ error: 'Email sending is disabled. Use Gmail Drafts for review.' });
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
