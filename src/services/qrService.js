const crypto = require('crypto');
const QRCode = require('qrcode');
const env = require('../config/env');

const QR_PAYLOAD_PREFIX = 'WQRA1';

/**
 * Generate a unique session code, cryptographically random QR token, and HMAC signature.
 */
function createSessionCredentials(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const sessionCode = `SES-${yyyy}${mm}${dd}-${suffix}`;

  const qrToken = crypto.randomBytes(24).toString('hex');
  const qrSignature = signQrToken(sessionCode, qrToken);

  return {
    sessionCode,
    qrToken,
    qrSignature
  };
}

function signQrToken(sessionCode, qrToken) {
  return crypto
    .createHmac('sha256', env.qrSigningSecret)
    .update(`${sessionCode}:${qrToken}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Build compact QR string payload for fast camera scanning.
 * Format: WQRA1.<sessionCode>.<qrToken>.<qrSignature>
 */
function buildQrPayload(session) {
  return `${QR_PAYLOAD_PREFIX}.${session.sessionCode}.${session.qrToken}.${session.qrSignature}`;
}

/**
 * Parse and cryptographically verify a scanned QR payload before database lookup.
 */
function parseAndVerifyQrPayload(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { valid: false, reason: 'INVALID_QR' };
  }

  const trimmed = rawText.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4 || parts[0] !== QR_PAYLOAD_PREFIX) {
    return { valid: false, reason: 'INVALID_QR' };
  }

  const [, sessionCode, qrToken, providedSig] = parts;
  if (!sessionCode || !qrToken || !providedSig) {
    return { valid: false, reason: 'INVALID_QR' };
  }

  const expectedSig = signQrToken(sessionCode, qrToken);
  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);

  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'INVALID_QR' };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'INVALID_QR' };
  }

  return {
    valid: true,
    sessionCode,
    qrToken
  };
}

/**
 * Generate a high-contrast QR code Data URL (PNG) and SVG string.
 */
async function generateQrAssets(session) {
  const payload = buildQrPayload(session);
  const [dataUrl, svg] = await Promise.all([
    QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 420,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF'
      }
    }),
    QRCode.toString(payload, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF'
      }
    })
  ]);

  return {
    payload,
    dataUrl,
    svg
  };
}

module.exports = {
  createSessionCredentials,
  signQrToken,
  buildQrPayload,
  parseAndVerifyQrPayload,
  generateQrAssets
};
