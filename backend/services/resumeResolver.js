const fs = require('fs');
const path = require('path');

/**
 * Resolves the stored resume file on disk for the requested profile,
 * falling back to the user's active profile or top-level resumeFile.
 */
function resolveResumeFile(user, profileId) {
  const profiles = user?.jobProfiles || [];
  const selected = profileId
    ? profiles.find(p => p._id?.toString() === String(profileId))
    : (profiles.find(p => p.isActive) || profiles[0]);
  const resumeFile = (selected?.resumeFile?.storedName ? selected.resumeFile : null)
    || (user?.resumeFile?.storedName ? user.resumeFile : null);
  if (!resumeFile?.storedName) return null;
  const filePath = path.join(__dirname, '..', 'uploads', 'resumes', resumeFile.storedName);
  if (!fs.existsSync(filePath)) return null;
  return { resumeFile, filePath };
}

module.exports = { resolveResumeFile };
