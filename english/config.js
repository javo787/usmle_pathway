// english/config.js — настройки английского бота. Всё из env, секретов в коде нет.

// "123, 456,abc" -> ["123", "456"]
function parseIds(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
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
  };
}

module.exports = { loadEnglishConfig, parseIds };
