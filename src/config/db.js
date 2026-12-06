const mongoose = require('mongoose');
const env = require('./env');

mongoose.set('strictQuery', true);

let activeBackend = 'local'; // 'mongodb' | 'local'

async function connectDatabase() {
  if (env.storageMode === 'local') {
    activeBackend = 'local';
    console.log(`[DB] Using persistent local storage (${env.localDbPath})`);
    console.log('[DB] Tip: Set STORAGE_MODE=mongodb in .env when ready to connect MongoDB Server / Atlas.');
    return { mode: 'local' };
  }

  const options = {
    autoIndex: true,
    serverSelectionTimeoutMS: env.storageMode === 'auto' ? 2000 : 10000,
    socketTimeoutMS: 45000
  };

  try {
    const conn = await mongoose.connect(env.mongodbUri, options);
    activeBackend = 'mongodb';
    const sanitizedHost = conn.connection.host || 'mongodb';
    console.log(`[DB] Connected to MongoDB (${sanitizedHost}/${conn.connection.name})`);
    return { mode: 'mongodb', conn };
  } catch (err) {
    if (env.storageMode === 'auto') {
      activeBackend = 'local';
      console.warn(`[DB] MongoDB unavailable (${err.message}). Falling back to local storage (${env.localDbPath}).`);
      return { mode: 'local' };
    }
    console.error('[DB] MongoDB connection failed:', err.message);
    throw err;
  }
}

async function disconnectDatabase() {
  if (activeBackend === 'mongodb' && mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}

function getActiveStorageBackend() {
  return activeBackend;
}

module.exports = {
  connectDatabase,
  disconnectDatabase,
  getActiveStorageBackend
};
