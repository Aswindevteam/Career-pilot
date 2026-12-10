const mongoose = require('mongoose');

const PortalProfileSyncSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  profileId: { type: mongoose.Schema.Types.ObjectId, required: true },
  portal: { type: String, required: true },
  fingerprint: { type: String, required: true },
  state: { type: String, enum: ['confirmed_by_user', 'failed'], required: true },
  reason: { type: String, default: '' }
}, { timestamps: true });

PortalProfileSyncSchema.index({ userId: 1, profileId: 1, portal: 1 }, { unique: true });

module.exports = mongoose.model('PortalProfileSync', PortalProfileSyncSchema);
