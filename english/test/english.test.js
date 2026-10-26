// english/test/english.test.js — без БД и без Telegram: подставные бот и хранилище.
// Запуск: npm run test:english
const test = require('node:test');
const assert = require('node:assert/strict');

const { loadEnglishConfig, parseIds } = require('../config');
const { startEnglishBot } = require('../index');
const texts = require('../texts');

// Логи бота в тестах не нужны.
console.log = () => {};
console.warn = () => {};

// Имитирует node-telegram-bot-api: onText-обработчики и 'message' срабатывают на одно сообщение.
class FakeBot {
  constructor(token, opts) {
    this.token = token;
    this.opts = opts;
    this.sent = [];
    this.textHandlers = [];
    this.listeners = {};
  }
  onText(re, cb) {
    this.textHandlers.push({ re, cb });
  }
  on(event, cb) {
    (this.listeners[event] = this.listeners[event] || []).push(cb);
  }
  async sendMessage(chatId, text) {
    this.sent.push({ chatId, text });
    return { message_id: this.sent.length };
  }
  async receive(msg) {
    const text = typeof msg.text === 'string' ? msg.text : '';
    for (const { re, cb } of this.textHandlers) {
      const m = re.exec(text);
      if (m) await cb(msg, m);
    }
    for (const cb of this.listeners.message || []) await cb(msg);
  }
}

const ALLOWED = 111;
const ADMIN = 999;
const STRANGER = 555;

function msg(fromId, text, extra = {}) {
  return {
    chat: { id: fromId, type: 'private' },
    from: { id: fromId, first_name: 'Тест' },
    text,
    ...extra,
  };
}

function boot(env = {}, users) {
  const touched = [];
  const store = users || {
    touch: async (from) => {
      touched.push(from.id);
    },
  };
  const bot = startEnglishBot({
    env: {
      ENGLISH_BOT_TOKEN: 'fake-token',
      ENGLISH_ALLOWED_TG_IDS: String(ALLOWED),
      ENGLISH_ADMIN_TG_ID: String(ADMIN),
      ...env,
    },
    BotClass: FakeBot,
    users: store,
  });
  return { bot, touched };
}

const sentTexts = (bot) => bot.sent.map((m) => m.text);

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
  const cfg = loadEnglishConfig({ ENGLISH_ADMIN_TG_ID: '1', TELEGRAM_USER_ID: '2' });
  assert.equal(cfg.adminId, '1');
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
  const { bot, touched } = boot();
  await bot.receive(msg(ALLOWED, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
  assert.deepEqual(touched, [ALLOWED]);
});

test('/start с параметром и с @именем бота тоже работает', async () => {
  const { bot } = boot();
  await bot.receive(msg(ALLOWED, '/start abc'));
  await bot.receive(msg(ALLOWED, '/start@SomeBot'));
  assert.equal(bot.sent.length, 2);
});

test('админ имеет доступ без записи в ENGLISH_ALLOWED_TG_IDS', async () => {
  const { bot } = boot();
  await bot.receive(msg(ADMIN, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
});

test('сбой записи профиля не мешает приветствию', async () => {
  const { bot } = boot({}, {
    touch: async () => {
      throw new Error('db down');
    },
  });
  await bot.receive(msg(ALLOWED, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.greeting('Тест')]);
});

test('чужой: один отказ, повторы в течение минуты без ответа, профиль не пишем', async () => {
  const { bot, touched } = boot();
  await bot.receive(msg(STRANGER, '/start'));
  await bot.receive(msg(STRANGER, 'привет'));
  await bot.receive(msg(STRANGER, undefined, { voice: { file_id: 'x' } }));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
  assert.deepEqual(touched, []);
});

test('каждому чужому — свой отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(STRANGER, '/start'));
  await bot.receive(msg(556, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.refusal, texts.refusal]);
});

test('группы игнорируются, даже для своих', async () => {
  const { bot } = boot();
  const group = { chat: { id: -100, type: 'group' } };
  await bot.receive(msg(ALLOWED, '/start', group));
  await bot.receive(msg(ALLOWED, '/id', group));
  await bot.receive(msg(ALLOWED, 'hello', group));
  assert.equal(bot.sent.length, 0);
});

// ── /id ─────────────────────────────────────────────────────────────────

test('/id чужому: его ID и «рухсат йўқ», без лишнего отказа', async () => {
  const { bot } = boot();
  await bot.receive(msg(STRANGER, '/id'));
  assert.deepEqual(sentTexts(bot), [texts.id(STRANGER, false)]);
});

test('/id своему: «рухсат бор»', async () => {
  const { bot } = boot();
  await bot.receive(msg(ALLOWED, '/id'));
  assert.deepEqual(sentTexts(bot), [texts.id(ALLOWED, true)]);
});

test('пустой список доступа: бот стартует, но отвечает только на /id', async () => {
  const bot = startEnglishBot({
    env: { ENGLISH_BOT_TOKEN: 't' },
    BotClass: FakeBot,
    users: { touch: async () => {} },
  });
  await bot.receive(msg(STRANGER, '/id'));
  await bot.receive(msg(STRANGER, '/start'));
  assert.deepEqual(sentTexts(bot), [texts.id(STRANGER, false), texts.refusal]);
});

// ── сообщения и команды ─────────────────────────────────────────────────

test('голос и текст своего: заглушка, команды не дублируются', async () => {
  const { bot } = boot();
  await bot.receive(msg(ALLOWED, undefined, { voice: { file_id: 'x' } }));
  await bot.receive(msg(ALLOWED, 'Hello'));
  assert.deepEqual(sentTexts(bot), [texts.placeholder, texts.placeholder]);
});

test('/help — справка, неизвестная команда — подсказка', async () => {
  const { bot } = boot();
  await bot.receive(msg(ALLOWED, '/help'));
  await bot.receive(msg(ALLOWED, '/foo'));
  assert.deepEqual(sentTexts(bot), [texts.help, texts.unknownCommand]);
});

// ── тексты и модель ─────────────────────────────────────────────────────

test('все тексты — кириллица; латиница только в технических словах', () => {
  const samples = [
    texts.refusal,
    texts.greeting('Дўст'),
    texts.help,
    texts.id(1, true),
    texts.id(1, false),
    texts.placeholder,
    texts.unknownCommand,
    texts.error,
  ];
  for (const s of samples) {
    const stripped = s.replace(/Telegram|ID|\/start|\/help|\/id/g, '');
    assert.doesNotMatch(stripped, /[A-Za-z]/, `латиница в тексте: ${s}`);
  }
});

test('модель EngUser: коллекция eng_users и значения по умолчанию', () => {
  const EngUser = require('../models/EngUser');
  const u = new EngUser({ tgId: '1' });
  assert.equal(EngUser.collection.name, 'eng_users');
  assert.equal(u.lang, 'uz-Cyrl');
  assert.equal(u.level, 'A2-B1');
  assert.equal(u.validateSync(), undefined);
  assert.ok(new EngUser({}).validateSync().errors.tgId);
});
