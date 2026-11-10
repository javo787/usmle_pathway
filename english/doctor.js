// english/doctor.js — проверка настройки перед запуском: переменные, Telegram, MongoDB, Gemini.
// Сетевые вызовы приходят снаружи (deps), поэтому логика проверяется тестами без сети.
// Секреты (токены, ключ, пароль из URI) в отчёт не попадают.
const { loadEnglishConfig } = require('./config');

const OK = 'ok';
const WARN = 'warn';
const FAIL = 'fail';

const ICON = { [OK]: '✅', [WARN]: '⚠️', [FAIL]: '❌' };

// Убирает из текста всё, что похоже на секреты: известные значения, токен бота в URL, пароль в URI MongoDB.
function redact(text, secrets = []) {
  let out = String(text == null ? '' : text);
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('***');
  }
  return out
    .replace(/(mongodb(?:\+srv)?:\/\/)[^@\s/]+@/gi, '$1***@')
    .replace(/\/bot\d+:[\w-]+/g, '/bot***')
    .replace(/AIza[\w-]{20,}/g, '***');
}

function validTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(new Date());
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * env: переменные окружения.
 * deps: { telegram: { getMe(token), getWebhookInfo(token) }, mongo: { check(uri) }, gemini: { check(cfg) } }
 * Возвращает { results: [{ status, name, detail, hint? }], failed }.
 */
async function runDoctor({ env, deps }) {
  const cfg = loadEnglishConfig(env);
  const mainToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const mongoUri = String(env.MONGODB_URI || '').trim();
  const secrets = [cfg.botToken, mainToken, cfg.geminiApiKey, mongoUri];
  const results = [];
  const add = (status, name, detail, hint) => results.push({ status, name, detail, ...(hint ? { hint } : {}) });
  const safe = (e) => redact((e && e.message) || e, secrets);

  // ── переменные ────────────────────────────────────────────────────────
  let tokenUsable = false;
  if (!cfg.botToken) {
    add(FAIL, 'ENGLISH_BOT_TOKEN', 'не задан', 'Создай бота в @BotFather и положи токен в ENGLISH_BOT_TOKEN.');
  } else if (cfg.botToken === mainToken) {
    add(FAIL, 'ENGLISH_BOT_TOKEN', 'совпадает с TELEGRAM_BOT_TOKEN', 'Нужен отдельный бот: два polling на одном токене ломают друг друга.');
  } else if (!/^\d{6,}:[\w-]{30,}$/.test(cfg.botToken)) {
    add(WARN, 'ENGLISH_BOT_TOKEN', 'формат необычный', 'Токен из BotFather выглядит как 123456789:AA… Проверь, что скопирован целиком.');
    tokenUsable = true;
  } else {
    add(OK, 'ENGLISH_BOT_TOKEN', 'задан, отличается от токена основного бота');
    tokenUsable = true;
  }

  if (cfg.allowedIds.size === 0) {
    add(WARN, 'Доступ', 'список пуст: бот ответит только на /id', 'Задай ENGLISH_ALLOWED_TG_IDS (её ID пришлёт команда /id).');
  } else {
    add(OK, 'Доступ', `разрешённых: ${cfg.allowedIds.size}`);
  }
  if (!cfg.adminId) {
    add(WARN, 'Админ', 'не задан', 'Задай ENGLISH_ADMIN_TG_ID или TELEGRAM_USER_ID: он нужен для будущей связи «она → ты».');
  }

  if (!cfg.geminiApiKey) add(FAIL, 'GEMINI_API_KEY', 'не задан', 'Без ключа разбор речи не работает.');
  else add(OK, 'GEMINI_API_KEY', `задан, модель ${cfg.geminiModel}`);

  if (!mongoUri) add(FAIL, 'MONGODB_URI', 'не задан', 'Нужна та же база, что у основного бота (или отдельная).');
  else add(OK, 'MONGODB_URI', 'задан');

  if (validTimeZone(cfg.timezone)) add(OK, 'Часовой пояс', cfg.timezone);
  else add(FAIL, 'Часовой пояс', `«${cfg.timezone}» не существует`, 'Задай ENGLISH_TIMEZONE, например Asia/Dushanbe.');

  add(OK, 'Напоминания', cfg.nudges ? 'включены (ENGLISH_NUDGES=off выключает)' : 'выключены');

  // ── Telegram ──────────────────────────────────────────────────────────
  if (!tokenUsable) {
    add(WARN, 'Telegram', 'пропущено: нет пригодного токена');
  } else {
    try {
      const me = await deps.telegram.getMe(cfg.botToken);
      add(OK, 'Telegram', `бот @${me.username} отвечает`);
      try {
        const hook = await deps.telegram.getWebhookInfo(cfg.botToken);
        if (hook && hook.url) {
          add(FAIL, 'Webhook', 'у бота установлен webhook, polling не получит сообщений', 'Сними его: https://api.telegram.org/bot<токен>/deleteWebhook');
        } else {
          add(OK, 'Webhook', 'не установлен (для polling так и нужно)');
        }
      } catch (e) {
        add(WARN, 'Webhook', `не удалось проверить: ${safe(e)}`);
      }
    } catch (e) {
      add(FAIL, 'Telegram', `токен не принят или нет сети: ${safe(e)}`, 'Проверь токен в @BotFather и доступ сервера к api.telegram.org.');
    }
  }

  // ── MongoDB ───────────────────────────────────────────────────────────
  if (!mongoUri) {
    add(WARN, 'MongoDB', 'пропущено: нет MONGODB_URI');
  } else {
    try {
      const info = await deps.mongo.check(mongoUri);
      add(OK, 'MongoDB', `подключение есть; профилей: ${info.users}, разборов: ${info.entries}`);
      const wanted = cfg.entryTtlDays * 24 * 60 * 60;
      if (info.ttl != null && info.ttl !== wanted) {
        add(WARN, 'TTL разборов', `в базе ${Math.round(info.ttl / 86400)} дн., в настройках ${cfg.entryTtlDays}`, 'Индекс создаётся при первом запуске. Измени его (collMod) или удали createdAt_1 в eng_entries.');
      }
    } catch (e) {
      add(FAIL, 'MongoDB', `не удалось подключиться: ${safe(e)}`, 'Проверь MONGODB_URI и белый список IP в Atlas.');
    }
  }

  // ── Gemini ────────────────────────────────────────────────────────────
  if (!cfg.geminiApiKey) {
    add(WARN, 'Gemini', 'пропущено: нет GEMINI_API_KEY');
  } else {
    try {
      const r = await deps.gemini.check(cfg);
      const modes = ['полная схема', 'без propertyOrdering', 'схема описана текстом'];
      if (r.mode > 0) {
        add(WARN, 'Gemini', `ответ получен за ${r.ms} мс, но API не принимает полную схему: режим «${modes[r.mode]}»`, 'Бот будет работать, но порядок полей не гарантирован. Стоит проверить модель (ENGLISH_GEMINI_MODEL).');
      } else if (r.mistakes === 0) {
        add(WARN, 'Gemini', `ответ получен за ${r.ms} мс, но в заведомо неверной фразе не найдено ошибок`, 'Проверь модель и прогони npm run english:try на живых примерах.');
      } else {
        add(OK, 'Gemini', `разбор работает: ${r.ms} мс, найдено ошибок: ${r.mistakes}, режим «${modes[r.mode]}»`);
      }
    } catch (e) {
      const code = e && e.code ? `${e.code}: ` : '';
      add(FAIL, 'Gemini', `разбор не удался: ${code}${safe(e)}`, 'Проверь ключ, модель и доступ сервера к generativelanguage.googleapis.com.');
    }
  }

  return { results, failed: results.some((r) => r.status === FAIL) };
}

function formatReport({ results }) {
  const lines = [];
  for (const r of results) {
    lines.push(`${ICON[r.status]} ${r.name}: ${r.detail}`);
    if (r.hint) lines.push(`   → ${r.hint}`);
  }
  const fails = results.filter((r) => r.status === FAIL).length;
  const warns = results.filter((r) => r.status === WARN).length;
  lines.push('');
  lines.push(
    fails
      ? `Итог: ошибок ${fails}, предупреждений ${warns}. Исправь ошибки и запусти снова.`
      : warns
        ? `Итог: можно запускать, предупреждений ${warns}.`
        : 'Итог: всё готово к запуску.'
  );
  return lines.join('\n');
}

module.exports = { runDoctor, formatReport, redact };
