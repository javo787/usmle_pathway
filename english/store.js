// english/store.js — доступ к данным. Тонкий слой, чтобы обработчики не зависели от mongoose
// напрямую (и тестировались без БД).
const mongoose = require('mongoose');
const EngUser = require('./models/EngUser');
const EngEntry = require('./models/EngEntry');
const EngMistake = require('./models/EngMistake');
const EngVocab = require('./models/EngVocab');

const DAY_MS = 24 * 60 * 60 * 1000;

// Создаёт профиль при первом /start, дальше обновляет имя и время последней активности.
async function touch(from) {
  return EngUser.findOneAndUpdate(
    { tgId: String(from.id) },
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

// Слово попадает в личный словарь; повтор не дублируется, а увеличивает счётчик показов.
function vocabOps(tgId, items, now = new Date()) {
  return items.map((v) => ({
    updateOne: {
      filter: { tgId, key: v.word.toLowerCase().replace(/\s+/g, ' ').trim() },
      update: {
        $set: { word: v.word, uz: v.uz, example: v.example, lastSeenAt: now },
        $inc: { seen: 1 },
        $setOnInsert: { box: 0, dueAt: now },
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
  if (!mongoose.isValidObjectId(id)) return null;
  return EngEntry.findOne({ _id: id, tgId: String(tgId) }).lean();
}

// Последние реплики за сутки: чтобы ответ был продолжением разговора, а не отдельной проверкой.
async function recentContext(tgId, limit = 4) {
  const rows = await EngEntry.find({
    tgId: String(tgId),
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
  return EngEntry.countDocuments({ tgId: String(tgId), createdAt: { $gte: since } });
}

module.exports = { touch, saveAnalysis, getEntry, recentContext, countSince, vocabOps };
