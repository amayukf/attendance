const dotenv = require('dotenv');
const path = require('path');
const os = require('os');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const toInt = (val, fallback) => {
  const parsed = parseInt(val, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const isVercel = Boolean(process.env.VERCEL);
const defaultLocalDbPath = isVercel
  ? path.join(os.tmpdir(), 'weekly_qr_attendance.db.json')
  : path.resolve(process.cwd(), 'data', 'attendance.db.json');

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isVercel,
  port: toInt(process.env.PORT, 3000),
  appUrl: process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  storageMode: (process.env.STORAGE_MODE || 'local').toLowerCase(), // 'local' | 'mongodb' | 'auto'
  localDbPath: process.env.LOCAL_DB_PATH || defaultLocalDbPath,
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/weekly_qr_attendance',
  jwtSecret: process.env.JWT_SECRET || 'dev_jwt_secret_change_in_production_32chars_min',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  qrSigningSecret: process.env.QR_SIGNING_SECRET || 'dev_qr_signing_secret_change_in_production_32',
  cookieSecure: process.env.COOKIE_SECURE === 'true' || isVercel,
  // Attendance time rules (in minutes)
  presentWindowMinutes: 10,
  sessionDurationMinutes: 20,
  closingSoonThresholdMinutes: 5
};

if (env.nodeEnv === 'production' && !isVercel) {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('Production requires JWT_SECRET with at least 32 characters.');
  }
  if (!process.env.QR_SIGNING_SECRET || process.env.QR_SIGNING_SECRET.length < 32) {
    throw new Error('Production requires QR_SIGNING_SECRET with at least 32 characters.');
  }
} else if (isVercel && (!process.env.JWT_SECRET || !process.env.QR_SIGNING_SECRET)) {
  console.warn('[Env] Running on Vercel without explicit JWT_SECRET/QR_SIGNING_SECRET. Set them in Vercel Environment Variables for persistent tokens.');
}

module.exports = env;
