// lib/diagnose.js — из собранных фактов делает список "что сломано и что с этим делать".
const BOT_STALE_MIN = 3;

function minutesAgo(date, now) {
  return date ? Math.round((now - new Date(date).getTime()) / 60000) : null;
}

/** level: 'error' — не работает, 'warn' — стоит посмотреть. */
function diagnose({ mongo, siteEnv, bot, now = Date.now() }) {
  const problems = [];
  const add = (level, title, hint) => problems.push({ level, title, hint });

  for (const name of ['MONGODB_URI', 'GEMINI_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NEXTAUTH_SECRET']) {
    if (!siteEnv[name]) add('error', `Vercel: не задана ${name}`, 'Vercel → Project → Settings → Environment Variables, затем Redeploy.');
  }
  if (!mongo.ok) {
    add('error', 'MongoDB не отвечает', 'Проверьте кластер в MongoDB Atlas (не на паузе ли) и Network Access.');
    return problems;
  }

  if (!bot || !bot.seenAt) {
    add('error', 'Бот ни разу не присылал сигнал', 'Напишите боту «🏆 Стрик». Молчит: он не запущен. Отвечает без строки «Бугун…»: на сервере старый код, проверьте журнал последнего деплоя. Отвечает с этой строкой: у бота другая MONGODB_URI.');
    return problems;
  }
  const silent = minutesAgo(bot.seenAt, now);
  if (silent > BOT_STALE_MIN) {
    add('error', `Бот молчит ${silent} мин`, 'Откройте хостинг бота: процесс остановлен, уснул или упал. Посмотрите его логи и перезапустите.');
  }
  if (bot.telegramOk === false) {
    add('error', 'Telegram не принимает бота', `Проверьте TELEGRAM_BOT_TOKEN. ${bot.telegramError || ''}`.trim());
  }
  if (bot.env && !bot.env.GEMINI_API_KEY) add('error', 'Бот: не задана GEMINI_API_KEY', 'Добавьте переменную на сервере бота.');

  const polling = minutesAgo(bot.lastPollingErrorAt, now);
  if (polling !== null && polling < 10) {
    const twice = /409/.test(bot.lastPollingError || '');
    add(
      twice ? 'error' : 'warn',
      twice ? 'Запущено два экземпляра бота' : 'Бот теряет связь с Telegram',
      twice ? 'Один и тот же токен опрашивают два сервера (или сервер и ваш компьютер). Остановите лишний.' : bot.lastPollingError
    );
  }

  const failedAt = bot.lastVoiceErrorAt ? new Date(bot.lastVoiceErrorAt).getTime() : 0;
  const okAt = bot.lastVoiceOkAt ? new Date(bot.lastVoiceOkAt).getTime() : 0;
  if (failedAt > okAt) add('warn', 'Последнее голосовое не обработано', bot.lastVoiceError || 'См. журнал ниже.');
  if (!bot.userbot) add('warn', 'Юзербот не подключён', 'Сообщения близким по долгу не отправятся (USERBOT_SESSION, TELEGRAM_API_ID/HASH).');

  // Не поломка, но без ключа Groq подменить Gemini нечем.
  const noBackup = [!siteEnv.GROQ_API_KEY && 'Vercel', bot.env && !bot.env.GROQ_API_KEY && 'сервере бота'].filter(Boolean);
  if (noBackup.length) {
    add('warn', 'Нет запасного провайдера ИИ', `Добавьте GROQ_API_KEY на: ${noBackup.join(' и ')}. Ключ бесплатный: console.groq.com → API Keys.`);
  }

  return problems;
}

module.exports = { diagnose, BOT_STALE_MIN };
