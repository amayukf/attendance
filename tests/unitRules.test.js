const assert = require('assert');
const {
  computeSessionDeadlines,
  evaluateScanTime,
  getSessionDisplayStatus
} = require('../src/utils/timeRules');
const {
  createSessionCredentials,
  buildQrPayload,
  parseAndVerifyQrPayload
} = require('../src/services/qrService');
const { buildCsv } = require('../src/utils/csvExport');

function runUnitTests() {
  // 1. Attendance timing boundary tests
  const start = new Date('2026-12-06T09:00:00.000Z');
  const deadlines = computeSessionDeadlines(start);
  const mockSession = {
    status: 'Active',
    startedAt: deadlines.startedAt,
    presentDeadline: deadlines.presentDeadline,
    expiresAt: deadlines.expiresAt
  };

  // At 0m -> Present
  assert.strictEqual(evaluateScanTime(mockSession, new Date('2026-12-06T09:00:00.000Z')).status, 'Present');
  // At 9m59s -> Present
  assert.strictEqual(evaluateScanTime(mockSession, new Date('2026-12-06T09:09:59.000Z')).status, 'Present');
  // At exactly 10m00s -> Present ("0-10 minutes: Present")
  assert.strictEqual(evaluateScanTime(mockSession, new Date('2026-12-06T09:10:00.000Z')).status, 'Present');
  // At 10m01s -> Late
  assert.strictEqual(evaluateScanTime(mockSession, new Date('2026-12-06T09:10:01.000Z')).status, 'Late');
  // At 19m59s -> Late
  assert.strictEqual(evaluateScanTime(mockSession, new Date('2026-12-06T09:19:59.000Z')).status, 'Late');
  // At exactly 20m00s -> Session Closed
  const atTwenty = evaluateScanTime(mockSession, new Date('2026-12-06T09:20:00.000Z'));
  assert.strictEqual(atTwenty.eligible, false);
  assert.strictEqual(atTwenty.reason, 'SESSION_CLOSED');

  // 2. Display status transitions (Active -> Closing Soon -> Closed)
  assert.strictEqual(getSessionDisplayStatus(mockSession, new Date('2026-12-06T09:05:00.000Z')), 'Active');
  assert.strictEqual(getSessionDisplayStatus(mockSession, new Date('2026-12-06T09:16:00.000Z')), 'Closing Soon');
  assert.strictEqual(getSessionDisplayStatus(mockSession, new Date('2026-12-06T09:20:00.000Z')), 'Closed');

  // 3. QR cryptographic signing & tamper detection
  const creds = createSessionCredentials(start);
  const payload = buildQrPayload(creds);
  const parsed = parseAndVerifyQrPayload(payload);
  assert.strictEqual(parsed.valid, true);
  assert.strictEqual(parsed.sessionCode, creds.sessionCode);
  assert.strictEqual(parsed.qrToken, creds.qrToken);

  const tampered = payload.slice(0, -1) + (payload.endsWith('0') ? '1' : '0');
  assert.strictEqual(parseAndVerifyQrPayload(tampered).valid, false);
  assert.strictEqual(parseAndVerifyQrPayload('https://example.com').valid, false);

  // 4. CSV export & formula injection protection
  const csv = buildCsv(['Name', 'Note'], [['Alice, Bob', '=CMD()']]);
  assert(csv.includes('"Alice, Bob"'));
  assert(csv.includes("'=CMD()"));

  console.log('[Unit Tests] All timing, QR signature, and CSV tests passed.');
}

runUnitTests();
