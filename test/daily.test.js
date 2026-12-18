// node --test: серия, перенос плана и полный день в боте. База — в памяти, но запросы
// идут через настоящий Mongoose, поэтому поле вне схемы здесь так же не сохранится.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TELEGRAM_USER_ID = '111';
process.env.TELEGRAM_BOT_TOKEN = 't';
console.log = console.warn = () => {};

const mongoose = require('mongoose');
const { computeStreak, previousDate } = require('../lib/streak');
const { carryOver, getTasks } = require('../lib/plan');
const { morningMessage, reminderMessage } = require('../lib/morning');
const { getToday } = require('../utils/dates');

const EMAIL = 'javo.nur.2004@gmail.com';
const today = getToday();
const yesterday = previousDate(today);
const day = (date, extra = {}) => ({ date, planning: { schedule: '[ ] Anki: 50 та карточка' }, ...extra });

test('вход на сайт: свои аккаунты владельца и ALLOWED_EMAILS; чужие закрыты, аварийно можно открыть всем', async () => {
  const { isAllowed, parseEmails, OWNER } = await import('../lib/allowList.js');
  assert.deepEqual(parseEmails(' Sister@Gmail.com, a@b.co;  c@d.org\n'), ['sister@gmail.com', 'a@b.co', 'c@d.org']);
  assert.deepEqual(parseEmails(undefined), []);

  assert.equal(isAllowed('stranger@gmail.com', { masterEmail: 'stranger@gmail.com' }), false, 'чужой аккаунт');
  assert.equal(isAllowed('user.dr04@gmail.com', { masterEmail: OWNER }), true, 'другая почта владельца');
  assert.equal(isAllowed(OWNER.toUpperCase(), { masterEmail: OWNER }), true, 'регистр не важен');
  assert.equal(isAllowed('Sister@gmail.com', { masterEmail: 'sister@gmail.com', extra: ['sister@gmail.com'] }), true, 'адрес из ALLOWED_EMAILS');
  assert.equal(isAllowed('stranger@gmail.com', { masterEmail: 'stranger@gmail.com', extra: ['sister@gmail.com'] }), false);
  assert.equal(isAllowed('stranger@gmail.com', { openToAll: true }), true, 'ALLOW_ANY_GOOGLE_ACCOUNT=1');
  assert.equal(isAllowed('', { openToAll: true }), false, 'без адреса не пускаем никогда');
  assert.equal(isAllowed(undefined, { masterEmail: OWNER }), false);
});

test('серия: дни подряд с планом; вчерашняя серия жива, пока сегодня не отмечено', () => {
  const two = previousDate(yesterday);
  assert.deepEqual(computeStreak([day(yesterday), day(two)], today), { streak: 2, todayDone: false });
  assert.deepEqual(computeStreak([day(today), day(yesterday)], today), { streak: 2, todayDone: true });
  assert.deepEqual(computeStreak([day(today), day(two)], today), { streak: 1, todayDone: true });
  assert.deepEqual(computeStreak([day(today), day(yesterday, { streakReset: true })], today), { streak: 1, todayDone: true });
  assert.deepEqual(computeStreak([day(today, { streakReset: true }), day(yesterday)], today), { streak: 0, todayDone: false });
});

test('перенесённый план засчитывается только после отметки или выполненной задачи', () => {
  const planning = carryOver({ tomorrowPlans: ['Немис тили 45 дақ', '', 'Anki 50'] });
  assert.deepEqual(getTasks(planning).map((t) => t.text), ['Немис тили 45 дақ', 'Anki 50']);
  assert.equal(carryOver({ tomorrowPlans: ['', ''] }), null);
  assert.equal(computeStreak([{ date: today, planning }], today).todayDone, false);
  assert.equal(computeStreak([{ date: today, planning, checkInAt: new Date() }], today).todayDone, true);
  const ticked = { ...planning, scheduleTasks: [{ text: 'x', done: true }] };
  assert.equal(computeStreak([{ date: today, planning: ticked }], today).todayDone, true);
});

test('утро: без плана просит надиктовать, с планом даёт кнопку', () => {
  const goals = { germanMinutes: 45, anki: 50, uniHours: 4 };
  const empty = morningMessage({ date: today, dayName: 'Душанба', tasks: [], streak: 0, todayDone: false, goals });
  assert.match(empty.text, /овоз билан айтинг/);
  assert.equal(empty.keyboard, null);
  const ready = morningMessage({ date: today, dayName: 'Душанба', tasks: [{ text: '1. Anki' }], streak: 3, todayDone: false, goals });
  assert.match(ready.text, /1\. Anki/);
  assert.match(ready.text, /4 бўлади/);
  assert.equal(ready.keyboard.inline_keyboard[0][0].callback_data, `checkin_${today}`);
  assert.equal(reminderMessage({ date: today, tasks: [], streak: 5, todayDone: true }), null);
});

// ── база в памяти под настоящим Mongoose ──
const tables = {};
const get = (doc, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), doc);
const put = (doc, path, value) => {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => (o[k] ??= {}), doc)[last] = value;
};
const matches = (doc, filter) =>
  Object.entries(filter).every(([key, cond]) => {
    const value = get(doc, key);
    if (cond && cond.$lte !== undefined) return value <= cond.$lte;
    if (cond && cond.$ne !== undefined) return value !== cond.$ne;
    return String(value) === String(cond);
  });

function memory(Model) {
  const rows = (tables[Model.modelName] = []);
  const c = Model.collection;
  c.findOne = async (filter) => structuredClone(rows.find((r) => matches(r, filter)) || null);
  c.find = (filter) => {
    const found = rows.filter((r) => matches(r, filter)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { toArray: async () => structuredClone(found) };
  };
  c.insertOne = async (doc) => { rows.push({ ...doc }); return { acknowledged: true }; };
  c.findOneAndUpdate = async (filter, update) => {
    let row = rows.find((r) => matches(r, filter));
    if (!row) rows.push((row = { ...filter }));
    for (const [path, value] of Object.entries(update.$set || {})) put(row, path, value);
    return structuredClone(row);
  };
  c.updateOne = async (filter, update) => {
    const row = rows.find((r) => matches(r, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    for (const [path, value] of Object.entries(update.$set || {})) put(row, path, value);
    for (const [path, value] of Object.entries(update.$push || {})) put(row, path, [...(get(row, path) || []), ...(value.$each || [value])]);
    return { matchedCount: 1, modifiedCount: 1 };
  };
  return rows;
}

// ObjectId из базы приходит объектом: structuredClone превратил бы его в пустышку.
const realClone = global.structuredClone;
global.structuredClone = (v) => {
  if (v instanceof mongoose.Types.ObjectId || v instanceof Date) return v;
  if (Array.isArray(v)) return v.map(global.structuredClone);
  if (v && v.constructor === Object) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, global.structuredClone(x)]));
  return realClone(v);
};

function fakeBot() {
  const sent = [];
  const listeners = {};
  const texts = [];
  return {
    sent,
    listeners,
    texts,
    on: (event, fn) => (listeners[event] = fn),
    onText: (pattern, fn) => texts.push([pattern, fn]),
    say(text) {
      const found = texts.find(([pattern]) => pattern.test(text));
      return found[1]({ from: { id: 111 }, chat: { id: 111 }, text });
    },
    getFileLink: async () => 'https://example.invalid/file',
    sendMessage: async (chat, text, options) => { sent.push({ chat: String(chat), text, options }); return { message_id: sent.length }; },
    editMessageText: async (text) => { sent.push({ text }); },
    editMessageReplyMarkup: async () => {},
    answerCallbackQuery: async (id, options) => { sent.push({ toast: options?.text }); },
  };
}

// ── голосовое, когда ИИ перегружен ──
const waitFor = async (condition, ms = 3000) => {
  const until = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > until) throw new Error('не дождались');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

async function voiceScenario(retryDelaysMs) {
  mongoose.set('bufferCommands', false);
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  const DayLog = (await import('../models/DayLog.js')).default;
  const rows = memory(DayLog);
  await new DayLog({ userId: EMAIL, date: today, questionPending: true, currentQuestionHour: 10 }).save();

  const bot = fakeBot();
  require('../handlers/voiceHandler')(bot, { retryDelaysMs });
  process.env.GEMINI_API_KEY = 'K';
  delete process.env.GROQ_API_KEY;
  require('axios').get = async () => ({ data: Buffer.from('ogg') });
  const answer = { transcript: 'немецкий 40 минут', intent: 'report', planDay: 'today', reply: 'Яхши!', tasks: [] };
  const api = { status: 503, calls: 0 };
  const realFetch = global.fetch;
  global.fetch = async () => {
    api.calls += 1;
    if (api.status === 200) return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) };
    return { ok: false, status: api.status, json: async () => ({ error: { message: 'high demand' } }) };
  };
  const texts = () => bot.sent.filter((m) => m.text).map((m) => m.text);
  const send = () => bot.listeners.voice({ from: { id: 111 }, chat: { id: 111 }, voice: { file_id: 'f', duration: 3 } });
  return { rows, bot, api, texts, send, restore: () => { global.fetch = realFetch; } };
}

test('ИИ перегружен: голосовое не пропадает, повторяется само и записывается на свой час', async () => {
  const t = await voiceScenario([20, 20]);
  try {
    await t.send();
    assert.match(t.texts().at(-1), /ўзим қайта уриниб кўраман/);
    assert.equal(t.rows[0].hourlyResponses.length, 0, 'пока не записано');

    t.rows[0].currentQuestionHour = 11; // пока ждали, пришёл следующий часовой вопрос
    t.api.status = 200; // ИИ ожил
    await waitFor(() => /Эшитганим/.test(t.texts().at(-1) || ''));

    assert.match(t.texts().at(-1), /немецкий 40 минут/);
    assert.match(t.texts().at(-1), /ИИ банд эди/);
    assert.equal(t.rows[0].hourlyResponses.length, 1);
    assert.equal(t.rows[0].hourlyResponses[0].hour, 10, 'ответ ушёл на вопрос 10:00, а не на 11:00');
    assert.equal(t.rows[0].questionPending, true, 'вопрос 11:00 всё ещё ждёт ответа');
    assert.equal(t.rows[0].currentQuestionHour, 11);
  } finally {
    t.restore();
  }
});

test('ИИ так и не ожил: после последней попытки просим прислать заново и больше не стучимся', async () => {
  const t = await voiceScenario([10, 10]);
  try {
    await t.send();
    await waitFor(() => /қайта юборинг/.test(t.texts().at(-1) || ''));
    const calls = t.api.calls;
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(t.api.calls, calls, 'повторы закончились');
    assert.equal(t.rows[0].hourlyResponses.length, 0);
    assert.equal(t.rows[0].questionPending, true, 'вопрос остался ждать ответа');
  } finally {
    t.restore();
  }
});

test('ошибка настройки (ключ не принят) не повторяется', async () => {
  const t = await voiceScenario([10, 10]);
  try {
    t.api.status = 401;
    await t.send();
    assert.match(t.texts().at(-1), /не принял ключ/);
    const calls = t.api.calls;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(t.api.calls, calls);
    assert.ok(!t.texts().some((x) => /ўзим қайта уриниб кўраман/.test(x)));
  } finally {
    t.restore();
  }
});

test('день в боте: утро → «Бошладим» → серия → голосовой план → «Срыв»', async () => {
  mongoose.set('bufferCommands', false);
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  const DayLog = (await import('../models/DayLog.js')).default;
  const UserProfile = (await import('../models/UserProfile.js')).default;
  const logs = memory(DayLog);
  memory(UserProfile);
  const pending = new Map();
  Object.defineProperty(mongoose.connection, 'db', {
    value: {
      collection: () => ({
        insertOne: async (doc) => { const id = new mongoose.Types.ObjectId(); pending.set(String(id), doc); return { insertedId: id }; },
        findOneAndDelete: async ({ _id }) => { const doc = pending.get(String(_id)); pending.delete(String(_id)); return doc || null; },
        updateOne: async () => {},
      }),
    },
  });

  await new DayLog({ userId: EMAIL, date: yesterday, planning: { schedule: '[x] Анатомия', tomorrowPlans: ['Немис тили 45 дақиқа', 'Anki: 50 та карточка'] } }).save();

  const bot = fakeBot();
  require('../handlers/callbackHandler')(bot);
  require('../handlers/commands/streak')(bot);
  require('../handlers/commands/penalty')(bot);
  require('../handlers/voiceHandler')(bot);
  const { greet } = require('../cron/morningGreeting');
  const press = (data) => bot.listeners.callback_query({ id: '1', from: { id: 111 }, data, message: { chat: { id: 111 }, message_id: 1 } });
  const stored = () => logs.find((l) => l.date === today);
  const last = () => bot.sent.filter((m) => m.text).at(-1).text;

  // До часа подъёма молчит, после — присылает перенесённый план.
  const at = (h, m) => { const d = new Date(`${today}T00:00:00`); d.setHours(h, m); return d; };
  await greet(bot, EMAIL, at(5, 0));
  assert.equal(bot.sent.length, 0);
  await greet(bot, EMAIL, at(6, 30));
  const morning = bot.sent.find((m) => m.chat === '111');
  assert.match(morning.text, /Немис тили 45 дақиқа/);
  assert.match(morning.text, /Серия: 1 кун/);
  const count = bot.sent.length;
  await greet(bot, EMAIL, at(6, 31));
  assert.equal(bot.sent.length, count, 'приветствие не повторяется');
  assert.equal(stored().planning.carried, true);
  assert.equal(stored().planning.scheduleTasks.length, 2);

  await press(morning.options.reply_markup.inline_keyboard[0][0].callback_data);
  assert.ok(stored().checkInAt, 'отметка сохранена в базе');
  assert.match(last(), /Серия: 2 кун\. Бугун ҳисобга ўтди/);

  await bot.say('🏆 Стрик');
  assert.match(last(), /Стрик: 2 кун/);

  // Голосовой план добавляется к перенесённому и не теряется.
  const realFetch = global.fetch;
  process.env.GEMINI_API_KEY = 'K';
  const answer = { transcript: 'анатомия', intent: 'plan', planDay: 'today', reply: 'Яхши.', tasks: [{ time: '10:00', text: 'Анатомия: бош мия' }] };
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) });
  require('axios').get = async () => ({ data: Buffer.from('ogg') });
  await bot.listeners.voice({ from: { id: 111 }, chat: { id: 111 }, voice: { file_id: 'f', duration: 3 } });
  const button = bot.sent.at(-1).options.reply_markup.inline_keyboard[0][0].callback_data;
  await press(button);
  global.fetch = realFetch;
  assert.equal(stored().planning.scheduleTasks.length, 3);
  assert.match(last(), /Серия: 2 кун/);

  await bot.say('💀 Срыв');
  assert.equal(stored().streakReset, true);
  assert.match(last(), /Стрик \*2 кун\*/);
  await bot.say('🏆 Стрик');
  assert.match(last(), /Стрик: 0 кун/);

  await press('wakeup_06:30'); // профиль уже создан синхронизацией долга после «Срыв»
  assert.equal(tables.UserProfile[0].wakeUpTime, '06:30', 'время подъёма сохраняется');
});

test('бот заблокирован в чате: одна попытка, одна строка в журнале, 6 часов тишины', async () => {
  const { safeSend, blockedChats, BLOCKED_TTL_MS } = require('../utils/telegram');
  const calls = [];
  const warns = [];
  const errs = [];
  const bot = {
    sendMessage: async (id) => {
      calls.push(id);
      if (id === 1) throw new Error('ETELEGRAM: 403 Forbidden: bot was blocked by the user');
      if (id === 3) throw new Error('ETELEGRAM: 502 Bad Gateway');
      return { ok: true };
    },
  };
  const [oldWarn, oldErr] = [console.warn, console.error];
  console.warn = (m) => warns.push(m);
  console.error = (m) => errs.push(m);
  try {
    blockedChats.clear();
    assert.equal(await safeSend(bot, 1, 'привет'), null);
    assert.deepEqual(calls, [1], 'без повторной попытки обычным текстом');
    assert.equal(warns.length, 1);
    assert.match(warns[0], /заблокирован/);
    assert.equal(errs.length, 0);

    await safeSend(bot, 1, 'ещё раз');
    assert.deepEqual(calls, [1], 'второй раз Telegram даже не спрашиваем');
    assert.equal(warns.length, 1);

    assert.deepEqual(await safeSend(bot, 2, 'другому'), { ok: true }, 'остальные чаты не затронуты');

    // чужая ошибка (сбой Telegram) ведёт себя как раньше: две попытки, две строки, чат не блокируется
    calls.length = 0;
    assert.equal(await safeSend(bot, 3, 'сбой'), null);
    assert.deepEqual(calls, [3, 3]);
    assert.equal(errs.length, 2);
    assert.equal(blockedChats.has('3'), false);

    // через 6 часов пробуем снова
    blockedChats.set('1', Date.now() - BLOCKED_TTL_MS - 1);
    calls.length = 0;
    await safeSend(bot, 1, 'вдруг разблокировал');
    assert.deepEqual(calls, [1]);
  } finally {
    console.warn = oldWarn;
    console.error = oldErr;
    blockedChats.clear();
  }
});
