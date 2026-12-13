// lib/syslog.js — журнал и "пульс" бота в MongoDB, чтобы раздел "Тизим текшируви" на сайте
// видел, что происходит на сервере бота. Секреты вырезаются до записи.
const mongoose = require('mongoose');
const util = require('util');

const LOGS = 'system_logs';
const STATE = 'system_state';
const KEEP_DAYS = 7;

function redact(value) {
  return String(value == null ? '' : value)
    .replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, 'mongodb$1://***')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, 'AIza***')
    .replace(/gsk_[0-9A-Za-z]{20,}/g, 'gsk_***')
    .replace(/(bot)?\d{6,}:[A-Za-z0-9_-]{30,}/g, '$1***')
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_***')
    .replace(/([?&](key|token|secret)=)[^&\s"']+/gi, '$1***');
}

const ready = () => mongoose.connection.readyState === 1;

async function writeLog(source, level, message) {
  if (!ready()) return;
  await mongoose.connection.db
    .collection(LOGS)
    .insertOne({ source, level, message: redact(message).slice(0, 2000), ts: new Date() });
}

async function setState(fields, id = 'bot') {
  if (!ready()) return;
  try {
    await mongoose.connection.db.collection(STATE).updateOne({ _id: id }, { $set: fields }, { upsert: true });
  } catch {
    // диагностика не должна ронять бота
  }
}

/** Копирует console.warn/error в базу. Старые записи удаляет сама MongoDB (TTL). */
function captureConsole(source) {
  mongoose.connection.db
    .collection(LOGS)
    .createIndex({ ts: 1 }, { expireAfterSeconds: KEEP_DAYS * 86400 })
    .catch(() => {});

  for (const level of ['warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      // Здесь нельзя вызывать console.*: получится рекурсия.
      writeLog(source, level, util.format(...args)).catch(() => {});
    };
  }
}

module.exports = { redact, writeLog, setState, captureConsole, LOGS, STATE, KEEP_DAYS };
