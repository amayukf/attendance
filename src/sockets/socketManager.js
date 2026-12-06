const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { User } = require('../models');

function parseCookies(cookieHeader = '') {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function initSocketManager(io) {
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers?.cookie || '');
      const authHeader = socket.handshake.auth?.token || socket.handshake.headers?.authorization;
      let token = cookies.wqra_token;

      if (!token && authHeader) {
        token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
      }

      if (!token) {
        return next(new Error('Authentication required'));
      }

      const decoded = jwt.verify(token, env.jwtSecret);
      const user = await User.findById(decoded.sub).select('_id role isActive name email').lean();
      if (!user || !user.isActive) {
        return next(new Error('User not found or inactive'));
      }

      socket.user = {
        id: String(user._id),
        role: user.role,
        name: user.name
      };
      next();
    } catch (err) {
      next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    if (socket.user.role === 'admin') {
      socket.join('admins');
    } else if (socket.user.role === 'participant') {
      socket.join('participants');
      socket.join(`user:${socket.user.id}`);
    }
  });
}

module.exports = {
  initSocketManager
};
