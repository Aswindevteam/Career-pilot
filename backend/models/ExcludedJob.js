const mongoose = require('mongoose');

const ExcludedJobSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  portal: { type: String, required: true },
  identityKey: String,
  url: { type: String, required: true },
  reason: { type: String, default: 'Deleted from tracker' }
}, { timestamps: true });

ExcludedJobSchema.index({ user: 1, portal: 1, url: 1 }, { unique: true });

module.exports = mongoose.model('ExcludedJob', ExcludedJobSchema);
