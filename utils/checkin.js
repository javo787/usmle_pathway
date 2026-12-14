// utils/checkin.js — серия и отметка «я сегодня здесь» на стороне бота.
const { computeStreak } = require('../lib/streak');
const { getToday } = require('./dates');
const { getCurrentLevel } = require('./streakLevels');

let DayLog;
async function getModels() {
  if (!DayLog) DayLog = (await import('../models/DayLog.js')).default;
}

async function getStreak(masterEmail) {
  await getModels();
  const date = getToday();
  const logs = await DayLog.find({ userId: masterEmail, date: { $lte: date } })
    .sort({ date: -1 })
    .limit(400)
    .select('date planning checkInAt streakReset')
    .lean();
  return computeStreak(logs, date);
}

/** Отмечает день и сохраняет log. text — что ответить про серию (пусто, если на сегодня нет задач). */
async function checkIn(masterEmail, log) {
  const before = await getStreak(masterEmail);
  if (!log.checkInAt) log.checkInAt = new Date();
  await log.save();
  const after = await getStreak(masterEmail);

  if (!after.todayDone) return { ...after, text: '' };
  let text = `🔥 Серия: ${after.streak} кун.`;
  if (!before.todayDone) {
    text += ' Бугун ҳисобга ўтди!';
    const level = getCurrentLevel(after.streak);
    if (after.streak > 1 && level.name !== getCurrentLevel(after.streak - 1).name) {
      text += `\n${level.emoji} Янги даража: ${level.name}!`;
    }
  }
  return { ...after, text };
}

module.exports = { getStreak, checkIn };
