const mongoose = require('mongoose');

const CareerContactSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['recruiter', 'referral'], required: true },
  name: { type: String, default: '' },
  company: { type: String, default: '' },
  email: { type: String, default: '' },
  linkedInUrl: { type: String, default: '' },
  notes: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('CareerContact', CareerContactSchema);
