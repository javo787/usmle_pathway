// cron/morningGreeting.js — в час подъёма: готовый план с кнопкой или просьба надиктовать его голосом.
const cron = require('node-cron');
const { CONFIG, ALLOWED_TG_IDS } = require('../config');
const { getTashkentDate, DAY_NAMES } = require('../utils/dates');
const { safeSend } = require('../utils/telegram');
const { getOrCreateLog } = require('../utils/dbHelpers');
const { getStreak } = require('../utils/checkin');
const { getTasks } = require('../lib/plan');
const { morningMessage } = require('../lib/morning');

const DEFAULT_WAKE = '05:55';
const CATCH_UP_MIN = 120; // бот перезапускался в час подъёма — сообщение всё равно придёт

let UserProfile, DayLog;
async function getModels() {
  if (!UserProfile) UserProfile = (await import('../models/UserProfile.js')).default;
  if (!DayLog) DayLog = (await import('../models/DayLog.js')).default;
}

async function greet(bot, masterEmail, now = getTashkentDate()) {
  await getModels();
  const profile = await UserProfile.findOne({ masterEmail });
  const [hour, minute] = (profile?.wakeUpTime || DEFAULT_WAKE).split(':').map(Number);
  const late = now.getHours() * 60 + now.getMinutes() - (hour * 60 + minute);
  if (late < 0 || late >= CATCH_UP_MIN) return;

  const log = await getOrCreateLog(masterEmail);
  if (log.morningGreetingSent) return;
  // Атомарная отметка: два запуска не отправят приветствие дважды.
  const claimed = await DayLog.updateOne(
    { _id: log._id, morningGreetingSent: { $ne: true } },
    { $set: { morningGreetingSent: true } }
  );
  if (!claimed.modifiedCount) return;

  const message = morningMessage({
    date: log.date,
    dayName: DAY_NAMES[now.getDay()],
    tasks: getTasks(log.toObject().planning),
    ...(await getStreak(masterEmail)),
    goals: profile?.goals || { germanMinutes: 45, anki: 50, uniHours: 4 },
  });
  for (const tgId of ALLOWED_TG_IDS) {
    // Без Markdown: в тексте задач могут быть символы разметки.
    await safeSend(bot, tgId, message.text, { parse_mode: undefined, reply_markup: message.keyboard || undefined });
  }
}

function scheduleMorningGreeting(bot) {
  cron.schedule('* * * * *', async () => {
    try {
      await greet(bot, 'javo.nur.2004@gmail.com');
    } catch (err) {
      console.error('Morning greeting error:', err.message);
    }
  }, { timezone: CONFIG.timezone });
}

module.exports = scheduleMorningGreeting;
module.exports.greet = greet;
