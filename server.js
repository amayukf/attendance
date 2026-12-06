const http = require('http');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { Server } = require('socket.io');

const env = require('./src/config/env');
const { connectDatabase, disconnectDatabase } = require('./src/config/db');
const { initSocketManager } = require('./src/sockets/socketManager');
const {
  setSocketIo,
  initSessionLifecycle,
  stopSessionLifecycle,
  sweepExpiredSessions
} = require('./src/services/sessionLifecycle');
const { notFoundHandler, errorHandler } = require('./src/middleware/errorHandler');

const authRoutes = require('./src/routes/authRoutes');
const participantRoutes = require('./src/routes/participantRoutes');
const sessionRoutes = require('./src/routes/sessionRoutes');
const attendanceRoutes = require('./src/routes/attendanceRoutes');
const dashboardRoutes = require('./src/routes/dashboardRoutes');
const settingsRoutes = require('./src/routes/settingsRoutes');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: env.nodeEnv === 'development' ? true : env.appUrl,
    credentials: true
  }
});

setSocketIo(io);
initSocketManager(io);

// Security & request middleware
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        mediaSrc: ["'self'", 'blob:', 'mediastream:']
      }
    }
  })
);
app.use(
  cors({
    origin: env.nodeEnv === 'development' ? true : env.appUrl,
    credentials: true
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Ensure DB is initialized when invoked in Vercel serverless environment
app.use(async (req, res, next) => {
  if (env.isVercel) {
    try {
      await ensureReady();
    } catch (err) {
      return next(err);
    }
  }
  next();
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString()
  });
});

// Serverless-safe fallback when Socket.IO HTTP server is not attached (e.g. Vercel)
app.get('/socket.io/socket.io.js', (req, res) => {
  res.type('application/javascript').send('// Real-time polling fallback active');
});

// REST API routes
app.use('/api/auth', authRoutes);
app.use('/api/participants', participantRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);

// Serve local vendor libraries reliably without external CDN dependencies
app.get('/vendor/lucide.min.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', 'lucide', 'dist', 'umd', 'lucide.min.js'));
});
app.get('/vendor/html5-qrcode.min.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules', 'html5-qrcode', 'html5-qrcode.min.js'));
});

// Static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// Friendly page routes
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/participant', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'participant.html'));
});

app.use(notFoundHandler);
app.use(errorHandler);

let readyPromise = null;

async function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await connectDatabase();
      if (env.isVercel) {
        await sweepExpiredSessions();
      } else {
        await initSessionLifecycle();
      }
    })();
  }
  await readyPromise;
  if (env.isVercel) {
    await sweepExpiredSessions();
  }
}

async function startServer() {
  await ensureReady();

  server.listen(env.port, () => {
    console.log(`[Server] Weekly QR Attendance System running at ${env.appUrl} (port ${env.port})`);
  });
}

async function shutdown(signal) {
  console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
  stopSessionLifecycle();
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Server] Startup error:', err);
    process.exit(1);
  });
}

app.app = app;
app.server = server;
app.io = io;
app.startServer = startServer;
app.ensureReady = ensureReady;

module.exports = app;
