const mongoose = require('mongoose');
const JobSchema = new mongoose.Schema({
  title: String,
  company: String,
  location: String,
  portal: { type: String, enum: ['naukri','shine','linkedin','indeed','hirist','foundit','workable','company','other'] },
  url: String,
  identityKey: String,
  applicationRoute: { type: String, enum: ['portal','external','email','unknown'], default: 'unknown' },
  externalApplyUrl: String,
  description: String,
  skills: [String],
  salary: String,
  matchScore: Number,
  source: String
}, { timestamps: true });
JobSchema.index({ portal: 1, identityKey: 1 }, { unique: true, partialFilterExpression: { identityKey: { $type: 'string' } } });
module.exports = mongoose.model('Job', JobSchema);
