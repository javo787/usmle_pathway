// lib/morning.js — тексты утреннего приглашения и напоминаний. Чистые функции, без Telegram и базы.
const SITE_URL = 'https://usmle-pathway.vercel.app/';
const EXAMPLE = '«Саккизда немис тили 45 дақиқа, ўнда анатомия, кейин эллик Anki»';

const list = (tasks) => tasks.map((t, i) => `${t.done ? '✅' : `${i + 1}.`} ${String(t.text).replace(/^\d+\.\s*/, '')}`).join('\n');

const startButton = (date) => ({ inline_keyboard: [[{ text: '✅ Бошладим', callback_data: `checkin_${date}` }]] });

const series = (streak, what) =>
  streak > 0 ? `🔥 Серия: ${streak} кун. ${what} — ${streak + 1} бўлади.` : `🌱 ${what} — сериянинг 1-куни бўлади.`;

/** Сообщение в час подъёма: либо готовый план с кнопкой, либо просьба надиктовать его. */
function morningMessage({ date, dayName, tasks, streak, todayDone, goals }) {
  const hello = `🌅 Ассаламу алайкум! ${dayName} муборак!`;

  if (tasks.length) {
    const status = todayDone ? `🔥 Серия: ${streak} кун. Бугун ҳисобга ўтган.` : series(streak, '«Бошладим»ни боссангиз');
    return {
      text: `${hello}\n\n📋 Бугунги режангиз:\n${list(tasks)}\n\n${status}\n🎙️ Қўшмоқчи бўлсангиз, овозли хабар юборинг.`,
      keyboard: todayDone ? null : startButton(date),
    };
  }

  return {
    text:
      `${hello}\n\n🎙️ Бугунги режани овоз билан айтинг.\nМасалан: ${EXAMPLE}.\n` +
      `30 сония кетади: мен ёзиб бераман, сиз тугмани босасиз.\n\n${series(streak, 'Режа тузсангиз')}\n` +
      `🎯 Мақсад: немис тили ${goals.germanMinutes}+ дақ, Anki ${goals.anki}+, универ ${goals.uniHours}+ соат, намоз 5/5.`,
    keyboard: null,
  };
}

/** Напоминание, если день ещё не засчитан (9:00 и вечер). null — напоминать не о чем. */
function reminderMessage({ date, tasks, streak, todayDone }) {
  if (todayDone) return null;
  const risk = streak > 0 ? `🔥 Серия ${streak} кун узилиб қолмасин.` : '🌱 Серияни бугундан бошланг.';

  if (tasks.length) {
    return { text: `⏰ Режангиз тайёр, лекин ҳали бошламадингиз.\n\n${list(tasks)}\n\n${risk}`, keyboard: startButton(date) };
  }
  return { text: `⏰ Бугунги режа ҳали йўқ.\n🎙️ Овозли хабар юборинг, масалан: ${EXAMPLE}.\nЁки сайтда: ${SITE_URL}\n\n${risk}`, keyboard: null };
}

module.exports = { morningMessage, reminderMessage, SITE_URL };
