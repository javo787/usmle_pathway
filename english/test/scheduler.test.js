// english/test/scheduler.test.js — планировщик: проходы, отчёт, закрытый бот, изоляция сбоев и симуляция недель.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeBot, fakeStore } = require('./helpers');

const { runTick, startScheduler } = require('../scheduler');
const { startEnglishBot } = require('../index');
const { loadEnglishConfig } = require('../config');
const { createPicker } = require('../handlers/talk');
const prompts = require('../content/prompts');

const DAY = 24 * 60 * 60 * 1000;
const TODAY = '2026-10-28'; // среда
const SUNDAY = '2026-10-25';

// Местное время (Душанбе, UTC+5) → Date
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00Z`) - 5 * 3600 * 1000);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function setup({ env = {}, store = fakeStore() } = {}) {
  const bot = new FakeBot('token', { polling: true });
  const cfg = loadEnglishConfig({ ENGLISH_ALLOWED_TG_IDS: '111', ...env });
  const ctx = { cfg, store, pickPrompt: createPicker(prompts, () => 0) };
  return { bot, store, ctx, tick: (now) => runTick({ bot, ctx, now, rnd: () => 0 }) };
}

const activeUser = (over = {}) => ({ stats: { streak: 3, lastPracticeDate: shift(TODAY, -1) }, ...over });
const datas = (m) => m.options.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

// ── один проход ─────────────────────────────────────────────────────────

test('утреннее напоминание со словом: вопрос, кнопки, отметка слота; в ту же минуту и позже не повторяется', async () => {
  const { bot, store, tick } = setup();
  store.addUser(111, activeUser());
  const word = store.addWord(111, { word: 'topping', uz: 'устига қўшимча' });

  await tick(at(TODAY, '11:05'));
  assert.equal(bot.sent.length, 1);
  const m = bot.sent[0];
  assert.equal(m.chatId, '111');
  assert.equal(m.options.parse_mode, 'HTML');
  assert.ok(m.text.includes('«устига қўшимча»') && m.text.includes('t······'));
  assert.deepEqual(datas(m), [`rv:sh:${word.id}:0`, 'nd:snooze']);

  const state = store.calls.nudged[0].nudge;
  assert.deepEqual([state.date, state.sentSlots, state.lastType, state.lastTemplate], [TODAY, ['11:00'], 'review', 'review:0']);

  await tick(at(TODAY, '11:06'));
  await tick(at(TODAY, '12:00'));
  assert.equal(bot.sent.length, 1);
});

test('вечером при живой серии — напоминание про серию', async () => {
  const { bot, store, tick } = setup();
  store.addUser(111, activeUser({ nudge: { date: TODAY, sentSlots: ['11:00'], lastAt: at(TODAY, '11:00'), lastType: 'talk', lastTemplate: 'talk:0' } }));
  await tick(at(TODAY, '19:35'));
  assert.equal(bot.sent.length, 1);
  assert.ok(bot.sent[0].text.includes('🔥 3 кун кетма-кет'));
  assert.deepEqual(datas(bot.sent[0]), ['nd:talk', 'nd:snooze']);
});

test('нет слов на повторение — вместо них вопрос для разговора', async () => {
  const { bot, store, tick } = setup();
  store.addUser(111, activeUser());
  await tick(at(TODAY, '11:00'));
  assert.ok(bot.sent[0].text.includes(prompts[0].q));
  assert.equal(store.calls.nudged[0].nudge.lastType, 'talk');
});

test('слово исчезло между подсчётом и отправкой — вместо него вопрос', async () => {
  const store = fakeStore({ countDue: async () => 1, dueWords: async () => [] });
  const { bot, tick } = setup({ store });
  store.addUser(111, activeUser());
  await tick(at(TODAY, '11:00'));
  assert.equal(store.calls.nudged[0].nudge.lastType, 'talk');
  assert.ok(bot.sent[0].text.includes(prompts[0].q));
});

test('никому не пишем: нет доступа, напоминания выключены, пауза, сегодня уже занималась', async () => {
  const cases = [
    [{ ENGLISH_ALLOWED_TG_IDS: '999' }, activeUser()],
    [{}, activeUser({ settings: { nudges: false } })],
    [{}, activeUser({ settings: { mutedUntil: at(TODAY, '23:00') } })],
    [{}, { stats: { streak: 5, lastPracticeDate: TODAY } }],
  ];
  for (const [env, doc] of cases) {
    const { bot, store, tick } = setup({ env });
    store.addUser(111, doc);
    await tick(at(TODAY, '11:00'));
    await tick(at(TODAY, '19:30'));
    assert.equal(bot.sent.length, 0, JSON.stringify(doc));
  }
});

// ── недельный отчёт ─────────────────────────────────────────────────────

test('недельный отчёт: воскресенье 18:00, один раз, с итогами недели', async () => {
  const { bot, store, tick } = setup();
  store.addUser(111, { stats: { streak: 2, bestStreak: 4, freezes: 0, xp: 90, lastPracticeDate: shift(SUNDAY, -1) } });

  await tick(at(SUNDAY, '18:05'));
  assert.equal(bot.sent.length, 1);
  assert.ok(bot.sent[0].text.startsWith('📊 <b>Ҳафталик натижа</b>'));
  assert.ok(bot.sent[0].text.includes('Серия: 2 кун (энг яхши: 4)'));
  assert.ok(bot.sent[0].text.includes('Янги ҳафтада ҳам давом этамиз!'));
  assert.deepEqual(store.calls.weekly, [{ tgId: '111', date: SUNDAY }]);

  await tick(at(SUNDAY, '18:06'));
  assert.equal(bot.sent.length, 1);
});

test('недельный отчёт не шлём, если за неделю не было практики, и не в другие дни', async () => {
  const idle = setup();
  idle.store.addUser(111, { stats: { streak: 0, lastPracticeDate: shift(SUNDAY, -8) } });
  await idle.tick(at(SUNDAY, '18:05'));
  assert.equal(idle.bot.sent.length, 0);

  const monday = setup();
  monday.store.addUser(111, { stats: { streak: 2, lastPracticeDate: SUNDAY } });
  await monday.tick(at(shift(SUNDAY, 1), '18:05'));
  assert.equal(monday.bot.sent.length, 0);
});

// ── сбои ────────────────────────────────────────────────────────────────

test('человек закрыл бота: напоминания для него отключаются, отметка слота сделана до отправки', async () => {
  const { bot, store, tick } = setup();
  store.addUser(111, activeUser());
  bot.sendMessage = async () => {
    throw new Error('ETELEGRAM: 403 Forbidden: bot was blocked by the user');
  };

  await tick(at(TODAY, '11:00'));
  assert.deepEqual(store.calls.settings, [{ tgId: '111', patch: { nudges: false } }]);
  assert.equal(store.calls.nudged.length, 1);

  await tick(at(TODAY, '11:01')); // теперь он не в списке, повторных попыток нет
  assert.equal(store.calls.nudged.length, 1);
});

test('сбой на одном человеке не мешает остальным', async () => {
  const { bot, store, tick } = setup({ env: { ENGLISH_ALLOWED_TG_IDS: '111,222' } });
  store.addUser(111, activeUser());
  store.addUser(222, activeUser());
  const original = bot.sendMessage.bind(bot);
  bot.sendMessage = async (chatId, ...rest) => {
    if (String(chatId) === '111') throw new Error('network down');
    return original(chatId, ...rest);
  };

  await tick(at(TODAY, '11:00'));
  assert.deepEqual(bot.sent.map((m) => m.chatId), ['222']);
});

// ── планировщик ─────────────────────────────────────────────────────────

test('startScheduler: расписание «каждую минуту», проход работает и не накладывается сам на себя', async () => {
  const { bot, store, ctx } = setup();
  store.addUser(111, activeUser());
  const expressions = [];
  const handle = startScheduler(bot, ctx, {
    schedule: (expression) => (expressions.push(expression), { stop() {} }),
    now: () => at(TODAY, '11:00'),
    rnd: () => 0,
  });
  assert.deepEqual(expressions, ['* * * * *']);

  await handle.tick();
  assert.equal(bot.sent.length, 1);

  // медленный проход: второй вызов в это время сразу возвращается
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let lists = 0;
  store.listNudgeUsers = async () => {
    lists += 1;
    await gate;
    return [];
  };
  const first = handle.tick();
  await handle.tick();
  assert.equal(lists, 1);
  release();
  await first;
  await handle.tick();
  assert.equal(lists, 2, 'после завершения проходы снова идут');
});

test('startScheduler: сбой хранилища не роняет проход', async () => {
  const { bot, store, ctx } = setup();
  store.listNudgeUsers = async () => {
    throw new Error('mongo down');
  };
  const handle = startScheduler(bot, ctx, { schedule: () => ({ stop() {} }) });
  await assert.doesNotReject(handle.tick());
});

test('startEnglishBot: планировщик получает бота и ctx; ENGLISH_NUDGES=off и подставной бот его не запускают', () => {
  const started = [];
  const spy = (bot, ctx) => started.push({ bot, ctx });
  const common = { BotClass: FakeBot, store: fakeStore(), analyze: async () => {}, fetchAudio: async () => {} };
  const env = { ENGLISH_BOT_TOKEN: 't', ENGLISH_ALLOWED_TG_IDS: '1' };

  const bot = startEnglishBot({ ...common, env, scheduler: spy });
  assert.equal(started.length, 1);
  assert.equal(started[0].bot, bot);
  assert.equal(typeof started[0].ctx.pickPrompt, 'function');
  assert.ok(started[0].ctx.callbacks);

  startEnglishBot({ ...common, env: { ...env, ENGLISH_NUDGES: 'off' }, scheduler: spy });
  assert.equal(started.length, 1, 'выключено переменной');

  startEnglishBot({ ...common, env }); // без явного планировщика с подставным ботом не стартует (иначе зависли бы таймеры)
  assert.equal(started.length, 1);
});

// ── симуляция: как часто пишем ──────────────────────────────────────────

// Прогоняет проход каждую минуту. Возвращает моменты отправки и начало отсчёта.
async function simulate({ bot, ctx }, startDate, days) {
  const sent = [];
  let clock;
  const original = bot.sendMessage.bind(bot);
  bot.sendMessage = async (...args) => {
    sent.push(clock);
    return original(...args);
  };
  const start = at(startDate, '00:00').getTime();
  for (let minute = 0; minute < days * 1440; minute++) {
    clock = new Date(start + minute * 60000);
    await runTick({ bot, ctx, now: clock, rnd: () => 0 });
  }
  const dayOf = (t) => Math.floor((t - start) / DAY);
  const minuteOf = (t) => Math.floor(((t - start) % DAY) / 60000);
  return { days: sent.map(dayOf), minutes: sent.map(minuteOf) };
}

const types = (store) => store.calls.nudged.map((n) => n.nudge.lastType);
const inQuietHours = (minutes) => minutes.some((m) => m < 9 * 60 || m >= 22 * 60);

test('обычный день без практики: два напоминания, утром вопрос, вечером про серию', async () => {
  const s = setup();
  s.store.addUser(111, activeUser());
  const r = await simulate(s, TODAY, 1);
  assert.deepEqual(r.minutes, [11 * 60, 19 * 60 + 30]);
  assert.deepEqual(types(s.store), ['talk', 'streak']);
});

test('«3 в день» — ровно три, и больше не бывает', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ settings: { perDay: 3 } }));
  const r = await simulate(s, TODAY, 1);
  assert.deepEqual(r.minutes, [11 * 60, 15 * 60 + 30, 20 * 60]);
  assert.deepEqual(types(s.store), ['talk', 'talk', 'streak']);
});

test('«1 в день» — одно вечернее', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ settings: { perDay: 1 } }));
  const r = await simulate(s, TODAY, 1);
  assert.deepEqual(r.minutes, [19 * 60]);
});

test('если сегодня уже занималась — тишина весь день', async () => {
  const s = setup();
  s.store.addUser(111, { stats: { streak: 4, lastPracticeDate: TODAY } });
  const r = await simulate(s, TODAY, 1);
  assert.deepEqual(r.minutes, []);
});

test('«Бугун бас» гасит остаток дня, а на следующий день напоминания возвращаются', async () => {
  const s = setup();
  s.store.addUser(111, activeUser());
  await s.store.snoozeToday('111', TODAY);
  const r = await simulate(s, TODAY, 2);
  assert.deepEqual(r.days, [1, 1], 'только второго дня, оба слота');
});

test('серия умерла (пропущен день без заморозки) — вечером уже не про серию', async () => {
  const s = setup();
  s.store.addUser(111, activeUser());
  await simulate(s, TODAY, 2);
  assert.deepEqual(types(s.store), ['talk', 'streak', 'talk', 'talk']);
});

test('молчит 4 дня: раз в день, утром, мягкое «скучаю»', async () => {
  const s = setup();
  s.store.addUser(111, { stats: { streak: 0, lastPracticeDate: shift(TODAY, -4) } });
  const r = await simulate(s, TODAY, 3);
  assert.deepEqual(r.days, [0, 1, 2]);
  assert.deepEqual(r.minutes, [660, 660, 660]);
  assert.deepEqual(types(s.store), ['comeback', 'comeback', 'comeback']);
});

test('молчит 10 дней: за две недели всего три напоминания (на 0-й, 3-й и 10-й день)', async () => {
  const s = setup();
  s.store.addUser(111, { stats: { streak: 0, lastPracticeDate: shift(TODAY, -10) } });
  const r = await simulate(s, TODAY, 14);
  assert.deepEqual(r.days, [0, 3, 10]);
  assert.deepEqual(types(s.store), ['comeback', 'comeback', 'comeback']);
});

test('тихие часы: ни в одной симуляции ничего не уходит ночью', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ settings: { perDay: 3 } }));
  s.store.addUser(112, { stats: { streak: 0, lastPracticeDate: shift(TODAY, -5) } });
  s.ctx.cfg.allowedIds.add('112');
  const r = await simulate(s, TODAY, 5);
  assert.ok(r.minutes.length > 0);
  assert.equal(inQuietHours(r.minutes), false);
});

// ── «как прошло?» про её планы ──────────────────────────────────────────

const plan = (over = {}) => ({ _id: 'f1'.padEnd(24, '0'), kind: 'plan', text: 'Has an English exam on Friday', followUpDate: TODAY, askedAt: null, ...over });

test('утром спрашиваем, как прошёл её план; факт отмечается спрошенным, повторно не спрашиваем', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ facts: [plan()] }));
  s.store.addWord(111, {}); // слово тоже ждёт, но личное важнее

  await s.tick(at(TODAY, '11:00'));
  assert.equal(s.bot.sent.length, 1);
  assert.ok(s.bot.sent[0].text.includes('«Has an English exam on Friday»'));
  assert.equal(s.store.calls.nudged[0].nudge.lastType, 'followup');
  assert.deepEqual(s.store.calls.asked.map((a) => [a.tgId, a.factId]), [['111', 'f1'.padEnd(24, '0')]]);
  assert.deepEqual(datasOf(s.bot.sent[0]), ['nd:snooze']);

  await s.tick(at(TODAY, '11:30'));
  assert.equal(s.bot.sent.length, 1);
});

const datasOf = (m) => m.options.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

test('день за днём: вопрос про план один раз, потом обычные напоминания', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ facts: [plan()] }));
  await simulate(s, TODAY, 2);
  assert.deepEqual(types(s.store), ['followup', 'streak', 'talk', 'talk']);
});

test('вечером серия важнее: «как прошло?» откладывается на завтра', async () => {
  const s = setup({ env: {} });
  s.store.addUser(111, activeUser({ settings: { perDay: 1 }, facts: [plan()] }));
  await simulate(s, TODAY, 2);
  assert.deepEqual(types(s.store), ['streak', 'followup'], 'в первый день горит серия, во второй она уже мертва и вопрос про план идёт вместо неё');
});

test('устаревший план (больше недели) молча забывается, будущий ждёт своего дня', async () => {
  const stale = setup();
  stale.store.addUser(111, activeUser({ facts: [plan({ followUpDate: shift(TODAY, -8) })] }));
  await stale.tick(at(TODAY, '11:00'));
  assert.equal(stale.store.calls.nudged[0].nudge.lastType, 'talk');
  assert.deepEqual(stale.store.calls.asked, []);

  const future = setup();
  future.store.addUser(111, activeUser({ facts: [plan({ followUpDate: shift(TODAY, 1) })] }));
  await future.tick(at(TODAY, '11:00'));
  assert.equal(future.store.calls.nudged[0].nudge.lastType, 'talk');
});

test('после долгой паузы вместо вопроса про давний план — мягкое «скучаю», факт не тратится', async () => {
  const s = setup();
  s.store.addUser(111, { stats: { streak: 0, lastPracticeDate: shift(TODAY, -4) }, facts: [plan()] });
  await s.tick(at(TODAY, '11:00'));
  assert.equal(s.store.calls.nudged[0].nudge.lastType, 'comeback');
  assert.deepEqual(s.store.calls.asked, []);
});

test('отметка «спросили» делается до отправки: сбой не приводит к повторному вопросу', async () => {
  const s = setup();
  s.store.addUser(111, activeUser({ facts: [plan()] }));
  const original = s.bot.sendMessage.bind(s.bot);
  let failed = false;
  s.bot.sendMessage = async (...args) => {
    if (!failed) {
      failed = true;
      throw new Error('network down');
    }
    return original(...args);
  };

  await s.tick(at(TODAY, '11:00')); // не дошло
  await s.tick(at(TODAY, '19:30')); // вечером вопрос уже не повторяется
  assert.equal(s.store.calls.asked.length, 1);
  assert.equal(s.bot.sent.length, 1);
  assert.equal(s.store.calls.nudged[1].nudge.lastType, 'streak');
});
