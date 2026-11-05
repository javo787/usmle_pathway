// english/test/english.test.js — конфиг, запуск, доступ, команды, тексты и модели.
// Без БД и без Telegram: подставные бот и хранилище. Запуск: npm run test:english
const test = require('node:test');
const assert = require('node:assert/strict');

const { FakeBot, IDS, msg, voice, boot, sentTexts } = require('./helpers');
const { loadEnglishConfig, parseIds } = require('../config');
const { startEnglishBot } = require('../index');
const texts = require('../texts');
const prompts = require('../content/prompts');

// ── конфиг ──────────────────────────────────────────────────────────────

test('parseIds оставляет только числа', () => {
  assert.deepEqual(parseIds('123, 456,abc, ,789'), ['123', '456', '789']);
  assert.deepEqual(parseIds(undefined), []);
});

test('config: админ по умолчанию — владелец основного бота, и он всегда разрешён', () => {
  const cfg = loadEnglishConfig({ TELEGRAM_USER_ID: '42', ENGLISH_ALLOWED_TG_IDS: '7' });
  assert.equal(cfg.adminId, '42');
  assert.deepEqual([...cfg.allowedIds].sort(), ['42', '7']);
});

test('config: ENGLISH_ADMIN_TG_ID важнее TELEGRAM_USER_ID', () => {
  assert.equal(loadEnglishConfig({ ENGLISH_ADMIN_TG_ID: '1', TELEGRAM_USER_ID: '2' }).adminId, '1');
});

test('config: лимиты по умолчанию и защита от мусора в env', () => {
  const d = loadEnglishConfig({});
  assert.equal(d.dailyLimit, 40);
  assert.equal(d.maxVoiceSec, 120);
  assert.equal(d.entryTtlDays, 30);
  assert.equal(d.geminiModel, 'gemini-2.5-flash');
  const weird = loadEnglishConfig({ ENGLISH_DAILY_LIMIT: '99999', ENGLISH_MAX_VOICE_SEC: 'abc', ENGLISH_ENTRY_TTL_DAYS: '0' });
  assert.equal(weird.dailyLimit, 500);
  assert.equal(weird.maxVoiceSec, 120);
  assert.equal(weird.entryTtlDays, 1);
});

// ── запуск ──────────────────────────────────────────────────────────────

test('без ENGLISH_BOT_TOKEN бот не запускается и не падает', () => {
  let constructed = false;
  class Boom {
    constructor() {
      constructed = true;
    }
  }
  assert.equal(startEnglishBot({ env: {}, BotClass: Boom }), null);
  assert.equal(constructed, false);
});

test('токен совпал с токеном основного бота — не запускаем', () => {
  let constructed = false;
  class Boom {
    constructor() {
      constructed = true;
    }
  }
  const env = { ENGLISH_BOT_TOKEN: 'same', TELEGRAM_BOT_TOKEN: 'same', ENGLISH_ALLOWED_TG_IDS: '1' };
  assert.equal(startEnglishBot({ env, BotClass: Boom }), null);
  assert.equal(constructed, false);
});

test('со своим токеном стартует polling', () => {
  const { bot } = boot();
  assert.ok(bot instanceof FakeBot);
  assert.equal(bot.token, 'fake-token');
  assert.deepEqual(bot.opts, { polling: true });
});

// ── доступ ──────────────────────────────────────────────────────────────

test('/start своему: приветствие и запись профиля', async () => {
  const { bot, store } = boot();
  await bot.receive(msg(IDS.allowed, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
  assert.deepEqual(store.calls.touch, [IDS.allowed]);
});

test('/start с параметром и с @именем бота тоже работает', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/start abc'));
  await bot.receive(msg(IDS.allowed, '/start@SomeBot'));
  assert.equal(bot.sent.length, 2);
});

test('админ имеет доступ без записи в ENGLISH_ALLOWED_TG_IDS', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.admin, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
});

test('сбой записи профиля не мешает приветствию', async () => {
  const { bot, store } = boot({}, { store: undefined });
  store.touch = async () => {
    throw new Error('db down');
  };
  await bot.receive(msg(IDS.allowed, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
});

test('чужой: один отказ, повторы в течение минуты без ответа, разбор не запускается', async () => {
  const { bot, store, analyzeCalls, fetchCalls } = boot();
  await bot.receive(msg(IDS.stranger, '/start'));
  await bot.receive(msg(IDS.stranger, 'hello'));
  await bot.receive(voice(IDS.stranger));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
  assert.deepEqual(store.calls.touch, []);
  assert.equal(analyzeCalls.length, 0);
  assert.equal(fetchCalls.length, 0);
});

test('каждому чужому — свой отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/start'));
  await bot.receive(msg(556, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.refusal, texts.refusal]);
});

test('группы игнорируются, даже для своих', async () => {
  const { bot } = boot();
  const group = { chat: { id: -100, type: 'group' } };
  await bot.receive(msg(IDS.allowed, '/start', group));
  await bot.receive(msg(IDS.allowed, '/id', group));
  await bot.receive(msg(IDS.allowed, '/talk', group));
  await bot.receive(msg(IDS.allowed, 'hello', group));
  assert.equal(bot.sent.length, 0);
});

// ── /id ─────────────────────────────────────────────────────────────────

test('/id чужому: его ID и «нет доступа», без лишнего отказа', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/id'));
  assert.deepEqual(sentTexts(bot), [texts.id(IDS.stranger, false)]);
});

test('/id своему: «рухсат бор»', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/id'));
  assert.deepEqual(sentTexts(bot), [texts.id(IDS.allowed, true)]);
});

test('пустой список доступа: бот стартует, но отвечает только на /id', async () => {
  const bot = startEnglishBot({
    env: { ENGLISH_BOT_TOKEN: 't' },
    BotClass: FakeBot,
    store: { touch: async () => {} },
    analyze: async () => assert.fail('разбор не должен вызываться'),
    fetchAudio: async () => assert.fail('загрузка не должна вызываться'),
  });
  await bot.receive(msg(IDS.stranger, '/id'));
  await bot.receive(msg(IDS.stranger, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.id(IDS.stranger, false), texts.refusal]);
});

// ── команды ─────────────────────────────────────────────────────────────

test('/help — справка, неизвестная команда — подсказка', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/help'));
  await bot.receive(msg(IDS.allowed, '/foo'));
  assert.deepEqual(sentTexts(bot), [texts.help, texts.unknownCommand]);
});

test('известные команды отвечают один раз, а не дублируются общим обработчиком', async () => {
  const { bot, analyzeCalls } = boot();
  await bot.receive(msg(IDS.allowed, '/talk'));
  assert.equal(bot.sent.length, 1);
  assert.equal(analyzeCalls.length, 0);
});

test('стикер и подобное — подсказка, служебное сообщение — тишина', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, undefined, { sticker: { file_id: 's' } }));
  await bot.receive(msg(IDS.allowed, undefined, { pinned_message: {} }));
  assert.deepEqual(sentTexts(bot), [texts.sendVoiceHint]);
});

// ── тексты ──────────────────────────────────────────────────────────────

test('все тексты — кириллица; латиница только в технических словах', () => {
  const samples = [
    texts.refusal,
    texts.greeting('Дўст'),
    texts.help,
    texts.id(1, true),
    texts.id(1, false),
    texts.unknownCommand,
    texts.error,
    texts.busy,
    texts.tooShort,
    texts.tooLong(120),
    texts.tooLongText,
    texts.dailyLimit,
    texts.analyzeFailed,
    texts.blocked,
    texts.sendVoiceHint,
    texts.noSpeech,
    texts.unclear,
    texts.expired,
    texts.translation('Таржима'),
    texts.retryPrompt('Тест'),
    texts.footer({ streak: 3, xp: 50, gained: 10, freezes: 1 }),
    ...['milestone', 'freeze_earned', 'freeze_used', 'streak_lost'].map((type) => texts.event({ type, days: 7, was: 5 })),
    texts.reviewCard({ n: 1, total: 5, uz: 'Тест', hint: '···' }),
    texts.reviewShown({ uz: 'Тест', word: 'тест', example: '' }),
    texts.reviewResult({ correct: true, word: 'тест', gained: 2 }),
    texts.reviewResult({ correct: false, word: 'тест', gained: 1 }),
    texts.noWords(0),
    texts.noWords(3),
    texts.reviewFinished(3),
    texts.alreadyDone,
    texts.progress({ streak: 1, bestStreak: 2, freezes: 0, xp: 5, weekMessages: 3, vocab: { total: 1, learned: 0, due: 0 }, topMistakes: [] }),
    texts.forgetAsk,
    texts.forgetDone,
    texts.forgetCancelled,
    texts.progress(
      { streak: 1, bestStreak: 2, freezes: 0, xp: 5, weekMessages: 3, vocab: { total: 1, learned: 0, due: 0 }, topMistakes: [] },
      { weekly: true }
    ),
    ...Object.values(texts.nudge).flatMap((variants) => variants.map((make) => make({ streak: 7 }))),
    texts.settings({ nudges: true, perDay: 2, mutedDate: '' }),
    texts.settings({ nudges: false, perDay: 3, mutedDate: '2026-11-01' }),
    texts.snoozed,
    texts.muted3,
    texts.memoryEmpty,
    texts.memory([{ kind: 'interest', text: 'Тест' }, { kind: 'plan', text: 'Тест' }, { kind: 'detail', text: 'Тест' }]),
    texts.buttons.memoryDelete(3),
    ...Object.values(texts.card),
    ...Object.values(texts.buttons).filter((b) => typeof b === 'string'),
    texts.buttons.perDay(2, true),
    texts.buttons.perDay(3, false),
  ];
  for (const s of samples) {
    const stripped = s
      .replace(/<[^>]+>/g, '')
      .replace(/Telegram|ID|XP|\/[a-z]+/g, ''); // команды и названия — технические слова
    assert.doesNotMatch(stripped, /[A-Za-z]/, `латиница в тексте: ${s}`);
  }
});

test('банк вопросов /talk: уникальные id, вопрос и две фразы, узбекский — кириллицей', () => {
  assert.ok(prompts.length >= 30);
  assert.equal(new Set(prompts.map((p) => p.id)).size, prompts.length);
  for (const p of prompts) {
    assert.ok(/[?.]$/.test(p.q), `вопрос без знака: ${p.id}`);
    assert.equal(p.phrases.length, 2, `нужно 2 фразы: ${p.id}`);
    for (const [en, uz] of p.phrases) {
      assert.match(en, /[A-Za-z]/);
      assert.doesNotMatch(uz, /[A-Za-z]/, `латиница в переводе: ${p.id}`);
    }
  }
});

// ── модели и хранилище ──────────────────────────────────────────────────

test('модели: коллекции, значения по умолчанию, TTL и индексы', () => {
  const EngUser = require('../models/EngUser');
  const EngEntry = require('../models/EngEntry');
  const EngMistake = require('../models/EngMistake');
  const EngVocab = require('../models/EngVocab');

  const u = new EngUser({ tgId: '1' });
  assert.equal(EngUser.collection.name, 'eng_users');
  assert.equal(u.lang, 'uz-Cyrl');
  assert.equal(u.level, 'A2-B1');
  assert.equal(u.validateSync(), undefined);
  assert.ok(new EngUser({}).validateSync().errors.tgId);
  assert.deepEqual([...u.facts], [], 'память по умолчанию пуста');
  const withFact = new EngUser({ tgId: '1', facts: [{ text: 'Likes K-pop' }] });
  assert.equal(withFact.facts[0].kind, 'detail');
  assert.equal(withFact.facts[0].askedAt, null);
  assert.equal(withFact.validateSync(), undefined);
  assert.ok(new EngUser({ tgId: '1', facts: [{ text: 'x', kind: 'secret' }] }).validateSync().errors['facts.0.kind']);

  const e = new EngEntry({ tgId: '1', kind: 'voice' });
  assert.equal(EngEntry.collection.name, 'eng_entries');
  assert.equal(e.status, 'ok');
  assert.equal(e.validateSync(), undefined);
  assert.ok(new EngEntry({ tgId: '1', kind: 'video' }).validateSync().errors.kind);
  const ttl = EngEntry.schema.indexes().find(([f]) => Object.keys(f).length === 1 && f.createdAt === 1);
  assert.equal(ttl[1].expireAfterSeconds, 30 * 24 * 60 * 60);

  assert.equal(EngMistake.collection.name, 'eng_mistakes');
  assert.equal(new EngMistake({ tgId: '1' }).category, 'other');

  assert.equal(EngVocab.collection.name, 'eng_vocab');
  assert.ok(EngVocab.schema.indexes().some(([f, o]) => f.tgId === 1 && f.key === 1 && o.unique));
  assert.ok(new EngVocab({ tgId: '1', key: 'x' }).dueAt instanceof Date);
});

test('vocabOps: upsert по слову в нижнем регистре, счётчик показов растёт', () => {
  const { vocabOps } = require('../store');
  const now = new Date('2026-01-01T00:00:00Z');
  const [op] = vocabOps('1', [{ word: 'Crispy  Crust', uz: 'x', example: 'y' }], now);
  assert.deepEqual(op.updateOne.filter, { tgId: '1', key: 'crispy crust' });
  assert.equal(op.updateOne.upsert, true);
  assert.deepEqual(op.updateOne.update.$inc, { seen: 1 });
  // новое слово впервые повторяем через сутки
  assert.deepEqual(op.updateOne.update.$setOnInsert, { box: 0, dueAt: new Date('2026-01-02T00:00:00Z') });
  assert.equal(op.updateOne.update.$set.word, 'Crispy  Crust');
});

test('у каждой категории ошибок из схемы есть подпись на узбекском', () => {
  const { CATEGORIES } = require('../ai/schema');
  for (const key of CATEGORIES) {
    assert.ok(texts.categories[key], `нет подписи для категории ${key}`);
    assert.match(texts.categories[key], /[\u0400-\u04FF]/);
  }
});
