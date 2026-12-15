// cron/snowAlert.js — первый снег зимы: юзербот пишет от вашего имени (по умолчанию стишок-приглашение).
// Раз в 2 минуты проверяет погоду в Душанбе и Хўжанде. Отправляет один раз за зиму и только днём.
// Кому писать — SNOW_CONTACTS (через запятую, лучше @username). Не задан: задача не запускается.
const cron = require('node-cron');
const mongoose = require('mongoose');
const { CONFIG, ALLOWED_TG_IDS } = require('../config');
const { safeSend } = require('../utils/telegram');
const snow = require('../lib/snow');

const COLLECTION = 'snow';
const MAX_TEXT = 3500;
const col = () => mongoose.connection.db.collection(COLLECTION);

// Один «снежный» проход ничего не значит: зима тратится на первое же отправленное сообщение.
// Пишем, только если снег виден и в предыдущем проходе (в пределах CONFIRM_WINDOW_MS).
const CONFIRM_WINDOW_MS = 10 * 60 * 1000;
const CHECK_EVERY = '*/2 * * * *'; // Open-Meteo обновляет «текущее» раз в 15 минут: чаще смысла нет
const VERIFY_AFTER_MS = 5 * 60 * 1000; // через 5 минут после отправки смотрим, что сообщение на месте
const defaultSeen = { at: null };

let activeUserbot = null;
const getUserbot = () => activeUserbot;

const parseContacts = (value) => String(value || '').split(/[,\s]+/).filter(Boolean);

async function getMessageText() {
  const doc = await col().findOne({ _id: 'text' });
  return (doc && doc.text) || snow.DEFAULT_TEXT;
}

/** null — вернуть стандартный текст. */
async function setMessageText(text) {
  if (text == null) return col().deleteOne({ _id: 'text' });
  return col().updateOne({ _id: 'text' }, { $set: { text } }, { upsert: true });
}

const getSeasonState = () => col().findOne({ _id: 'season' });

/** Одна запись на зиму. Атомарно: два процесса не отправят сообщение дважды. */
async function claim(key, now, cities) {
  try {
    const res = await col().updateOne(
      { _id: 'season', season: { $ne: key } },
      { $set: { season: key, claimedAt: now, cities } },
      { upsert: true }
    );
    return res.modifiedCount > 0 || res.upsertedCount > 0;
  } catch (e) {
    if (e.code === 11000) return false; // уже отправляли в эту зиму
    throw e;
  }
}

const release = (key) => col().updateOne({ _id: 'season', season: key }, { $set: { season: null } });

/** Запоминаем, что и кому отправили, чтобы проверить через 5 минут (переживает перезапуск сервера). */
const scheduleVerify = (key, now, contacts, text) =>
  col().updateOne(
    { _id: 'verify' },
    { $set: { season: key, sentAt: now, due: new Date(now.getTime() + VERIFY_AFTER_MS), contacts, text, done: false } },
    { upsert: true }
  );

/** Исходящее сообщение с нашим текстом появилось в чате после отправки? */
async function isInChat(userbot, contact, text, sentAt) {
  const messages = await userbot.getMessages(contact, { limit: 10 });
  const since = new Date(sentAt).getTime() - 60 * 1000;
  return messages.some((m) => m.out && String(m.message || '').trim() === text.trim() && m.date * 1000 >= since);
}

/**
 * Через 5 минут после отправки: сообщение на месте? Нет — отправляем ещё раз (один раз).
 * Не смогли проверить (ошибка чтения) — не повторяем, чтобы не продублировать, просто сообщаем.
 */
async function verifyDelivery({ userbot, now, notify }) {
  const doc = await col().findOne({ _id: 'verify' });
  if (!doc || doc.done || now < new Date(doc.due)) return null;
  const won = await col().updateOne({ _id: 'verify', done: false }, { $set: { done: true } });
  if (!(won.modifiedCount > 0)) return null; // другой проход уже занялся проверкой

  const ok = [];
  const resent = [];
  const unknown = [];
  const lost = [];
  for (const contact of doc.contacts) {
    try {
      if (await isInChat(userbot, contact, doc.text, doc.sentAt)) {
        ok.push(contact);
        continue;
      }
    } catch (e) {
      unknown.push(`${contact}: ${e.message}`);
      continue;
    }
    try {
      await userbot.sendMessage(contact, { message: doc.text });
      resent.push(contact);
    } catch (e) {
      lost.push(`${contact}: ${e.message}`);
    }
  }
  const lines = [];
  if (ok.length) lines.push(`✅ 5 дақиқадан кейин текширилди: хабар чатда турибди (${ok.join(', ')}).`);
  if (resent.length) lines.push(`⚠️ Хабар чатда топилмади, қайта юбордим: ${resent.join(', ')}.`);
  if (unknown.length) lines.push(`❓ Текшириб бўлмади (қайта юбормадим): ${unknown.join('; ')}.`);
  if (lost.length) lines.push(`❌ Қайта юбориб бўлмади: ${lost.join('; ')}.`);
  await notify(lines.join('\n'));
  return resent.length || lost.length || unknown.length ? 'unverified' : 'verified';
}

/** Один проход. Возвращает, что произошло: удобно для тестов и журнала. */
async function tick({
  bot,
  userbot,
  contacts,
  now = new Date(),
  timeZone = CONFIG.timezone,
  getWeather = snow.fetchWeather,
  seen = defaultSeen,
  notify = (text) => Promise.all(ALLOWED_TG_IDS.map((id) => safeSend(bot, id, text, { parse_mode: undefined }))),
}) {
  try {
    await verifyDelivery({ userbot, now, notify }); // в любое время суток и в любой сезон
  } catch (e) {
    console.error('[snow] проверка доставки:', e.message);
  }
  const key = snow.seasonKey(now, timeZone);
  if (key === null) return 'off-season';
  if (!snow.isDaytime(now, timeZone)) return 'quiet';
  const state = await getSeasonState();
  if (state && state.season === key) return 'already'; // эту зиму уже написали: погоду больше не спрашиваем

  let weather;
  try {
    weather = await getWeather();
  } catch (e) {
    console.warn(`[snow] погода недоступна: ${e.message}`);
    return 'no-weather';
  }
  const snowing = weather.filter((w) => w.snowing);
  if (!snowing.length) {
    seen.at = null;
    return 'no-snow';
  }
  if (seen.at === null || now - seen.at > CONFIRM_WINDOW_MS) {
    seen.at = now;
    return 'confirming'; // увидели снег впервые: подождём следующий проход
  }
  seen.at = now;
  if (!(await claim(key, now, snowing.map((w) => w.city)))) return 'already';

  const message = await getMessageText();
  const delivered = [];
  const failed = [];
  for (const contact of contacts) {
    try {
      await userbot.sendMessage(contact, { message });
      delivered.push(contact);
    } catch (e) {
      failed.push(`${contact}: ${e.message}`);
    }
  }

  const where = snowing.map(snow.describe).join(', ');
  if (!delivered.length) {
    await release(key); // ничего не ушло: попробуем в следующий проход
    console.error(`[snow] не отправлено: ${failed.join('; ')}`);
    // Сообщаем один раз за зиму, чтобы не писать каждые 2 минуты.
    const first = await col().updateOne({ _id: 'season', failNotified: { $ne: key } }, { $set: { failNotified: key } });
    if (first.modifiedCount > 0) {
      await notify(`❄️ Барф ёғяпти (${where}), лекин хабар юбориб бўлмади: ${failed.join('; ')}\nҚайта уриниб кўраман.`);
    }
    return 'failed';
  }
  await scheduleVerify(key, now, delivered, message);
  await notify(
    `❄️ Барф ёғяпти: ${where}.\n✉️ Юборилди: ${delivered.join(', ')}` +
      (failed.length ? `\n⚠️ Юборилмади: ${failed.join('; ')}` : '') +
      '\n🔎 5 дақиқадан кейин чатда борлигини текшираман.'
  );
  return 'sent';
}

function scheduleSnowAlert(bot, userbot) {
  activeUserbot = userbot || null;
  const contacts = parseContacts(process.env.SNOW_CONTACTS);
  if (!userbot || !contacts.length) {
    console.log(`[snow] выключено: ${!userbot ? 'юзербот не подключён' : 'SNOW_CONTACTS не задан'}`);
    return;
  }
  let running = false; // если прошлый проход ещё не закончился (зависла сеть), новый не начинаем
  cron.schedule(CHECK_EVERY, async () => {
    if (running) return;
    running = true;
    try {
      await tick({ bot, userbot, contacts });
    } catch (e) {
      console.error('[snow] сбой:', e.message);
    } finally {
      running = false;
    }
  }, { timezone: CONFIG.timezone });
  console.log(`[snow] включено: ${contacts.length} получател(ь/ей)`);
}

module.exports = scheduleSnowAlert;
Object.assign(module.exports, { tick, parseContacts, getMessageText, setMessageText, getSeasonState, getUserbot, verifyDelivery, MAX_TEXT, CONFIRM_WINDOW_MS, VERIFY_AFTER_MS });
