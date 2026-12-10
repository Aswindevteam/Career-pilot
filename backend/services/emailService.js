// Email application messages are drafts only; this service intentionally has no send method.
function draft({ to, subject, body }) {
  return { to, subject, body, status: 'draft' };
}

module.exports = { draft };
