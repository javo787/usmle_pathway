// english/nudges.js — когда и о чём напоминать. Решения принимают чистые функции (легко проверять во времени),
// отправка и состояние — в scheduler.js и store.js.
//
// Принципы: не мешать (тихие часы, не больше 3 в день, ни одного напоминания, если сегодня уже занималась),
// не давить (чем дольше пауза, тем реже, без упрёков) и не повторяться (несколько вариантов текста на тип).
const texts = require('./texts');
const { localParts, localDate, dayDiff } = require('./progress');
const { hintFor, SESSION_SIZE } = require('./srs');

const DAY_MS = 24 * 60 * 60 * 1000;

// Слоты по числу напоминаний в день (местное время). Выбирается в /settings, по умолчанию 2.
const SLOTS = { 1: ['19:00'], 2: ['11:00', '19:30'], 3: ['11:00', '15:30', '20:00'] };
const ALL_SLOTS = [...new Set(Object.values(SLOTS).flat())];
const QUIET = { from: 9 * 60, to: 22 * 60 }; // пишем только с 09:00 до 22:00
const CATCH_UP_MIN = 90; // слот можно отправить с опозданием (после перезапуска), но не позже
const WEEKLY = { weekday: 0, time: '18:00' }; // воскресенье, 18:00

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const isMuted = (settings, now) => !!(settings.mutedUntil && new Date(settings.mutedUntil) > now);

/**
 * Пора ли напомнить. user: профиль (settings, stats, nudge, createdAt). Возвращает null или
 * { date, slot, silence, isLastSlot }, где silence — дней без практики (или со знакомства, если практики не было).
 */
function planNudge({ user, now, tz }) {
  const settings = user.settings || {};
  if (settings.nudges === false || isMuted(settings, now)) return null;

  const { date, minutes } = localParts(now, tz);
  if (minutes < QUIET.from || minutes >= QUIET.to) return null;

  const stats = user.stats || {};
  if (stats.lastPracticeDate === date) return null; // сегодня уже занималась: не мешаем

  const createdDate = user.createdAt ? localDate(new Date(user.createdAt), tz) : null;
  if (!stats.lastPracticeDate && createdDate === date) return null; // в день знакомства не пишем

  const anchor = stats.lastPracticeDate || createdDate || date;
  const silence = Math.max(0, dayDiff(anchor, date));

  const nudge = user.nudge || {};
  const sinceLastDays = nudge.lastAt ? (now - new Date(nudge.lastAt)) / DAY_MS : Infinity;
  if (silence >= 14 && sinceLastDays < 6.5) return null; // долгая пауза: раз в неделю
  if (silence >= 7 && silence < 14 && sinceLastDays < 2.5) return null; // раз в ~3 дня

  const perDay = [1, 2, 3].includes(settings.perDay) ? settings.perDay : 2;
  const slots = silence >= 3 ? SLOTS[perDay].slice(0, 1) : SLOTS[perDay]; // после 3 дней молчания — раз в день
  const sent = nudge.date === date ? nudge.sentSlots || [] : [];
  const slot = slots.find((s) => !sent.includes(s) && minutes >= toMin(s) && minutes < toMin(s) + CATCH_UP_MIN);
  if (!slot) return null;

  return { date, slot, silence, isLastSlot: slot === slots[slots.length - 1] };
}

// О чём напомнить: после паузы — «скучаю»; вечером при живой серии — спасти серию (это горит сегодня);
// затем «как прошло?» про её план (может подождать до завтра); иначе слово на повторение или вопрос для разговора.
function pickType(plan, { dueCount = 0, streak = 0, followUp = null } = {}) {
  if (plan.silence >= 3) return 'comeback';
  if (plan.isLastSlot && streak >= 2) return 'streak';
  if (followUp) return 'followup';
  return dueCount > 0 ? 'review' : 'talk';
}

// Недельный отчёт: воскресенье 18:00, если за последнюю неделю была хоть одна практика (иначе молчим, без упрёков).
function planWeekly({ user, now, tz }) {
  const settings = user.settings || {};
  if (settings.nudges === false || isMuted(settings, now)) return null;

  const { date, minutes, weekday } = localParts(now, tz);
  if (weekday !== WEEKLY.weekday) return null;
  const start = toMin(WEEKLY.time);
  if (minutes < start || minutes >= start + CATCH_UP_MIN) return null;
  if (user.weekly && user.weekly.lastDate === date) return null;

  const last = user.stats && user.stats.lastPracticeDate;
  if (!last || dayDiff(last, date) > 6) return null;
  return { date };
}

// Вариант текста, не равный предыдущему того же типа. Ключ «тип:номер» хранится в профиле.
function pickTemplate(type, lastKey, rnd = Math.random) {
  const count = texts.nudge[type].length;
  let index = Math.floor(rnd() * count);
  if (count > 1 && lastKey === `${type}:${index}`) index = (index + 1) % count;
  return `${type}:${index}`;
}

const button = (text, data) => ({ text, callback_data: data });

/**
 * Собирает напоминание: { text (HTML), markup }.
 * review: само слово как вопрос; talk: вопрос для разговора; streak и comeback — короткое сообщение.
 * Кнопки: «Бугун бас» (больше сегодня не писать), «3 кун жим» (пауза), «Савол бер» (вопрос сейчас).
 */
function buildNudge({ type, key, streak = 0, card = null, prompt = null, fact = null }) {
  const index = Number(key.split(':')[1]) || 0;
  const intro = texts.nudge[type][index]({ streak, fact });
  const snooze = button(texts.buttons.snooze, 'nd:snooze');

  if (type === 'review') {
    const body = texts.reviewCard({ n: 1, total: SESSION_SIZE, uz: card.uz, hint: hintFor(card.word) });
    return {
      text: `${intro}\n\n${body}`,
      markup: { inline_keyboard: [[button(texts.buttons.show, `rv:sh:${card.id}:0`)], [snooze]] },
    };
  }
  if (type === 'talk') {
    return { text: `${intro}\n\n${texts.talk(prompt)}`, markup: { inline_keyboard: [[snooze]] } };
  }
  if (type === 'followup') {
    return { text: intro, markup: { inline_keyboard: [[snooze]] } };
  }
  if (type === 'streak') {
    return { text: intro, markup: { inline_keyboard: [[button(texts.buttons.askQuestion, 'nd:talk'), snooze]] } };
  }
  return {
    text: intro,
    markup: { inline_keyboard: [[button(texts.buttons.askQuestion, 'nd:talk'), button(texts.buttons.mute3, 'nd:mute3')]] },
  };
}

// Новое состояние напоминаний после отправки: какие слоты сегодня уже были, когда и что отправили.
function nextNudgeState(user, plan, type, key, now) {
  const nudge = user.nudge || {};
  const sameDay = nudge.date === plan.date;
  return {
    date: plan.date,
    sentSlots: [...(sameDay ? nudge.sentSlots || [] : []), plan.slot],
    lastAt: now,
    lastType: type,
    lastTemplate: key,
  };
}

module.exports = {
  SLOTS,
  ALL_SLOTS,
  QUIET,
  CATCH_UP_MIN,
  WEEKLY,
  planNudge,
  pickType,
  planWeekly,
  pickTemplate,
  buildNudge,
  nextNudgeState,
};
