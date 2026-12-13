// english/index.js — точка входа английского бота.
const TelegramBot = require('node-telegram-bot-api');
const { loadEnglishConfig } = require('./config');
const registerHandlers = require('./handlers');

// Gemini создаётся при первом разборе: без ключа бот всё равно стартует (/start, /talk, /id работают).
function createDefaultAnalyze(cfg) {
  let generateJson = null;
  return async (input) => {
    if (!generateJson) {
      const { createJsonGenerator, withFallback } = require('./ai/gemini');
      const primary = createJsonGenerator({ apiKey: cfg.geminiApiKey, model: cfg.geminiModel });
      generateJson = withFallback(primary, { model: cfg.geminiModel });
    }
    return require('./ai/analyze').analyze(input, { generateJson });
  };
}

/**
 * Запускает бота. Возвращает экземпляр или null, если бот не запущен
 * (нет токена, токен совпал с основным ботом).
 * Из-за конфигурации не бросает: основной бот не должен падать.
 *
 * opts (для тестов): env, BotClass, store, analyze, fetchAudio, scheduler.
 */
function startEnglishBot(opts = {}) {
  const env = opts.env || process.env;
  const cfg = loadEnglishConfig(env);

  if (!cfg.botToken) {
    console.log('[english] ENGLISH_BOT_TOKEN не задан — английский бот выключен');
    return null;
  }
  if (cfg.botToken === String(env.TELEGRAM_BOT_TOKEN || '').trim()) {
    // Два polling-процесса на одном токене отбирают апдейты друг у друга и ломают основной бот.
    console.error(
      '[english] ENGLISH_BOT_TOKEN совпадает с TELEGRAM_BOT_TOKEN — нужен отдельный бот из BotFather. Не запускаю.'
    );
    return null;
  }
  if (cfg.allowedIds.size === 0) {
    console.warn(
      '[english] Нет разрешённых (ENGLISH_ALLOWED_TG_IDS / ENGLISH_ADMIN_TG_ID) — бот отвечает только на /id'
    );
  }
  if (!cfg.geminiApiKey && !opts.analyze) {
    console.warn('[english] GEMINI_API_KEY не задан — разбор сообщений работать не будет');
  }

  const BotClass = opts.BotClass || TelegramBot;
  const ctx = {
    cfg,
    store: opts.store || require('./store'),
    analyze: opts.analyze || createDefaultAnalyze(cfg),
    fetchAudio: opts.fetchAudio || require('./telegramFile').fetchAudio,
  };

  const bot = new BotClass(cfg.botToken, { polling: true });
  bot.on('polling_error', (err) => {
    if (err.code !== 'EFATAL') console.error('[english] polling error:', err.code, err.message);
  });

  registerHandlers(bot, ctx);

  // Напоминания. С подставным ботом (в тестах) планировщик не стартует, если его не передали явно.
  const startJobs =
    opts.scheduler !== undefined ? opts.scheduler : opts.BotClass ? false : require('./scheduler').startScheduler;
  if (cfg.nudges && startJobs) {
    startJobs(bot, ctx);
    console.log('[english] напоминания включены');
  }

  console.log(`[english] бот запущен (разрешённых: ${cfg.allowedIds.size})`);
  return bot;
}

module.exports = { startEnglishBot };
