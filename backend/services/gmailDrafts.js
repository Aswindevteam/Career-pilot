const crypto = require('crypto');
const fs = require('fs');
const { google } = require('googleapis');

const SCOPE = 'https://www.googleapis.com/auth/gmail.compose';

function configurationError() {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
    return 'Google OAuth is not configured on the server';
  }
  if (!/^[a-f0-9]{64}$/i.test(process.env.GMAIL_TOKEN_KEY || '')) {
    return 'GMAIL_TOKEN_KEY must be a 64-character hexadecimal key';
  }
  return '';
}

function oauthClient() {
  const error = configurationError();
  if (error) throw new Error(error);
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function encryptRefreshToken(token) {
  const key = Buffer.from(process.env.GMAIL_TOKEN_KEY, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}

function decryptRefreshToken(value) {
  const [iv, tag, encrypted] = String(value || '').split('.').map(part => Buffer.from(part || '', 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.GMAIL_TOKEN_KEY, 'hex'), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function sanitizeHeaderName(name) {
  return String(name || 'resume.pdf').replace(/["\r\n\\]/g, '_');
}

function rawMessage(to, subject, body, attachment = null) {
  if (!/^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(to)) throw new Error('Valid recipient email required');
  const encodedSubject = Buffer.from(subject, 'utf8').toString('base64');
  const encodedBody = (Buffer.from(body, 'utf8').toString('base64').match(/.{1,76}/g) || []).join('\r\n');

  if (attachment?.filePath && fs.existsSync(attachment.filePath)) {
    const boundary = `----CareerPilot_${crypto.randomBytes(12).toString('hex')}`;
    const filename = sanitizeHeaderName(attachment.filename);
    const mimeType = String(attachment.mimeType || 'application/pdf').replace(/[\r\n]/g, '');
    const fileBase64 = (fs.readFileSync(attachment.filePath).toString('base64').match(/.{1,76}/g) || []).join('\r\n');
    const mime = [
      'MIME-Version: 1.0',
      `To: ${to}`,
      `Subject: =?UTF-8?B?${encodedSubject}?=`,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodedBody,
      '',
      `--${boundary}`,
      `Content-Type: ${mimeType}; name="${filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      fileBase64,
      '',
      `--${boundary}--`
    ].join('\r\n');
    return Buffer.from(mime, 'utf8').toString('base64url');
  }

  const mime = [
    'MIME-Version: 1.0',
    `To: ${to}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody
  ].join('\r\n');
  return Buffer.from(mime, 'utf8').toString('base64url');
}

async function gmailClient(encryptedToken) {
  const auth = oauthClient();
  auth.setCredentials({ refresh_token: decryptRefreshToken(encryptedToken) });
  return google.gmail({ version: 'v1', auth });
}

async function createGmailDraft(encryptedToken, to, subject, body, attachment = null) {
  const gmail = await gmailClient(encryptedToken);
  const response = await gmail.users.drafts.create({
    userId: 'me',
    requestBody: { message: { raw: rawMessage(to, subject, body, attachment) } }
  });
  if (!response.data.id) throw new Error('Gmail did not return a draft ID');
  return response.data.id;
}

async function getGmailAddress(encryptedToken) {
  const gmail = await gmailClient(encryptedToken);
  const response = await gmail.users.getProfile({ userId: 'me' });
  return response.data.emailAddress || '';
}

module.exports = {
  SCOPE, configurationError, oauthClient, encryptRefreshToken,
  createGmailDraft, getGmailAddress, rawMessage
};
