// english/scripts/doctor.js — проверка перед запуском: npm run english:doctor
// Читает переменные из окружения (или .env), по очереди проверяет Telegram, MongoDB и Gemini
// и печатает понятный отчёт. Код выхода 1, если есть ошибки.
require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const { runDoctor, formatReport } = require('../doctor');
const { createJsonGenerator } = require('../ai/gemini');
const { analyze } = require('../ai/analyze');

const telegram = (token, method) =>
  axios.get(`https://api.telegram.org/bot${token}/${method}`, { timeout: 10000 }).then((r) => r.data.result);

const deps = {
  telegram: {
    getMe: (token) => telegram(token, 'getMe'),
    getWebhookInfo: (token) => telegram(token, 'getWebhookInfo'),
  },

  mongo: {
    async check(uri) {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
      try {
        const db = mongoose.connection.db;
        await db.admin().ping();
        const users = await db.collection('eng_users').countDocuments();
        const entries = await db.collection('eng_entries').countDocuments();
        let ttl = null;
        try {
          const indexes = await db.collection('eng_entries').indexes();
          const withTtl = indexes.find((i) => i.expireAfterSeconds != null);
          ttl = withTtl ? withTtl.expireAfterSeconds : null;
        } catch (_) {
          // коллекции ещё нет: это нормально до первого разбора
        }
        return { users, entries, ttl };
      } finally {
        await mongoose.disconnect();
      }
    },
  },

  gemini: {
    // Настоящий короткий разбор заведомо неверной фразы: проверяет ключ, модель и схему ответа
    async check(cfg) {
      const generateJson = createJsonGenerator({ apiKey: cfg.geminiApiKey, model: cfg.geminiModel });
      const started = Date.now();
      const { analysis } = await analyze(
        { kind: 'text', text: 'I very like pizza and yesterday I go to cinema.', history: [], level: cfg.level },
        { generateJson }
      );
      return { ms: Date.now() - started, mode: generateJson.getMode(), mistakes: analysis.mistakes.length };
    },
  },
};

runDoctor({ env: process.env, deps })
  .then((report) => {
    console.log(formatReport(report));
    process.exit(report.failed ? 1 : 0);
  })
  .catch((e) => {
    console.error('❌ Диагностика не удалась:', e.message);
    process.exit(1);
  });
