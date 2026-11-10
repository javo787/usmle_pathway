// english/test/memorycmd.test.js — /memory: список запомненного, удаление одного факта и всех.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDS, msg, callbackQuery, boot, sentTexts } = require('./helpers');

const texts = require('../texts');

const click = (bot, data, from = IDS.allowed) => bot.callback(callbackQuery(from, data));
const rows = (options) => options.reply_markup.inline_keyboard.map((row) => row.map((b) => b.callback_data));

function seed(store, list) {
  store.addUser(IDS.allowed, {
    facts: list.map(([text, kind], i) => ({ _id: String(i + 1).padStart(24, 'c'), text, kind, askedAt: null })),
  });
}
const idOf = (n) => String(n).padStart(24, 'c');

test('/memory без фактов: объяснение и без кнопок', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/memory'));
  assert.deepEqual(sentTexts(bot), [texts.memoryEmpty]);
  assert.equal(bot.sent[0].options.reply_markup, undefined);
});

test('/memory: новые факты первыми, значки по видам, кнопки удаления и «Ҳаммасини унут»', async () => {
  const { bot, store } = boot();
  seed(store, [['Likes K-pop', 'interest'], ['Has an English exam on Friday', 'plan'], ['Has a cat', 'detail']]);
  await bot.receive(msg(IDS.allowed, '/memory'));

  const { text, options } = bot.sent[0];
  assert.equal(options.parse_mode, 'HTML');
  assert.equal(
    text,
    texts.memory([
      { kind: 'detail', text: 'Has a cat' },
      { kind: 'plan', text: 'Has an English exam on Friday' },
      { kind: 'interest', text: 'Likes K-pop' },
    ])
  );
  assert.ok(text.includes('1. 📝 Has a cat') && text.includes('2. 📅 Has an English exam') && text.includes('3. ❤️ Likes K-pop'));
  assert.deepEqual(rows(options), [[`mm:d:${idOf(3)}`, `mm:d:${idOf(2)}`, `mm:d:${idOf(1)}`], ['mm:clear']]);
  assert.deepEqual(options.reply_markup.inline_keyboard[0].map((b) => b.text), ['🗑 1', '🗑 2', '🗑 3']);
});

test('факт с угловыми скобками в списке экранируется', async () => {
  const { bot, store } = boot();
  seed(store, [['Likes <b>bold</b> & more', 'interest']]);
  await bot.receive(msg(IDS.allowed, '/memory'));
  assert.ok(bot.sent[0].text.includes('Likes &lt;b&gt;bold&lt;/b&gt; &amp; more'));
});

test('показывается не больше 10 фактов, кнопки по 5 в ряд', async () => {
  const { bot, store } = boot();
  seed(store, Array.from({ length: 12 }, (_, i) => [`Likes thing ${i}`, 'interest']));
  await bot.receive(msg(IDS.allowed, '/memory'));
  const grid = rows(bot.sent[0].options);
  assert.deepEqual(grid.map((r) => r.length), [5, 5, 1]);
  assert.ok(bot.sent[0].text.includes('Likes thing 11') && !bot.sent[0].text.includes('Likes thing 1\n') );
});

test('удаление одного факта: он исчезает, список перерисовывается; последний факт — «пусто» без кнопок', async () => {
  const { bot, store } = boot();
  seed(store, [['Likes K-pop', 'interest'], ['Has a cat', 'detail']]);

  await click(bot, `mm:d:${idOf(2)}`);
  assert.deepEqual(store.calls.deletedFacts, [{ tgId: String(IDS.allowed), factId: idOf(2) }]);
  assert.equal(bot.edits[0].text, texts.memory([{ kind: 'interest', text: 'Likes K-pop' }]));
  assert.deepEqual(rows(bot.edits[0].options), [[`mm:d:${idOf(1)}`], ['mm:clear']]);

  await click(bot, `mm:d:${idOf(1)}`);
  assert.equal(bot.edits[1].text, texts.memoryEmpty);
  assert.deepEqual(bot.edits[1].options.reply_markup, { inline_keyboard: [] });
});

test('«Ҳаммасини унут» стирает все факты', async () => {
  const { bot, store } = boot();
  seed(store, [['Likes K-pop', 'interest'], ['Has a cat', 'detail']]);
  await click(bot, 'mm:clear');
  assert.deepEqual(store.calls.clearedFacts, [String(IDS.allowed)]);
  assert.equal(bot.edits[0].text, texts.memoryEmpty);
  assert.deepEqual(await store.listFacts(IDS.allowed), []);
});

test('память: чужой, мусорный id и неизвестное действие ничего не меняют', async () => {
  const { bot, store } = boot();
  seed(store, [['Likes K-pop', 'interest']]);
  await click(bot, `mm:d:${idOf(1)}`, IDS.stranger);
  await click(bot, 'mm:d:not-an-id');
  await click(bot, 'mm:d');
  await click(bot, 'mm:hack');
  await click(bot, 'mm');
  assert.deepEqual(store.calls.deletedFacts, []);
  assert.deepEqual(store.calls.clearedFacts, []);
  assert.equal(bot.edits.length, 0);
});

test('/memory чужому — отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/memory'));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
});
