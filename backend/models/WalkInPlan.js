const mongoose = require('mongoose');

const WalkInPlanSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true },
  status: { type: String, enum: ['interested', 'going', 'dismissed'], default: 'interested' },
  date: { type: String, default: '' },
  venue: { type: String, default: '' }
}, { timestamps: true });

WalkInPlanSchema.index({ user: 1, job: 1 }, { unique: true });

module.exports = mongoose.model('WalkInPlan', WalkInPlanSchema);
