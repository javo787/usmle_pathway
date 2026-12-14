// lib/streak.js — серия дней подряд. Считается из самих дней, отдельного счётчика нет:
// раньше счётчик лежал в поле, которого не было в схеме, и в базу не попадал.
const { getTasks } = require('./plan');

/**
 * День в серии: на него есть план, и человек в этот день отметился.
 * Перенесённый со вчера план сам по себе не считается: нужна кнопка «Бошладим» или выполненная задача.
 */
function countsDay(log) {
  const planning = log && log.planning;
  const tasks = getTasks(planning).filter((t) => String(t.text || '').trim());
  if (!tasks.length) return false;
  return !planning.carried || !!log.checkInAt || tasks.some((t) => t.done);
}

function previousDate(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Дни подряд, заканчивая сегодняшним. Пока сегодня не отмечено, серия по вчера ещё жива.
 * streakReset (кнопка «Срыв») обрывает серию на этом дне.
 */
function computeStreak(logs, today) {
  const byDate = new Map(logs.map((log) => [log.date, log]));
  const current = byDate.get(today);
  if (current && current.streakReset) return { streak: 0, todayDone: false };

  const todayDone = countsDay(current);
  let streak = todayDone ? 1 : 0;
  for (let date = previousDate(today); ; date = previousDate(date)) {
    const log = byDate.get(date);
    if (!log || log.streakReset || !countsDay(log)) break;
    streak += 1;
  }
  return { streak, todayDone };
}

module.exports = { computeStreak, countsDay, previousDate };
