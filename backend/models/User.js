const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const ResumeFileSchema = new mongoose.Schema({
  originalName: String,
  storedName: String,
  mimetype: String,
  size: Number,
  uploadedAt: Date
}, { _id: false });

const JobProfileSchema = new mongoose.Schema({
  label: { type: String, default: 'My Profile' }, // e.g. "Backend Engineer", "Data Analyst"
  role: String,
  skills: [String],
  cities: [String],
  targetCountry: { type: String, enum: ['India', 'UAE', 'Saudi Arabia', 'Qatar', 'Kuwait', 'Oman', 'Bahrain'], default: 'India' },
  experienceYears: { type: Number, default: 0 },
  // 0 means any age; otherwise only apply to postings within this many days.
  postedWithinDays: { type: Number, enum: [-1, 0, 3, 7, 14, 30], default: 0 },
  salaryMinLpa: { type: Number, default: 0 },
  salaryMaxLpa: { type: Number, default: 0 },
  requireVisaSponsorship: { type: Boolean, default: false },
  resumeText: String,
  resumeFile: ResumeFileSchema,
  isActive: { type: Boolean, default: false }
}, { _id: true });

// Questions encountered during an application. An empty answer means the
// automation is waiting for the candidate to provide it.
const ApplicationQuestionSchema = new mongoose.Schema({
  question: { type: String, required: true },
  normalizedQuestion: { type: String, required: true },
  answer: { type: String, default: '' },
  options: { type: [String], default: [] },
  portal: String,
  jobTitle: String,
  jobUrl: String,
  lastSeenAt: { type: Date, default: Date.now },
  answeredAt: Date
}, { _id: true });

const UserSchema = new mongoose.Schema({
  email: { type: String, unique: true, required: true },
  passwordHash: { type: String, required: true },
  name: String,
  phone: { type: String, default: '' },
  // legacy single-role fields (kept for backwards compat, synced from active jobProfile)
  role: { type: String, default: '' },
  cities: [String],
  skills: [String],
  jobProfiles: { type: [JobProfileSchema], default: [] },
  isAdmin: { type: Boolean, default: false },
  resumeText: String,
  applicationQuestions: { type: [ApplicationQuestionSchema], default: [] },
  resumeFile: ResumeFileSchema,
  portals: {
    naukri: { email: String, passwordEnc: String },
    shine: { email: String, passwordEnc: String },
    linkedin: { email: String, passwordEnc: String },
    indeed: { email: String, passwordEnc: String },
    hirist: { email: String, passwordEnc: String },
    foundit: { email: String, passwordEnc: String },
    workable: { enabled: { type: Boolean, default: false } }
  },
  gmailRefreshToken: { type: String, select: false },
  gmailTokenEnc: { type: String, select: false },
  gmailEmail: String,
  gmailConnectedAt: Date,
  gmailOAuthStateHash: { type: String, select: false },
  gmailOAuthStateExpiresAt: { type: Date, select: false },
  openaiKeyEnc: { type: String, select: false },
  openaiKeySavedAt: Date,
  avoidCompanies: { type: [String], default: [] },
  settings: {
    minMatch: { type: Number, default: 75 },
    dailyCap: { type: Number, default: 50 },
    autoApply: { type: Boolean, default: false },
    linkedinConnectionAssist: { type: Boolean, default: false }
  }
}, { timestamps: true });

UserSchema.methods.setPassword = async function (pw) { this.passwordHash = await bcrypt.hash(pw, 10); };
UserSchema.methods.checkPassword = function (pw) { return bcrypt.compare(pw, this.passwordHash); };
module.exports = mongoose.model('User', UserSchema);
