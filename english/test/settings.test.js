// english/test/settings.test.js — /settings и кнопки под напоминаниями.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDS, msg, callbackQuery, boot, sentTexts } = require('./helpers');

const texts = require('../texts');
const { localDate } = require('../progress');

const TZ = 'Asia/Dushanbe';
const DAY = 24 * 60 * 60 * 1000;
const click = (bot, data, from = IDS.allowed) => bot.callback(callbackQuery(from, data));
const rows = (m) => m.options.reply_markup.inline_keyboard.map((row) => row.map((b) => b.callback_data));
const labels = (m) => m.options.reply_markup.inline_keyboard.map((row) => row.map((b) => b.text));

test('/settings: настройки по умолчанию и кнопки', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/settings'));

  const m = bot.sent[0];
  assert.equal(m.options.parse_mode, 'HTML');
  assert.equal(m.text, texts.settings({ nudges: true, perDay: 2, mutedDate: '' }));
  assert.deepEqual(rows(m), [['st:off'], ['st:n1', 'st:n2', 'st:n3'], ['st:m3']]);
  assert.deepEqual(labels(m)[1], [texts.buttons.perDay(1, false), texts.buttons.perDay(2, true), texts.buttons.perDay(3, false)]);
  assert.deepEqual(labels(m)[0], [texts.buttons.nudgesOff]);
});

test('/settings показывает сохранённые настройки и паузу', async () => {
  const { bot, store } = boot();
  const until = new Date(Date.now() + 2 * DAY);
  store.addUser(IDS.allowed, { settings: { nudges: true, perDay: 1, mutedUntil: until } });
  await bot.receive(msg(IDS.allowed, '/settings'));

  const m = bot.sent[0];
  assert.equal(m.text, texts.settings({ nudges: true, perDay: 1, mutedDate: localDate(until, TZ) }));
  assert.deepEqual(rows(m)[2], ['st:m0']);
  assert.equal(labels(m)[1][0], texts.buttons.perDay(1, true));
});

test('закончившаяся пауза не показывается', async () => {
  const { bot, store } = boot();
  store.addUser(IDS.allowed, { settings: { mutedUntil: new Date(Date.now() - DAY) } });
  await bot.receive(msg(IDS.allowed, '/settings'));
  assert.ok(bot.sent[0].text.includes('Пауза: йўқ'));
  assert.deepEqual(rows(bot.sent[0])[2], ['st:m3']);
});

test('«Ўчириш» выключает напоминания, и кнопка меняется на «Ёқиш»', async () => {
  const { bot, store } = boot();
  await click(bot, 'st:off');

  assert.deepEqual(store.calls.settings, [{ tgId: String(IDS.allowed), patch: { nudges: false } }]);
  const edit = bot.edits[0];
  assert.equal(edit.text, texts.settings({ nudges: false, perDay: 2, mutedDate: '' }));
  assert.equal(edit.options.chat_id, IDS.allowed);
  assert.equal(edit.options.message_id, 1);
  assert.deepEqual(rows({ options: edit.options })[0], ['st:on']);

  await click(bot, 'st:on');
  assert.equal(bot.edits[1].text, texts.settings({ nudges: true, perDay: 2, mutedDate: '' }));
});

test('выбор «сколько в день» отмечается галочкой', async () => {
  const { bot, store } = boot();
  await click(bot, 'st:n3');
  assert.deepEqual(store.calls.settings[0].patch, { perDay: 3 });
  assert.equal(bot.edits[0].text, texts.settings({ nudges: true, perDay: 3, mutedDate: '' }));
  assert.deepEqual(
    bot.edits[0].options.reply_markup.inline_keyboard[1].map((b) => b.text),
    [texts.buttons.perDay(1, false), texts.buttons.perDay(2, false), texts.buttons.perDay(3, true)]
  );
});

test('пауза на 3 дня включается и снимается', async () => {
  const { bot, store } = boot();
  await click(bot, 'st:m3');

  const { mutedUntil } = store.calls.settings[0].patch;
  assert.ok(Math.abs(mutedUntil - Date.now() - 3 * DAY) < 5000);
  assert.equal(bot.edits[0].text, texts.settings({ nudges: true, perDay: 2, mutedDate: localDate(mutedUntil, TZ) }));
  assert.deepEqual(bot.edits[0].options.reply_markup.inline_keyboard[2].map((b) => b.callback_data), ['st:m0']);

  await click(bot, 'st:m0');
  assert.deepEqual(store.calls.settings[1].patch, { mutedUntil: null });
  assert.ok(bot.edits[1].text.includes('Пауза: йўқ'));
});

test('настройки: чужой, неизвестное действие и «служебные» слова ничего не меняют', async () => {
  const { bot, store } = boot();
  await click(bot, 'st:off', IDS.stranger);
  await click(bot, 'st:hack');
  await click(bot, 'st:constructor');
  await click(bot, 'st:__proto__');
  await click(bot, 'st');
  assert.deepEqual(store.calls.settings, []);
  assert.equal(bot.edits.length, 0);
  assert.equal(bot.sent.length, 0);
});

test('/settings чужому — отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/settings'));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
});

// ── кнопки под напоминаниями ────────────────────────────────────────────

test('«Савол бер» присылает вопрос для разговора', async () => {
  const { bot } = boot();
  await click(bot, 'nd:talk');
  assert.equal(bot.sent.length, 1);
  assert.equal(bot.sent[0].options.parse_mode, 'HTML');
  assert.ok(bot.sent[0].text.includes('<b>Янги савол:</b>'));
});

test('«Бугун бас» гасит остаток сегодняшнего дня', async () => {
  const { bot, store } = boot();
  await click(bot, 'nd:snooze');
  assert.deepEqual(store.calls.snoozed, [{ tgId: String(IDS.allowed), date: localDate(new Date(), TZ) }]);
  assert.deepEqual(sentTexts(bot), [texts.snoozed]);
});

test('«3 кун жим» ставит паузу', async () => {
  const { bot, store } = boot();
  await click(bot, 'nd:mute3');
  assert.ok(Math.abs(store.calls.settings[0].patch.mutedUntil - Date.now() - 3 * DAY) < 5000);
  assert.deepEqual(sentTexts(bot), [texts.muted3]);
});

test('кнопки напоминаний: чужой и неизвестное действие — без последствий', async () => {
  const { bot, store } = boot();
  await click(bot, 'nd:snooze', IDS.stranger);
  await click(bot, 'nd:hack');
  await click(bot, 'nd');
  assert.equal(bot.sent.length, 0);
  assert.deepEqual(store.calls.snoozed, []);
  assert.deepEqual(store.calls.settings, []);
});
