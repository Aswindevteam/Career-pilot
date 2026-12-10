const WALK_IN_PATTERN = /\bwalk[\s-]?ins?\b|\bopen\s+interviews?\b/i;

function isWalkInJob(job) {
  if (!job) return false;
  return WALK_IN_PATTERN.test(`${job.title || ''} ${job.description || ''}`);
}

function normalizeRecruiterEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

module.exports = { isWalkInJob, normalizeRecruiterEmail };
