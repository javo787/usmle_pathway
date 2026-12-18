// cron/heartbeat.js — раз в минуту бот отмечается в базе, что он жив и что у него настроено.
const { setState, redact } = require('../lib/syslog');
const { getModels } = require('../ai/core');

// Только "задано / не задано" — значения переменных никуда не пишутся.
const ENV_NAMES = [
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_USER_ID', 'MONGODB_URI', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'GROQ_API_KEY', 'GROQ_MODEL', 'RENDER_EXTERNAL_URL',
  'TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'USERBOT_SESSION', 'NUKE_CONTACTS', 'ENGLISH_BOT_TOKEN',
  'SNOW_CONTACTS',
];

function startHeartbeat(bot, { userbot, englishBot }) {
  const beat = async () => {
    const state = {
      seenAt: new Date(),
      uptimeSec: Math.round(process.uptime()),
      node: process.version,
      models: getModels(),
      userbot: !!userbot,
      englishBot: !!englishBot,
      env: Object.fromEntries(ENV_NAMES.map((n) => [n, !!process.env[n]])),
    };
    try {
      const me = await bot.getMe();
      Object.assign(state, { telegramOk: true, botName: me.username, telegramError: '' });
    } catch (e) {
      Object.assign(state, { telegramOk: false, telegramError: redact(e.message).slice(0, 300) });
    }
    await setState(state);
  };

  beat();
  setInterval(beat, 60_000).unref();
}

module.exports = startHeartbeat;
