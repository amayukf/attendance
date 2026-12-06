const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');

const SALT_ROUNDS = 12;

function generateId() {
  return crypto.randomBytes(12).toString('hex');
}

function normalizeId(val) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object' && val._id) return String(val._id);
  return String(val);
}

function getNestedValue(obj, fieldPath) {
  const parts = fieldPath.split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function matchCondition(docVal, cond) {
  if (cond instanceof RegExp) {
    return docVal !== undefined && docVal !== null && cond.test(String(docVal));
  }
  if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
    const ops = Object.keys(cond);
    for (const op of ops) {
      if (op === '$in') {
        const list = cond.$in.map((v) => (v instanceof Date ? v.getTime() : String(v)));
        const cmp = docVal instanceof Date ? docVal.getTime() : String(docVal);
        if (!list.includes(cmp)) return false;
      } else if (op === '$ne') {
        if (String(docVal) === String(cond.$ne)) return false;
      } else if (op === '$gte') {
        const a = docVal ? new Date(docVal).getTime() : -Infinity;
        const b = new Date(cond.$gte).getTime();
        if (!(a >= b)) return false;
      } else if (op === '$lte') {
        const a = docVal ? new Date(docVal).getTime() : Infinity;
        const b = new Date(cond.$lte).getTime();
        if (!(a <= b)) return false;
      } else if (op === '$gt') {
        const a = docVal ? new Date(docVal).getTime() : -Infinity;
        const b = new Date(cond.$gt).getTime();
        if (!(a > b)) return false;
      } else if (op === '$lt') {
        const a = docVal ? new Date(docVal).getTime() : Infinity;
        const b = new Date(cond.$lt).getTime();
        if (!(a < b)) return false;
      }
    }
    return true;
  }

  if (cond instanceof Date || docVal instanceof Date) {
    return new Date(docVal).getTime() === new Date(cond).getTime();
  }
  if (typeof cond === 'boolean' || typeof docVal === 'boolean') {
    return docVal === cond;
  }
  if (cond === null) {
    return docVal === null || docVal === undefined;
  }
  return String(docVal) === String(cond);
}

function matchesFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, val] of Object.entries(filter)) {
    if (key === '$or') {
      if (!Array.isArray(val) || !val.some((sub) => matchesFilter(doc, sub))) {
        return false;
      }
      continue;
    }
    const docVal = getNestedValue(doc, key);
    if (!matchCondition(docVal, val)) {
      return false;
    }
  }
  return true;
}

function createDuplicateError(field) {
  const err = new Error(`Duplicate value for ${field}`);
  err.code = 11000;
  err.keyPattern = { [field]: 1 };
  return err;
}

class LocalStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      users: [],
      participants: [],
      sessions: [],
      records: [],
      settings: []
    };
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        this.data = {
          users: parsed.users || [],
          participants: parsed.participants || [],
          sessions: parsed.sessions || [],
          records: parsed.records || [],
          settings: parsed.settings || []
        };
      } else {
        this.persist();
      }
    } catch (err) {
      console.error('[LocalDB] Failed to load database file, starting fresh:', err.message);
      this.persist();
    }
  }

  persist() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  clearAll() {
    this.data = {
      users: [],
      participants: [],
      sessions: [],
      records: [],
      settings: []
    };
    this.persist();
  }
}

class LocalQuery {
  constructor(executor, isSingle = false) {
    this._executor = executor;
    this._isSingle = isSingle;
    this._select = null;
    this._populates = [];
    this._sort = null;
    this._skip = 0;
    this._limit = null;
    this._lean = false;
  }

  select(fields) {
    this._select = fields;
    return this;
  }

  populate(pathName, selectFields = null) {
    this._populates.push({ pathName, selectFields });
    return this;
  }

  sort(sortObj) {
    this._sort = sortObj;
    return this;
  }

  skip(n) {
    this._skip = Number(n) || 0;
    return this;
  }

  limit(n) {
    this._limit = Number(n) || null;
    return this;
  }

  lean() {
    this._lean = true;
    return this;
  }

  then(resolve, reject) {
    return this._executor({
      select: this._select,
      populates: this._populates,
      sort: this._sort,
      skip: this._skip,
      limit: this._limit,
      lean: this._lean
    }).then(resolve, reject);
  }
}

function createLocalModels(dbFilePath) {
  const store = new LocalStore(dbFilePath);

  const collectionMap = {
    User: 'users',
    Participant: 'participants',
    AttendanceSession: 'sessions',
    AttendanceRecord: 'records',
    ProgramSettings: 'settings'
  };

  function resolveRefCollection(modelName, fieldPath) {
    if (modelName === 'Participant' && fieldPath === 'user') return 'users';
    if (modelName === 'AttendanceSession' && (fieldPath === 'startedBy' || fieldPath === 'closedBy')) return 'users';
    if (modelName === 'AttendanceRecord') {
      if (fieldPath === 'participant') return 'participants';
      if (fieldPath === 'session') return 'sessions';
      if (fieldPath === 'user') return 'users';
    }
    return null;
  }

  function applySelect(obj, selectStr, hiddenFields = []) {
    if (!obj) return obj;
    const copy = { ...obj };
    if (!selectStr) {
      for (const h of hiddenFields) delete copy[h];
      return copy;
    }
    const tokens = selectStr.trim().split(/\s+/);
    const includes = tokens.filter((t) => !t.startsWith('-') && !t.startsWith('+'));
    const forceIncludes = tokens.filter((t) => t.startsWith('+')).map((t) => t.slice(1));
    const excludes = tokens.filter((t) => t.startsWith('-')).map((t) => t.slice(1));

    if (includes.length > 0) {
      const next = { _id: copy._id };
      for (const f of includes) {
        if (copy[f] !== undefined) next[f] = copy[f];
      }
      return next;
    }

    for (const h of hiddenFields) {
      if (!forceIncludes.includes(h)) delete copy[h];
    }
    for (const e of excludes) {
      delete copy[e];
    }
    return copy;
  }

  function applyPopulates(modelName, doc, populates) {
    if (!doc || !populates || populates.length === 0) return doc;
    const copy = { ...doc };
    for (const { pathName, selectFields } of populates) {
      const refCol = resolveRefCollection(modelName, pathName);
      if (!refCol || !copy[pathName]) continue;
      const targetId = normalizeId(copy[pathName]);
      const found = store.data[refCol].find((item) => String(item._id) === targetId);
      if (found) {
        copy[pathName] = applySelect(found, selectFields, ['passwordHash']);
      } else {
        copy[pathName] = null;
      }
    }
    return copy;
  }

  function wrapDocument(modelName, rawDoc, hiddenFields = [], hooks = {}) {
    if (!rawDoc) return null;
    const doc = { ...rawDoc };
    Object.defineProperty(doc, 'toObject', {
      enumerable: false,
      value: () => ({ ...doc })
    });
    Object.defineProperty(doc, 'save', {
      enumerable: false,
      value: async () => {
        const col = collectionMap[modelName];
        const idx = store.data[col].findIndex((item) => String(item._id) === String(doc._id));
        const nowIso = new Date().toISOString();
        const plain = { ...doc, updatedAt: nowIso };
        if (hooks.beforeSave) hooks.beforeSave(plain, store.data[col], idx);
        if (idx >= 0) {
          store.data[col][idx] = { ...store.data[col][idx], ...plain };
        } else {
          plain.createdAt = plain.createdAt || nowIso;
          store.data[col].push(plain);
        }
        store.persist();
        Object.assign(doc, plain);
        return doc;
      }
    });

    if (modelName === 'User') {
      Object.defineProperty(doc, 'verifyPassword', {
        enumerable: false,
        value: async (plainPassword) => bcrypt.compare(plainPassword, doc.passwordHash || '')
      });
      Object.defineProperty(doc, 'toSafeJSON', {
        enumerable: false,
        value: () => ({
          id: doc._id,
          name: doc.name,
          email: doc.email,
          role: doc.role,
          isActive: doc.isActive,
          lastLoginAt: doc.lastLoginAt || null,
          createdAt: doc.createdAt
        })
      });
    }

    return doc;
  }

  function buildModel(modelName, { hiddenFields = [], beforeSave, defaults = {} } = {}) {
    const col = collectionMap[modelName];

    const Model = {
      find(filter = {}) {
        return new LocalQuery(async (opts) => {
          let rows = store.data[col].filter((d) => matchesFilter(d, filter));
          if (opts.sort) {
            const sortEntries = Object.entries(opts.sort);
            rows.sort((a, b) => {
              for (const [field, dir] of sortEntries) {
                const av = a[field] ?? '';
                const bv = b[field] ?? '';
                const cmp = av < bv ? -1 : av > bv ? 1 : 0;
                if (cmp !== 0) return dir < 0 ? -cmp : cmp;
              }
              return 0;
            });
          }
          if (opts.skip) rows = rows.slice(opts.skip);
          if (opts.limit) rows = rows.slice(0, opts.limit);

          return rows.map((r) => {
            const populated = applyPopulates(modelName, r, opts.populates);
            const selected = applySelect(populated, opts.select, opts.select && opts.select.includes('+') ? [] : hiddenFields);
            return opts.lean ? selected : wrapDocument(modelName, selected, hiddenFields, { beforeSave });
          });
        }, false);
      },

      findOne(filter = {}) {
        return new LocalQuery(async (opts) => {
          const found = store.data[col].find((d) => matchesFilter(d, filter));
          if (!found) return null;
          const populated = applyPopulates(modelName, found, opts.populates);
          const selected = applySelect(populated, opts.select, opts.select && opts.select.includes('+') ? [] : hiddenFields);
          return opts.lean ? selected : wrapDocument(modelName, selected, hiddenFields, { beforeSave });
        }, true);
      },

      findById(id) {
        return Model.findOne({ _id: normalizeId(id) });
      },

      async countDocuments(filter = {}) {
        return store.data[col].filter((d) => matchesFilter(d, filter)).length;
      },

      async exists(filter = {}) {
        const found = store.data[col].find((d) => matchesFilter(d, filter));
        return found ? { _id: found._id } : null;
      },

      async distinct(field, filter = {}) {
        const set = new Set();
        for (const doc of store.data[col]) {
          if (matchesFilter(doc, filter) && doc[field] !== undefined && doc[field] !== null) {
            set.add(doc[field]);
          }
        }
        return [...set];
      },

      async create(payload) {
        const nowIso = new Date().toISOString();
        const doc = {
          _id: generateId(),
          ...defaults,
          ...payload,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        if (beforeSave) beforeSave(doc, store.data[col], -1);
        store.data[col].push(doc);
        store.persist();
        return wrapDocument(modelName, doc, hiddenFields, { beforeSave });
      },

      async insertMany(docs) {
        const inserted = [];
        for (const item of docs) {
          try {
            const created = await Model.create(item);
            inserted.push(created);
          } catch (err) {
            if (err.code !== 11000) throw err;
          }
        }
        return inserted;
      },

      async findByIdAndUpdate(id, update) {
        const idx = store.data[col].findIndex((d) => String(d._id) === normalizeId(id));
        if (idx === -1) return null;
        const updated = {
          ...store.data[col][idx],
          ...update,
          updatedAt: new Date().toISOString()
        };
        if (beforeSave) beforeSave(updated, store.data[col], idx);
        store.data[col][idx] = updated;
        store.persist();
        return wrapDocument(modelName, updated, hiddenFields, { beforeSave });
      },

      async findByIdAndDelete(id) {
        const idx = store.data[col].findIndex((d) => String(d._id) === normalizeId(id));
        if (idx === -1) return null;
        const [removed] = store.data[col].splice(idx, 1);
        store.persist();
        return removed;
      },

      async deleteMany(filter = {}) {
        const before = store.data[col].length;
        store.data[col] = store.data[col].filter((d) => !matchesFilter(d, filter));
        store.persist();
        return { deletedCount: before - store.data[col].length };
      },

      async aggregate(pipeline = []) {
        let rows = [...store.data[col]];
        for (const stage of pipeline) {
          if (stage.$match) {
            rows = rows.filter((r) => matchesFilter(r, stage.$match));
          } else if (stage.$group) {
            const { _id: idSpec, ...accumulators } = stage.$group;
            const groups = new Map();

            for (const row of rows) {
              let groupKeyObj;
              if (typeof idSpec === 'string' && idSpec.startsWith('$')) {
                groupKeyObj = row[idSpec.slice(1)];
              } else if (idSpec && typeof idSpec === 'object') {
                groupKeyObj = {};
                for (const [k, expr] of Object.entries(idSpec)) {
                  groupKeyObj[k] = typeof expr === 'string' && expr.startsWith('$') ? row[expr.slice(1)] : expr;
                }
              } else {
                groupKeyObj = null;
              }

              const mapKey = typeof groupKeyObj === 'object' ? JSON.stringify(groupKeyObj) : String(groupKeyObj);
              if (!groups.has(mapKey)) {
                const init = { _id: groupKeyObj };
                for (const accName of Object.keys(accumulators)) init[accName] = 0;
                groups.set(mapKey, init);
              }
              const accTarget = groups.get(mapKey);

              for (const [accName, expr] of Object.entries(accumulators)) {
                if (expr.$sum === 1) {
                  accTarget[accName] += 1;
                } else if (expr.$sum && expr.$sum.$cond) {
                  const [condExpr, tVal, fVal] = expr.$sum.$cond;
                  let matches = false;
                  if (condExpr.$eq) {
                    const [left, right] = condExpr.$eq;
                    const leftVal = typeof left === 'string' && left.startsWith('$') ? row[left.slice(1)] : left;
                    matches = leftVal === right;
                  }
                  accTarget[accName] += matches ? tVal : fVal;
                }
              }
            }
            rows = [...groups.values()];
          }
        }
        return rows;
      }
    };

    return Model;
  }

  const User = buildModel('User', {
    hiddenFields: ['passwordHash'],
    defaults: { isActive: true, lastLoginAt: null },
    beforeSave: (doc, all, selfIdx) => {
      if (!doc.name || String(doc.name).trim().length < 2) {
        throw Object.assign(new Error('Name must be at least 2 characters'), { name: 'ValidationError', errors: {} });
      }
      doc.name = String(doc.name).trim();
      doc.email = String(doc.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(doc.email)) {
        throw Object.assign(new Error('Please provide a valid email address'), { name: 'ValidationError', errors: {} });
      }
      const dupe = all.findIndex((u, i) => i !== selfIdx && u.email === doc.email);
      if (dupe !== -1) throw createDuplicateError('email');
    }
  });
  User.hashPassword = async (plainPassword) => bcrypt.hash(plainPassword, SALT_ROUNDS);

  const Participant = buildModel('Participant', {
    defaults: { phone: '', department: '', notes: '', isActive: true },
    beforeSave: (doc, all, selfIdx) => {
      doc.fullName = String(doc.fullName || '').trim();
      doc.email = String(doc.email || '').trim().toLowerCase();
      doc.participantCode = String(doc.participantCode || '').trim().toUpperCase();
      doc.user = normalizeId(doc.user);
      if (all.some((p, i) => i !== selfIdx && p.participantCode === doc.participantCode)) {
        throw createDuplicateError('participantCode');
      }
      if (all.some((p, i) => i !== selfIdx && String(p.user) === String(doc.user))) {
        throw createDuplicateError('user');
      }
    }
  });

  const AttendanceSession = buildModel('AttendanceSession', {
    defaults: { status: 'Active', closeReason: null, closedAt: null, closedBy: null, absentFinalized: false, notes: '' },
    beforeSave: (doc, all, selfIdx) => {
      doc.sessionCode = String(doc.sessionCode || '').trim().toUpperCase();
      doc.startedBy = normalizeId(doc.startedBy);
      if (doc.closedBy) doc.closedBy = normalizeId(doc.closedBy);
      if (doc.startedAt instanceof Date) doc.startedAt = doc.startedAt.toISOString();
      if (doc.scheduledDate instanceof Date) doc.scheduledDate = doc.scheduledDate.toISOString();
      if (doc.presentDeadline instanceof Date) doc.presentDeadline = doc.presentDeadline.toISOString();
      if (doc.expiresAt instanceof Date) doc.expiresAt = doc.expiresAt.toISOString();
      if (doc.closedAt instanceof Date) doc.closedAt = doc.closedAt.toISOString();

      if (all.some((s, i) => i !== selfIdx && s.sessionCode === doc.sessionCode)) {
        throw createDuplicateError('sessionCode');
      }
      if (all.some((s, i) => i !== selfIdx && s.qrToken === doc.qrToken)) {
        throw createDuplicateError('qrToken');
      }
      if (doc.status === 'Active' && all.some((s, i) => i !== selfIdx && s.status === 'Active')) {
        throw createDuplicateError('status');
      }
    }
  });

  const AttendanceRecord = buildModel('AttendanceRecord', {
    defaults: { scanTimestamp: null, elapsedSeconds: null, audit: {} },
    beforeSave: (doc, all, selfIdx) => {
      doc.session = normalizeId(doc.session);
      doc.participant = normalizeId(doc.participant);
      doc.user = normalizeId(doc.user);
      if (doc.scanTimestamp instanceof Date) doc.scanTimestamp = doc.scanTimestamp.toISOString();

      if (all.some((r, i) => i !== selfIdx && String(r.session) === String(doc.session) && String(r.participant) === String(doc.participant))) {
        throw createDuplicateError('session');
      }
    }
  });

  const ProgramSettings = buildModel('ProgramSettings', {
    defaults: {
      key: 'default',
      programName: 'Weekly Program',
      organizationName: 'Attendance Organization',
      scheduledDay: 1,
      scheduledTime: '09:00',
      timezone: 'UTC',
      location: 'Main Hall',
      description: 'Weekly scheduled program attendance session.',
      updatedBy: null
    }
  });
  ProgramSettings.getOrCreateDefault = async () => {
    let settings = await ProgramSettings.findOne({ key: 'default' });
    if (!settings) {
      settings = await ProgramSettings.create({ key: 'default' });
    }
    return settings;
  };

  return {
    store,
    User,
    Participant,
    AttendanceSession,
    AttendanceRecord,
    ProgramSettings
  };
}

module.exports = {
  createLocalModels
};
