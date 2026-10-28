// english/test/helpers.js — общие заглушки для тестов: подставной Telegram-бот, хранилище и разбор.
// Каждый тестовый файл запускается отдельным процессом, поэтому глушить консоль здесь безопасно.
const { startEnglishBot } = require('../index');

console.log = () => {};
console.warn = () => {};
console.error = () => {};

const IDS = { allowed: 111, admin: 999, stranger: 555 };

// Имитирует node-telegram-bot-api: onText-обработчики и 'message' срабатывают на одно сообщение.
class FakeBot {
  constructor(token, opts) {
    this.token = token;
    this.opts = opts;
    this.sent = [];
    this.actions = [];
    this.answered = [];
    this.textHandlers = [];
    this.listeners = {};
    this.failHtml = false; // имитация "can't parse entities"
  }
  onText(re, cb) {
    this.textHandlers.push({ re, cb });
  }
  on(event, cb) {
    (this.listeners[event] = this.listeners[event] || []).push(cb);
  }
  async sendMessage(chatId, text, options) {
    if (this.failHtml && options && options.parse_mode === 'HTML') {
      throw new Error("ETELEGRAM: 400 Bad Request: can't parse entities");
    }
    this.sent.push({ chatId, text, options });
    return { message_id: this.sent.length };
  }
  sendChatAction(chatId, action) {
    this.actions.push({ chatId, action });
    return Promise.resolve(true);
  }
  answerCallbackQuery(id) {
    this.answered.push(id);
    return Promise.resolve(true);
  }
  async receive(message) {
    const text = typeof message.text === 'string' ? message.text : '';
    for (const { re, cb } of this.textHandlers) {
      const m = re.exec(text);
      if (m) await cb(message, m);
    }
    for (const cb of this.listeners.message || []) await cb(message);
  }
  async callback(query) {
    for (const cb of this.listeners.callback_query || []) await cb(query);
  }
}

function msg(fromId, text, extra = {}) {
  return {
    chat: { id: fromId, type: 'private' },
    from: { id: fromId, first_name: 'Тест' },
    text,
    ...extra,
  };
}

function voice(fromId, seconds = 5, extra = {}) {
  return msg(fromId, undefined, {
    voice: { file_id: 'voice-file', duration: seconds, file_size: 20000 },
    ...extra,
  });
}

function callbackQuery(fromId, data, chatType = 'private') {
  return {
    id: 'cb-1',
    from: { id: fromId },
    message: { chat: { id: fromId, type: chatType }, message_id: 1 },
    data,
  };
}

// Уже нормализованный разбор (как возвращает ai/analyze).
function sampleAnalysis(overrides = {}) {
  return {
    status: 'ok',
    transcript: 'I very like pizza and yesterday I go to cinema',
    corrected: 'I really like pizza, and yesterday I went to the cinema',
    praise: 'Узун гап тузибсан — яхши!',
    mistakes: [
      { wrong: 'I very like', right: 'I really like', category: 'word_order', why: '«Very» феълдан олдин келмайди: «really like» дейилади.' },
      { wrong: 'I go to cinema', right: 'I went to the cinema', category: 'tense', why: '«Yesterday» — ўтган замон: go → went.' },
    ],
    upgrades: [{ instead: 'I like pizza', say: "I'm really into pizza", why: 'Табиийроқ ва жонлироқ эшитилади.' }],
    pronunciation: [],
    vocab: [
      { word: 'topping', uz: 'устига қўшиладиган нарса', example: 'My favorite topping is mushrooms.' },
      { word: 'to be into something', uz: 'бирор нарсага қизиқиш', example: "I'm into music." },
      { word: 'crispy crust', uz: 'қарсилдоқ хамир', example: 'I love a crispy crust.' },
    ],
    bridge: '',
    reply: 'Pizza is the best! What topping do you like the most?',
    replyUz: 'Пицца — энг яхшиси! Қайси қўшимчани энг кўп яхши кўрасан?',
    level: 'A2',
    ...overrides,
  };
}

// Хранилище в памяти: те же методы, что в store.js, плюс журнал вызовов.
function fakeStore(overrides = {}) {
  const calls = { touch: [], saved: [] };
  const entries = new Map();
  let seq = 0;
  return {
    calls,
    touch: async (from) => {
      calls.touch.push(from.id);
    },
    countSince: async () => 0,
    recentContext: async () => [],
    saveAnalysis: async (entry) => {
      const id = String(++seq).padStart(24, 'a'); // 24 hex-символа, как ObjectId
      entries.set(id, { ...entry.analysis, tgId: entry.tgId });
      calls.saved.push(entry);
      return id;
    },
    getEntry: async (tgId, id) => {
      const e = entries.get(id);
      return e && e.tgId === String(tgId) ? e : null;
    },
    ...overrides,
  };
}

function boot(env = {}, deps = {}) {
  const store = deps.store || fakeStore();
  const analyzeCalls = [];
  const fetchCalls = [];
  const analyze =
    deps.analyze ||
    (async (input) => {
      analyzeCalls.push(input);
      return { analysis: sampleAnalysis(deps.analysis || {}), meta: { attempts: 1, ms: 1, warnings: [] } };
    });
  const fetchAudio =
    deps.fetchAudio ||
    (async (bot, fileId) => {
      fetchCalls.push(fileId);
      return { base64: 'AAAA', mimeType: 'audio/ogg' };
    });
  const bot = startEnglishBot({
    env: {
      ENGLISH_BOT_TOKEN: 'fake-token',
      ENGLISH_ALLOWED_TG_IDS: String(IDS.allowed),
      ENGLISH_ADMIN_TG_ID: String(IDS.admin),
      ...env,
    },
    BotClass: FakeBot,
    store,
    analyze,
    fetchAudio,
  });
  return { bot, store, analyzeCalls, fetchCalls };
}

const sentTexts = (bot) => bot.sent.map((m) => m.text);

module.exports = { FakeBot, IDS, msg, voice, callbackQuery, sampleAnalysis, fakeStore, boot, sentTexts };
