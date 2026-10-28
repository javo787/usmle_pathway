// english/standalone.js — запуск английского бота отдельным процессом (npm run english).
// Удобно для локальной разработки: основной бот при этом не стартует
// (а в нём cron-задачи и юзербот, которые локально включать не стоит).
// Health-check HTTP здесь нет: если понадобится отдельный web-сервис, добавим вместе с деплоем.
require('dotenv').config();
const connectDB = require('../db/connection');
const { startEnglishBot } = require('./index');

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

(async () => {
  if (!process.env.MONGODB_URI) {
    console.error('❌ MONGODB_URI не задан');
    process.exit(1);
  }
  await connectDB(process.env.MONGODB_URI);

  const bot = startEnglishBot();
  if (!bot) {
    console.error(
      '❌ Английский бот не запущен — проверь ENGLISH_BOT_TOKEN (он должен отличаться от TELEGRAM_BOT_TOKEN)'
    );
    process.exit(1);
  }
})();
