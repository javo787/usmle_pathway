// english/test/helpers.js — общие заглушки для тестов: подставной Telegram-бот, хранилище и разбор.
// Каждый тестовый файл запускается отдельным процессом, поэтому глушить консоль здесь безопасно.
const { startEnglishBot } = require('../index');
const { applyPractice } = require('../progress');
const { gradeCard, isLearned } = require('../srs');
const { ALL_SLOTS } = require('../nudges');
const { dedupeFacts } = require('../memory');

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
    this.edits = [];
    this.textHandlers = [];
    this.listeners = {};
    this.failHtml = false; // имитация "can't parse entities"
    this.failEdit = false; // имитация «сообщение нельзя править»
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
  async editMessageText(text, options) {
    if (this.failEdit) throw new Error('ETELEGRAM: 400 Bad Request: message to edit not found');
    this.edits.push({ text, options });
    return true;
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
    facts: [],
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
// Серия и интервалы считаются настоящими чистыми функциями (progress.js, srs.js).
function fakeStore(overrides = {}) {
  const calls = {
    touch: [], saved: [], practice: [], graded: [], forgot: [], nudged: [], weekly: [], snoozed: [], settings: [],
    facts: [], deletedFacts: [], clearedFacts: [], asked: [],
  };
  let factSeq = 0;
  const entries = new Map();
  const words = new Map();
  const stats = new Map();
  const users = new Map();
  let seq = 0;
  let wordSeq = 0;
  const emptyStats = () => ({ streak: 0, bestStreak: 0, freezes: 0, xp: 0, lastPracticeDate: '' });
  const publicCard = (w) => ({ id: w.id, word: w.word, uz: w.uz, example: w.example, box: w.box, dueAt: w.dueAt });

  return {
    calls,
    words,
    stats,
    users,
    // помощник для тестов: профиль с настройками, серией и состоянием напоминаний
    addUser(tgId, doc = {}) {
      const id = String(tgId);
      users.set(id, { tgId: id, createdAt: new Date('2026-01-01T00:00:00Z'), ...doc });
      if (doc.stats) stats.set(id, doc.stats);
      return users.get(id);
    },
    // помощник для тестов: добавляет слово (по умолчанию уже пора повторять)
    addWord(tgId, partial = {}) {
      const id = String(++wordSeq).padStart(24, 'b'); // 24 hex-символа, как ObjectId
      const w = {
        id,
        tgId: String(tgId),
        word: 'topping',
        uz: 'устига қўшимча',
        example: 'My favorite topping is mushrooms.',
        box: 0,
        dueAt: new Date(0),
        ...partial,
      };
      words.set(id, w);
      return w;
    },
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
    recordPractice: async (tgId, { xp, today }) => {
      calls.practice.push({ tgId: String(tgId), xp, today });
      const prev = stats.get(String(tgId)) || emptyStats();
      const r = applyPractice(prev, today);
      const next = { ...r.stats, xp: prev.xp + xp };
      stats.set(String(tgId), next);
      return { stats: next, events: r.events, gainedXp: xp };
    },
    dueWords: async (tgId, now, limit = 1) =>
      [...words.values()]
        .filter((w) => w.tgId === String(tgId) && w.dueAt <= now)
        .sort((a, b) => a.dueAt - b.dueAt)
        .slice(0, limit)
        .map(publicCard),
    getWord: async (tgId, id) => {
      const w = words.get(id);
      return w && w.tgId === String(tgId) ? publicCard(w) : null;
    },
    gradeWord: async (tgId, id, correct, now) => {
      const w = words.get(id);
      if (!w || w.tgId !== String(tgId) || w.dueAt > now) return null; // как в store.js: двойной тап не засчитывается
      Object.assign(w, gradeCard(w, correct, now));
      calls.graded.push({ id, correct });
      return { ...publicCard(w), learned: isLearned(w) };
    },
    countWords: async (tgId) => [...words.values()].filter((w) => w.tgId === String(tgId)).length,
    progressSummary: async (tgId) => ({
      stats: stats.get(String(tgId)) || emptyStats(),
      weekMessages: calls.saved.length,
      vocab: { total: words.size, learned: 0, due: 0 },
      topMistakes: [],
    }),
    forgetAll: async (tgId) => {
      calls.forgot.push(String(tgId));
    },
    getUser: async (tgId) => {
      const u = users.get(String(tgId));
      return u ? { ...u, stats: stats.get(String(tgId)) || u.stats } : null;
    },
    listNudgeUsers: async () =>
      [...users.values()]
        .filter((u) => !u.settings || u.settings.nudges !== false)
        .map((u) => ({ ...u, stats: stats.get(u.tgId) || u.stats })),
    countDue: async (tgId, now) =>
      [...words.values()].filter((w) => w.tgId === String(tgId) && w.dueAt <= now).length,
    markNudged: async (tgId, nudge) => {
      calls.nudged.push({ tgId: String(tgId), nudge });
      const u = users.get(String(tgId));
      if (u) u.nudge = nudge;
    },
    markWeekly: async (tgId, date) => {
      calls.weekly.push({ tgId: String(tgId), date });
      const u = users.get(String(tgId));
      if (u) u.weekly = { lastDate: date };
    },
    snoozeToday: async (tgId, date) => {
      calls.snoozed.push({ tgId: String(tgId), date });
      const u = users.get(String(tgId));
      if (u) u.nudge = { ...(u.nudge || {}), date, sentSlots: ALL_SLOTS };
    },
    // память: факты лежат в профиле, как в настоящем хранилище
    addFacts: async (tgId, facts, now = new Date()) => {
      calls.facts.push({ tgId: String(tgId), facts });
      const id = String(tgId);
      const u = users.get(id) || { tgId: id, createdAt: new Date() };
      u.facts = u.facts || [];
      users.set(id, u);
      const fresh = dedupeFacts(facts, u.facts);
      for (const f of fresh) u.facts.push({ ...f, _id: String(++factSeq).padStart(24, 'c'), askedAt: null, createdAt: now });
      return fresh.length;
    },
    recentFacts: async (tgId, limit = 8) =>
      ((users.get(String(tgId)) || {}).facts || []).slice(-limit).reverse().map((f) => f.text),
    listFacts: async (tgId, limit = 10) =>
      ((users.get(String(tgId)) || {}).facts || [])
        .slice(-limit)
        .reverse()
        .map((f) => ({ id: f._id, text: f.text, kind: f.kind })),
    deleteFact: async (tgId, factId) => {
      calls.deletedFacts.push({ tgId: String(tgId), factId });
      const u = users.get(String(tgId));
      if (u) u.facts = (u.facts || []).filter((f) => f._id !== factId);
    },
    clearFacts: async (tgId) => {
      calls.clearedFacts.push(String(tgId));
      const u = users.get(String(tgId));
      if (u) u.facts = [];
    },
    markFactAsked: async (tgId, factId, now) => {
      calls.asked.push({ tgId: String(tgId), factId, now });
      const u = users.get(String(tgId));
      const f = u && (u.facts || []).find((x) => x._id === factId);
      if (f) f.askedAt = now;
    },
    updateSettings: async (tgId, patch) => {
      calls.settings.push({ tgId: String(tgId), patch });
      const id = String(tgId);
      const u = users.get(id) || { tgId: id, createdAt: new Date() };
      u.settings = { ...(u.settings || {}), ...patch };
      users.set(id, u);
      return { ...u, stats: stats.get(id) || u.stats };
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
