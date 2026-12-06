const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const testDbFile = path.resolve(__dirname, '..', 'data', 'attendance.test.db.json');

// Configure isolated test environment BEFORE requiring server modules
process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.STORAGE_MODE = process.env.TEST_STORAGE_MODE || 'local';
process.env.LOCAL_DB_PATH = testDbFile;
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/weekly_qr_attendance_test';
process.env.JWT_SECRET = 'test_jwt_secret_key_for_automated_suite_32chars';
process.env.QR_SIGNING_SECRET = 'test_qr_signing_secret_for_automated_suite_32';

const { server } = require('../server');
const { connectDatabase, disconnectDatabase, getActiveStorageBackend } = require('../src/config/db');
const { initSessionLifecycle, stopSessionLifecycle } = require('../src/services/sessionLifecycle');
const { buildQrPayload } = require('../src/services/qrService');
const { AttendanceSession, getLocalStore } = require('../src/models');

async function apiRequest(baseUrl, path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const setCookieHeader = res.headers.get('set-cookie');
  const nextCookie = setCookieHeader ? setCookieHeader.split(';')[0] : cookie;
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  return { status: res.status, data, cookie: nextCookie };
}

async function runTests() {
  if (fs.existsSync(testDbFile)) fs.unlinkSync(testDbFile);
  await connectDatabase();
  if (getActiveStorageBackend() === 'mongodb') {
    await mongoose.connection.dropDatabase();
  } else {
    getLocalStore().clearAll();
  }
  await initSessionLifecycle();

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[Test] Server listening on ${baseUrl}`);

  try {
    // 1. Setup status & initial admin creation
    let res = await apiRequest(baseUrl, '/api/auth/setup-status');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.needsAdminSetup, true);

    res = await apiRequest(baseUrl, '/api/auth/setup-admin', {
      method: 'POST',
      body: { name: 'System Admin', email: 'admin@test.org', password: 'AdminPassword123!' }
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.user.role, 'admin');
    const adminCookie = res.cookie;

    // Duplicate initial admin setup must be forbidden
    res = await apiRequest(baseUrl, '/api/auth/setup-admin', {
      method: 'POST',
      body: { name: 'Rogue Admin', email: 'rogue@test.org', password: 'Password123!' }
    });
    assert.strictEqual(res.status, 403);

    // 2. Register 3 real participants
    const participants = [];
    for (let i = 1; i <= 3; i++) {
      res = await apiRequest(baseUrl, '/api/participants', {
        method: 'POST',
        cookie: adminCookie,
        body: {
          fullName: `Participant ${i}`,
          email: `p${i}@test.org`,
          password: 'ParticipantPass123',
          department: 'Engineering'
        }
      });
      assert.strictEqual(res.status, 201);
      participants.push(res.data.participant);
    }

    // 3. Log in all 3 participants
    const pCookies = [];
    for (let i = 1; i <= 3; i++) {
      res = await apiRequest(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: `p${i}@test.org`, password: 'ParticipantPass123' }
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.user.role, 'participant');
      pCookies.push(res.cookie);
    }

    // Participant cannot access admin endpoint
    res = await apiRequest(baseUrl, '/api/participants', { cookie: pCookies[0] });
    assert.strictEqual(res.status, 403);

    // 4. Start attendance session
    res = await apiRequest(baseUrl, '/api/sessions/start', {
      method: 'POST',
      cookie: adminCookie,
      body: { title: 'Week 1 Test Session' }
    });
    assert.strictEqual(res.status, 201);
    const sessionId = res.data.session.id;

    // Cannot start a second session while one is active
    res = await apiRequest(baseUrl, '/api/sessions/start', {
      method: 'POST',
      cookie: adminCookie,
      body: {}
    });
    assert.strictEqual(res.status, 409);

    const dbSession = await AttendanceSession.findById(sessionId);
    const qrPayload = buildQrPayload(dbSession);

    // 5. Participant 1 scans within 0-10 minutes -> Present
    res = await apiRequest(baseUrl, '/api/attendance/scan', {
      method: 'POST',
      cookie: pCookies[0],
      body: { qrPayload }
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.status, 'Present');

    // Duplicate scan rejected
    res = await apiRequest(baseUrl, '/api/attendance/scan', {
      method: 'POST',
      cookie: pCookies[0],
      body: { qrPayload }
    });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.data.code, 'ALREADY_REGISTERED');

    // Invalid QR code rejected
    res = await apiRequest(baseUrl, '/api/attendance/scan', {
      method: 'POST',
      cookie: pCookies[1],
      body: { qrPayload: 'WQRA1.FAKE.TOKEN.SIG' }
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.code, 'INVALID_QR');

    // 6. Simulate 12 minutes elapsed -> Participant 2 scans -> Late
    const twelveMinAgo = new Date(Date.now() - 12 * 60 * 1000);
    await AttendanceSession.findByIdAndUpdate(sessionId, {
      startedAt: twelveMinAgo,
      presentDeadline: new Date(twelveMinAgo.getTime() + 10 * 60 * 1000),
      expiresAt: new Date(twelveMinAgo.getTime() + 20 * 60 * 1000)
    });

    res = await apiRequest(baseUrl, '/api/attendance/scan', {
      method: 'POST',
      cookie: pCookies[1],
      body: { qrPayload }
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.status, 'Late');

    // 7. Simulate >= 20 minutes elapsed -> Participant 3 scan rejected & marked Absent automatically
    const twentyOneMinAgo = new Date(Date.now() - 21 * 60 * 1000);
    await AttendanceSession.findByIdAndUpdate(sessionId, {
      startedAt: twentyOneMinAgo,
      presentDeadline: new Date(twentyOneMinAgo.getTime() + 10 * 60 * 1000),
      expiresAt: new Date(twentyOneMinAgo.getTime() + 20 * 60 * 1000)
    });

    res = await apiRequest(baseUrl, '/api/attendance/scan', {
      method: 'POST',
      cookie: pCookies[2],
      body: { qrPayload }
    });
    assert.strictEqual(res.status, 410);
    assert.strictEqual(res.data.code, 'SESSION_CLOSED');

    // 8. Verify session closed & Participant 3 auto-marked Absent
    res = await apiRequest(baseUrl, `/api/sessions/${sessionId}`, { cookie: adminCookie });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.session.status, 'Closed');
    assert.strictEqual(res.data.session.counts.present, 1);
    assert.strictEqual(res.data.session.counts.late, 1);
    assert.strictEqual(res.data.session.counts.absent, 1);

    // 9. Verify CSV export works
    res = await apiRequest(baseUrl, '/api/attendance/export', { cookie: adminCookie });
    assert.strictEqual(res.status, 200);
    assert(res.data.includes('Participant 1') && res.data.includes('Present'));
    assert(res.data.includes('Participant 2') && res.data.includes('Late'));
    assert(res.data.includes('Participant 3') && res.data.includes('Absent'));

    // 10. Verify Participant 3 personal dashboard reflects Absent
    res = await apiRequest(baseUrl, '/api/attendance/my', { cookie: pCookies[2] });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.summary.absent, 1);

    // 11. Verify dashboard overview & settings update
    res = await apiRequest(baseUrl, '/api/dashboard/overview', { cookie: adminCookie });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.stats.totalParticipants, 3);
    assert.strictEqual(res.data.stats.presentToday, 1);
    assert.strictEqual(res.data.stats.lateToday, 1);
    assert.strictEqual(res.data.stats.absentToday, 1);

    res = await apiRequest(baseUrl, '/api/settings', {
      method: 'PUT',
      cookie: adminCookie,
      body: { programName: 'Weekly Engineering Sync', scheduledDay: 3, scheduledTime: '10:30' }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.settings.programName, 'Weekly Engineering Sync');

    // 12. Verify manual session close & participant deactivation
    res = await apiRequest(baseUrl, '/api/participants/' + participants[2]._id + '/status', {
      method: 'PATCH',
      cookie: adminCookie,
      body: { isActive: false }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.participant.isActive, false);

    res = await apiRequest(baseUrl, '/api/sessions/start', {
      method: 'POST',
      cookie: adminCookie,
      body: { title: 'Manual Close Test Session' }
    });
    assert.strictEqual(res.status, 201);
    const manualSessionId = res.data.session.id;

    res = await apiRequest(baseUrl, `/api/sessions/${manualSessionId}/close`, {
      method: 'POST',
      cookie: adminCookie
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.session.status, 'Closed');
    assert.strictEqual(res.data.counts.absent, 2); // Only 2 active participants expected

    console.log('[Test] ALL 12 END-TO-END LIFECYCLE ASSERTIONS PASSED!');
  } finally {
    stopSessionLifecycle();
    if (getActiveStorageBackend() === 'mongodb') {
      await mongoose.connection.dropDatabase();
    }
    if (fs.existsSync(testDbFile)) fs.unlinkSync(testDbFile);
    await new Promise((resolve) => server.close(resolve));
    await disconnectDatabase();
  }
}

runTests().catch((err) => {
  console.error('[Test] FAILED:', err);
  process.exit(1);
});
