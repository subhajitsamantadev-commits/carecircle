const fs = require('fs');
const path = require('path');
const { generateDemoData } = require('./seed');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'carecircle-db.json');

let inMemoryDb = null;

// Debounced write state (avoids rewriting the whole file on every single change)
let writeTimer = null;
let dirty = false;
let writing = false;

/**
 * Ensure data directory exists
 */
function ensureDirectoryExists() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    // Ignore transient mkdir error if directory already exists
    if (!fs.existsSync(DATA_DIR)) {
      console.warn('[DB] Warning ensuring directory:', err.message);
    }
  }
}

/**
 * Initialize and AUTO-SEED demo data on every start
 */
function initDb() {
  ensureDirectoryExists();
  console.log('[DB] Initializing database: Auto-seeding fresh demo data on startup...');
  const seedData = generateDemoData();
  inMemoryDb = seedData;
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(seedData, null, 2), 'utf8');
    console.log('[DB] Database seeded successfully at', DB_FILE);
  } catch (err) {
    console.warn('[DB] Warning writing DB to disk (running in memory):', err.message);
  }
  return inMemoryDb;
}

/**
 * Read DB from memory or file
 */
function getDb() {
  if (!inMemoryDb) {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        inMemoryDb = JSON.parse(raw);
      } catch (err) {
        console.error('[DB] Failed reading DB file, re-seeding:', err.message);
        return initDb();
      }
    } else {
      return initDb();
    }
  }
  return inMemoryDb;
}

/**
 * Write the in-memory DB to disk without blocking the server
 */
async function flushToDisk() {
  if (writing || !dirty || !inMemoryDb) return;
  writing = true;
  dirty = false;
  try {
    ensureDirectoryExists();
    await fs.promises.writeFile(DB_FILE, JSON.stringify(inMemoryDb), 'utf8');
  } catch (err) {
    console.warn('[DB] Persistent disk write warning (operating in-memory):', err.message);
  } finally {
    writing = false;
    if (dirty) scheduleWrite();
  }
}

/**
 * Schedule a single disk write shortly after the latest change
 */
function scheduleWrite() {
  dirty = true;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    flushToDisk();
  }, 300);
  writeTimer.unref();
}

/**
 * Write any pending changes immediately (used when the process exits)
 */
function flushSync() {
  if (!dirty || !inMemoryDb) return;
  dirty = false;
  try {
    ensureDirectoryExists();
    fs.writeFileSync(DB_FILE, JSON.stringify(inMemoryDb), 'utf8');
  } catch (err) {
    console.warn('[DB] Flush warning:', err.message);
  }
}

process.on('exit', flushSync);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

/**
 * Save DB state (memory is updated immediately, disk write is debounced)
 */
function saveDb(data) {
  inMemoryDb = data;
  scheduleWrite();
  return inMemoryDb;
}

/**
 * Append an activity audit entry
 */
function addActivityLog(action, description, performedBy = 'system', category = 'general') {
  const db = getDb();
  if (!db.activityLogs) {
    db.activityLogs = [];
  }
  const entry = {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    action,
    description,
    performedBy,
    category
  };
  db.activityLogs.unshift(entry);
  // Keep last 150 items to manage file size
  if (db.activityLogs.length > 150) {
    db.activityLogs = db.activityLogs.slice(0, 150);
  }
  saveDb(db);
  return entry;
}

/**
 * Check if a reminder has already been logged to avoid duplicates
 */
function hasReminderBeenSent(reminderType, targetId, date, timeSlot = '') {
  const db = getDb();
  if (!db.reminderLogs) return false;
  return db.reminderLogs.some((log) => {
    return (
      log.reminderType === reminderType &&
      log.targetId === targetId &&
      log.date === date &&
      (timeSlot ? log.timeSlot === timeSlot : true)
    );
  });
}

/**
 * Record a sent/simulated reminder
 */
function logReminder(reminderData) {
  const db = getDb();
  if (!db.reminderLogs) {
    db.reminderLogs = [];
  }
  const entry = {
    id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sentAt: new Date().toISOString(),
    ...reminderData
  };
  db.reminderLogs.unshift(entry);
  // Keep the most recent 500 reminder logs so the database does not grow forever
  if (db.reminderLogs.length > 500) {
    db.reminderLogs = db.reminderLogs.slice(0, 500);
  }
  saveDb(db);
  return entry;
}

module.exports = {
  initDb,
  getDb,
  saveDb,
  addActivityLog,
  hasReminderBeenSent,
  logReminder,
  DB_FILE
};
