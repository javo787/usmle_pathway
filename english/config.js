// english/config.js — настройки английского бота. Всё из env, секретов в коде нет.

// "123, 456,abc" -> ["123", "456"]
function parseIds(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}

function intFromEnv(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function loadEnglishConfig(env = process.env) {
  // Админ — ты (Javo). Если отдельный ID не задан, берём владельца основного бота.
  const adminId =
    parseIds(env.ENGLISH_ADMIN_TG_ID)[0] || parseIds(env.TELEGRAM_USER_ID)[0] || null;

  // Админ всегда в списке разрешённых.
  const allowedIds = new Set(parseIds(env.ENGLISH_ALLOWED_TG_IDS));
  if (adminId) allowedIds.add(adminId);

  return {
    botToken: String(env.ENGLISH_BOT_TOKEN || '').trim(),
    adminId,
    allowedIds,
    geminiApiKey: String(env.GEMINI_API_KEY || '').trim(), // тот же ключ, что у основного бота
    geminiModel: String(env.ENGLISH_GEMINI_MODEL || 'gemini-2.5-flash').trim(),
    dailyLimit: intFromEnv(env.ENGLISH_DAILY_LIMIT, 40, 1, 500), // разборов на человека за 24 часа
    maxVoiceSec: intFromEnv(env.ENGLISH_MAX_VOICE_SEC, 120, 10, 600),
    entryTtlDays: intFromEnv(env.ENGLISH_ENTRY_TTL_DAYS, 30, 1, 365), // сколько хранить тексты разборов
    timezone: String(env.ENGLISH_TIMEZONE || 'Asia/Dushanbe').trim(), // граница дня для серии
    nudges: String(env.ENGLISH_NUDGES || 'on').trim().toLowerCase() !== 'off', // ENGLISH_NUDGES=off выключает напоминания
    level: 'A2-B1', // стартовая оценка уровня; в PR-2 станет настройкой профиля
  };
}

module.exports = { loadEnglishConfig, parseIds };
