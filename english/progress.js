// english/progress.js — серия, заморозки, XP и локальные даты.
// Только чистые функции: всё считается от переданного «сейчас» и часового пояса, поэтому легко проверяется.

const DAY_MS = 24 * 60 * 60 * 1000;
const FREEZE_EVERY = 7; // каждые 7 дней серии — одна заморозка
const MAX_FREEZES = 2;
const MILESTONES = [3, 7, 14, 30, 50, 100];

const XP = { voice: 10, text: 5, perfectBonus: 5, reviewCorrect: 2, reviewWrong: 1 };

// 'YYYY-MM-DD' в нужном часовом поясе (граница дня — местная полночь)
function localDate(now, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

const formatters = new Map();
function partsFormatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
    );
  }
  return formatters.get(timeZone);
}

// Местная дата, минуты от полуночи и день недели (0 — воскресенье): для расписания напоминаний
function localParts(now, timeZone) {
  const get = {};
  for (const part of partsFormatter(timeZone).formatToParts(now)) get[part.type] = part.value;
  const date = `${get.year}-${get.month}-${get.day}`;
  return {
    date,
    minutes: Number(get.hour) * 60 + Number(get.minute),
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
  };
}

// Сколько дней между двумя датами 'YYYY-MM-DD'
function dayDiff(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Засчитывает день практики.
 * prev: { streak, bestStreak, freezes, lastPracticeDate } (XP здесь не считаем).
 * Возвращает { stats, events, firstToday }. События: freeze_used, freeze_earned, milestone, streak_lost.
 * Заморозка спасает серию, только если пропущен ровно один день.
 */
function applyPractice(prev = {}, today) {
  const s = {
    streak: prev.streak || 0,
    bestStreak: prev.bestStreak || 0,
    freezes: prev.freezes || 0,
    lastPracticeDate: prev.lastPracticeDate || '',
  };
  const events = [];

  const gap = s.lastPracticeDate ? dayDiff(s.lastPracticeDate, today) : null;
  if (gap !== null && gap <= 0) return { stats: s, events, firstToday: false }; // сегодня уже засчитано (или часы «прыгнули»)

  if (gap === 1) {
    s.streak += 1;
  } else if (gap === 2 && s.freezes > 0) {
    s.freezes -= 1;
    s.streak += 1;
    events.push({ type: 'freeze_used' });
  } else {
    if (gap !== null && s.streak >= 3) events.push({ type: 'streak_lost', was: s.streak });
    s.streak = 1;
  }

  s.bestStreak = Math.max(s.bestStreak, s.streak);
  s.lastPracticeDate = today;

  if (s.streak % FREEZE_EVERY === 0 && s.freezes < MAX_FREEZES) {
    s.freezes += 1;
    events.push({ type: 'freeze_earned' });
  }
  if (MILESTONES.includes(s.streak)) events.push({ type: 'milestone', days: s.streak });

  return { stats: s, events, firstToday: true };
}

// Серия «на сегодня»: если она уже оборвалась, но новый день ещё не засчитан, показываем 0, а не старое число.
function currentStreak(stats, today) {
  if (!stats || !stats.lastPracticeDate) return 0;
  const gap = dayDiff(stats.lastPracticeDate, today);
  if (gap <= 1) return stats.streak || 0;
  if (gap === 2 && (stats.freezes || 0) > 0) return stats.streak || 0;
  return 0;
}

// XP за разбор: голос дороже текста, безошибочная речь даёт бонус.
function xpFor({ kind, analysis }) {
  let xp = kind === 'voice' ? XP.voice : XP.text;
  if (analysis.status === 'ok' && analysis.mistakes.length === 0) xp += XP.perfectBonus;
  return xp;
}

// Практикой считаем разбор, где она действительно говорила или писала, а не тишину и неразборчивое.
const countsAsPractice = (analysis) => analysis.status === 'ok' || analysis.status === 'not_english';

module.exports = {
  localDate,
  localParts,
  dayDiff,
  applyPractice,
  currentStreak,
  xpFor,
  countsAsPractice,
  XP,
  FREEZE_EVERY,
  MAX_FREEZES,
  MILESTONES,
};
