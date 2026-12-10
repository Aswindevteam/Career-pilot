const { isWalkInJob, normalizeRecruiterEmail } = require('../services/careerSignals');

describe('career signals', () => {
  test('detects explicit walk-in language in recorded job text', () => {
    expect(isWalkInJob({ title: 'Walk-in Full Stack Developer' })).toBe(true);
    expect(isWalkInJob({ description: 'Open interview for backend engineers.' })).toBe(true);
    expect(isWalkInJob({ title: 'Software Engineer', description: 'Apply online.' })).toBe(false);
    expect(isWalkInJob(null)).toBe(false);
  });

  test('normalizes recorded recruiter email and rejects non-addresses', () => {
    expect(normalizeRecruiterEmail(' Recruiter@Example.COM ')).toBe('recruiter@example.com');
    expect(normalizeRecruiterEmail('contact us on the portal')).toBe('');
  });
});
