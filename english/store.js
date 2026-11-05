// english/store.js — доступ к данным. Тонкий слой, чтобы обработчики не зависели от mongoose
// напрямую (и тестировались без БД).
const mongoose = require('mongoose');
const EngUser = require('./models/EngUser');
const EngEntry = require('./models/EngEntry');
const EngMistake = require('./models/EngMistake');
const EngVocab = require('./models/EngVocab');
const { applyPractice } = require('./progress');
const { gradeCard, firstDueAt, isLearned, LEARNED_BOX } = require('./srs');
const { ALL_SLOTS } = require('./nudges');
const { dedupeFacts, MAX_FACTS } = require('./memory');

const DAY_MS = 24 * 60 * 60 * 1000;
const idOf = (tgId) => String(tgId);
const isId = (id) => mongoose.isValidObjectId(id);

// ── профиль ─────────────────────────────────────────────────────────────

// Создаёт профиль при первом /start, дальше обновляет имя и время последней активности.
async function touch(from) {
  return EngUser.findOneAndUpdate(
    { tgId: idOf(from.id) },
    {
      $set: {
        firstName: from.first_name || '',
        username: from.username || '',
        lastActiveAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

// ── разборы, ошибки, слова ──────────────────────────────────────────────

// Слово попадает в личный словарь; повтор не дублируется, а увеличивает счётчик показов.
// Новое слово впервые повторяем через день: сегодня она его только что видела.
function vocabOps(tgId, items, now = new Date()) {
  return items.map((v) => ({
    updateOne: {
      filter: { tgId, key: v.word.toLowerCase().replace(/\s+/g, ' ').trim() },
      update: {
        $set: { word: v.word, uz: v.uz, example: v.example, lastSeenAt: now },
        $inc: { seen: 1 },
        $setOnInsert: { box: 0, dueAt: firstDueAt(now) },
      },
      upsert: true,
    },
  }));
}

// Сохраняет разбор, ошибки и слова. Возвращает id записи (для кнопок под ответом).
async function saveAnalysis({ tgId, kind, analysis: a, durationSec = 0 }) {
  const entry = await EngEntry.create({
    tgId,
    kind,
    durationSec,
    status: a.status,
    transcript: a.transcript,
    corrected: a.corrected,
    praise: a.praise,
    bridge: a.bridge,
    reply: a.reply,
    replyUz: a.replyUz,
    level: a.level,
    mistakes: a.mistakes,
    upgrades: a.upgrades,
    pronunciation: a.pronunciation,
    vocab: a.vocab,
  });

  const writes = [];
  if (a.mistakes.length) {
    writes.push(
      EngMistake.insertMany(
        a.mistakes.map((m) => ({
          tgId,
          entryId: entry._id,
          category: m.category,
          wrong: m.wrong,
          right: m.right,
          why: m.why,
        }))
      )
    );
  }
  if (a.vocab.length) writes.push(EngVocab.bulkWrite(vocabOps(tgId, a.vocab)));
  // Запись разбора уже есть: сбой словаря или ошибок не должен её терять
  await Promise.all(writes.map((p) => p.catch((e) => console.warn('[english] побочная запись:', e.message))));

  return String(entry._id);
}

async function getEntry(tgId, id) {
  if (!isId(id)) return null;
  return EngEntry.findOne({ _id: id, tgId: idOf(tgId) }).lean();
}

// Последние реплики за сутки: чтобы ответ был продолжением разговора, а не отдельной проверкой.
async function recentContext(tgId, limit = 4) {
  const rows = await EngEntry.find({
    tgId: idOf(tgId),
    status: 'ok',
    createdAt: { $gte: new Date(Date.now() - DAY_MS) },
  })
    .sort({ createdAt: -1 })
    .limit(limit)
    .select('transcript reply')
    .lean();
  return rows
    .reverse()
    .map((r) => ({ learner: r.transcript, buddy: r.reply }))
    .filter((h) => h.learner);
}

function countSince(tgId, since) {
  return EngEntry.countDocuments({ tgId: idOf(tgId), createdAt: { $gte: since } });
}

// ── серия и XP ──────────────────────────────────────────────────────────

// Засчитывает практику: серия, заморозки, XP. Возвращает { stats, events, gainedXp }.
async function recordPractice(tgId, { xp, today }) {
  const id = idOf(tgId);
  const user = (await EngUser.findOne({ tgId: id })) || new EngUser({ tgId: id });
  const prev = user.stats || {};
  const { stats, events } = applyPractice(
    {
      streak: prev.streak,
      bestStreak: prev.bestStreak,
      freezes: prev.freezes,
      lastPracticeDate: prev.lastPracticeDate,
    },
    today
  );
  const total = { ...stats, xp: (prev.xp || 0) + xp };
  user.stats = total;
  user.lastActiveAt = new Date();
  await user.save();
  return { stats: total, events, gainedXp: xp };
}

// ── повторение слов ─────────────────────────────────────────────────────

const toCard = (r) => ({
  id: String(r._id),
  word: r.word,
  uz: r.uz,
  example: r.example,
  box: r.box,
  dueAt: r.dueAt,
});

async function dueWords(tgId, now = new Date(), limit = 1) {
  const rows = await EngVocab.find({ tgId: idOf(tgId), dueAt: { $lte: now } })
    .sort({ dueAt: 1 })
    .limit(limit)
    .lean();
  return rows.map(toCard);
}

async function getWord(tgId, id) {
  if (!isId(id)) return null;
  const row = await EngVocab.findOne({ _id: id, tgId: idOf(tgId) }).lean();
  return row ? toCard(row) : null;
}

// Оценка слова. Условие dueAt <= now стоит в самом запросе на обновление:
// двойной тап по кнопке не засчитается дважды (второй запрос ничего не найдёт и вернёт null).
async function gradeWord(tgId, id, correct, now = new Date()) {
  if (!isId(id)) return null;
  const card = await EngVocab.findOne({ _id: id, tgId: idOf(tgId) }).lean();
  if (!card) return null;
  const next = gradeCard(card, correct, now);
  const updated = await EngVocab.findOneAndUpdate(
    { _id: id, tgId: idOf(tgId), dueAt: { $lte: now } },
    { $set: { box: next.box, dueAt: next.dueAt, lastReviewedAt: now } },
    { new: true }
  ).lean();
  return updated ? { ...toCard(updated), learned: isLearned(updated) } : null;
}

const countWords = (tgId) => EngVocab.countDocuments({ tgId: idOf(tgId) });

// ── напоминания и настройки ─────────────────────────────────────────────

const getUser = (tgId) => EngUser.findOne({ tgId: idOf(tgId) }).lean();

// Все, у кого напоминания не выключены (профиль без настроек — значит, включены по умолчанию)
const listNudgeUsers = () => EngUser.find({ 'settings.nudges': { $ne: false } }).lean();

const countDue = (tgId, now = new Date()) =>
  EngVocab.countDocuments({ tgId: idOf(tgId), dueAt: { $lte: now } });

const markNudged = (tgId, nudge) => EngUser.updateOne({ tgId: idOf(tgId) }, { $set: { nudge } });

const markWeekly = (tgId, date) =>
  EngUser.updateOne({ tgId: idOf(tgId) }, { $set: { 'weekly.lastDate': date } });

// «Бугун бас»: отмечаем все слоты сегодняшнего дня как отправленные
const snoozeToday = (tgId, date) =>
  EngUser.updateOne({ tgId: idOf(tgId) }, { $set: { 'nudge.date': date, 'nudge.sentSlots': ALL_SLOTS } });

// Меняет только разрешённые настройки. Возвращает обновлённый профиль.
async function updateSettings(tgId, patch) {
  const set = {};
  if (typeof patch.nudges === 'boolean') set['settings.nudges'] = patch.nudges;
  if ([1, 2, 3].includes(patch.perDay)) set['settings.perDay'] = patch.perDay;
  if ('mutedUntil' in patch) set['settings.mutedUntil'] = patch.mutedUntil || null;
  if (!Object.keys(set).length) return getUser(tgId);
  return EngUser.findOneAndUpdate(
    { tgId: idOf(tgId) },
    { $set: set },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
}

// ── память ──────────────────────────────────────────────────────────────

// Добавляет новые факты (без повторов известных). Хранится не больше MAX_FACTS последних. Возвращает, сколько добавлено.
async function addFacts(tgId, facts, now = new Date()) {
  if (!facts || !facts.length) return 0;
  const id = idOf(tgId);
  const user = await EngUser.findOne({ tgId: id }).select('facts').lean();
  const fresh = dedupeFacts(facts, (user && user.facts) || []);
  if (!fresh.length) return 0;
  await EngUser.updateOne(
    { tgId: id },
    { $push: { facts: { $each: fresh.map((f) => ({ ...f, createdAt: now })), $slice: -MAX_FACTS } } },
    { upsert: true, setDefaultsOnInsert: true }
  );
  return fresh.length;
}

// Тексты последних фактов, новые первыми: идут в промпт, чтобы ответ учитывал сказанное раньше
async function recentFacts(tgId, limit = 8) {
  const user = await EngUser.findOne({ tgId: idOf(tgId) }).select('facts').lean();
  return ((user && user.facts) || []).slice(-limit).reverse().map((f) => f.text);
}

// Для /memory: [{ id, text, kind }], новые первыми
async function listFacts(tgId, limit = 10) {
  const user = await EngUser.findOne({ tgId: idOf(tgId) }).select('facts').lean();
  return ((user && user.facts) || [])
    .slice(-limit)
    .reverse()
    .map((f) => ({ id: String(f._id), text: f.text, kind: f.kind }));
}

async function deleteFact(tgId, factId) {
  if (!isId(factId)) return;
  await EngUser.updateOne({ tgId: idOf(tgId) }, { $pull: { facts: { _id: factId } } });
}

const clearFacts = (tgId) => EngUser.updateOne({ tgId: idOf(tgId) }, { $set: { facts: [] } });

// «Как прошло?» уже спросили: отметка до отправки, чтобы не спросить дважды
const markFactAsked = (tgId, factId, now = new Date()) =>
  EngUser.updateOne({ tgId: idOf(tgId), 'facts._id': factId }, { $set: { 'facts.$.askedAt': now } });

// ── сводка и удаление ───────────────────────────────────────────────────

async function progressSummary(tgId, { now = new Date() } = {}) {
  const id = idOf(tgId);
  const [user, weekMessages, total, learned, due, mistakes] = await Promise.all([
    EngUser.findOne({ tgId: id }).lean(),
    EngEntry.countDocuments({
      tgId: id,
      status: { $in: ['ok', 'not_english'] },
      createdAt: { $gte: new Date(now.getTime() - 7 * DAY_MS) },
    }),
    EngVocab.countDocuments({ tgId: id }),
    EngVocab.countDocuments({ tgId: id, box: { $gte: LEARNED_BOX } }),
    EngVocab.countDocuments({ tgId: id, dueAt: { $lte: now } }),
    EngMistake.aggregate([
      { $match: { tgId: id, createdAt: { $gte: new Date(now.getTime() - 30 * DAY_MS) } } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 2 },
    ]),
  ]);
  const s = (user && user.stats) || {};
  return {
    stats: {
      streak: s.streak || 0,
      bestStreak: s.bestStreak || 0,
      freezes: s.freezes || 0,
      xp: s.xp || 0,
      lastPracticeDate: s.lastPracticeDate || '',
    },
    weekMessages,
    vocab: { total, learned, due },
    topMistakes: mistakes.map((m) => ({ category: m._id, count: m.count })),
  };
}

// Удаляет всё, что бот знает о человеке.
async function forgetAll(tgId) {
  const id = idOf(tgId);
  await Promise.all([
    EngEntry.deleteMany({ tgId: id }),
    EngMistake.deleteMany({ tgId: id }),
    EngVocab.deleteMany({ tgId: id }),
    EngUser.deleteOne({ tgId: id }),
  ]);
}

module.exports = {
  touch,
  saveAnalysis,
  getEntry,
  recentContext,
  countSince,
  recordPractice,
  dueWords,
  getWord,
  gradeWord,
  countWords,
  progressSummary,
  forgetAll,
  getUser,
  listNudgeUsers,
  countDue,
  markNudged,
  markWeekly,
  snoozeToday,
  updateSettings,
  addFacts,
  recentFacts,
  listFacts,
  deleteFact,
  clearFacts,
  markFactAsked,
  vocabOps,
};
