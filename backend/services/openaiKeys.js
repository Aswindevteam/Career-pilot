const crypto = require('crypto');

function encryptionKey() {
  const value = process.env.AI_KEY_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) return null;
  return Buffer.from(value, 'hex');
}

function encryptApiKey(secret) {
  const key = encryptionKey();
  if (!key) throw new Error('AI_KEY_ENCRYPTION_KEY must be a 64-character hexadecimal key');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}

function decryptApiKey(value) {
  const key = encryptionKey();
  if (!key) throw new Error('AI_KEY_ENCRYPTION_KEY must be a 64-character hexadecimal key');
  const parts = String(value || '').split('.');
  if (parts.length !== 3) throw new Error('Stored OpenAI key is invalid');
  const [iv, tag, encrypted] = parts.map(part => Buffer.from(part, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16 || !encrypted.length) throw new Error('Stored OpenAI key is invalid');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

module.exports = { encryptionKey, encryptApiKey, decryptApiKey };
