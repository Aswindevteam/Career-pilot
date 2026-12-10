const mongoose = require('mongoose');
const ApplicationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true },
  status: { type: String, enum: ['saved','needs_external_apply','email_draft','applied','interview','offer','rejected','skipped'], default: 'saved' },
  trackingType: { type: String, enum: ['application', 'walk_in'], default: 'application' },
  walkInStatus: { type: String, enum: ['interested', 'going', 'attended', 'not_interested'], default: 'interested' },
  appliedAt: Date,
  portal: String,
  applicationRoute: { type: String, enum: ['portal','external','email','unknown'], default: 'unknown' },
  externalApplyUrl: String,
  matchScore: Number,
  notes: String,
  skipReason: String,
  missingSkills: { type: [String], default: [] },
  filterSnapshot: { type: mongoose.Schema.Types.Mixed, default: {} },
  skippedAt: Date,
  emailSent: { type: Boolean, default: false },
  emailOpened: { type: Boolean, default: false },
  emailTrackingToken: { type: String, select: false },
  emailSentAt: Date,
  emailMessageId: String,
  recruiterEmail: String,
  profileId: String,
  gmailDraftId: String,
  gmailDraftCreatedAt: Date,
  gmailDraftCreatingAt: Date
}, { timestamps: true });
ApplicationSchema.index({ user: 1, job: 1 }, { unique: true });
module.exports = mongoose.model('Application', ApplicationSchema);
require('./Job');
