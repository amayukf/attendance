const env = require('../config/env');
const { getActiveStorageBackend } = require('../config/db');
const { createLocalModels } = require('../storage/localDatabase');

const MongooseUser = require('./User');
const MongooseParticipant = require('./Participant');
const MongooseAttendanceSession = require('./AttendanceSession');
const MongooseAttendanceRecord = require('./AttendanceRecord');
const MongooseProgramSettings = require('./ProgramSettings');

let localRegistry = null;

function getLocalRegistry() {
  if (!localRegistry) {
    localRegistry = createLocalModels(env.localDbPath);
  }
  return localRegistry;
}

function resolveModels() {
  const mode = env.storageMode === 'local' ? 'local' : getActiveStorageBackend();
  if (mode === 'mongodb') {
    return {
      User: MongooseUser,
      Participant: MongooseParticipant,
      AttendanceSession: MongooseAttendanceSession,
      AttendanceRecord: MongooseAttendanceRecord,
      ProgramSettings: MongooseProgramSettings
    };
  }
  return getLocalRegistry();
}

// Dynamic proxy delegates to whichever database backend is active (Local Storage or MongoDB)
function createModelProxy(modelKey) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        const models = resolveModels();
        const model = models[modelKey];
        const value = model[prop];
        return typeof value === 'function' ? value.bind(model) : value;
      }
    }
  );
}

module.exports = {
  User: createModelProxy('User'),
  Participant: createModelProxy('Participant'),
  AttendanceSession: createModelProxy('AttendanceSession'),
  AttendanceRecord: createModelProxy('AttendanceRecord'),
  ProgramSettings: createModelProxy('ProgramSettings'),
  getLocalStore: () => getLocalRegistry().store
};
