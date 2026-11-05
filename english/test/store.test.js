// english/test/store.test.js — склейка store.js с mongoose на подставных методах моделей.
// Настоящей MongoDB здесь нет, поэтому проверяем то, что можно: какие запросы уходят, с какими фильтрами,
// как собираются результаты. Живую базу это не заменяет.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers'); // глушит логи

const EngUser = require('../models/EngUser');
const EngEntry = require('../models/EngEntry');
const EngMistake = require('../models/EngMistake');
const EngVocab = require('../models/EngVocab');
const store = require('../store');
const { ALL_SLOTS } = require('../nudges');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-28T12:00:00Z');
const OID = 'a'.repeat(24);

// Заглушка запроса mongoose: цепочка sort/limit/select/lean и await работают как у настоящего Query.
function query(result, log) {
  const q = {
    sort: (v) => (log && (log.sort = v), q),
    limit: (v) => (log && (log.limit = v), q),
    select: (v) => (log && (log.select = v), q),
    lean: () => Promise.resolve(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return q;
}

// Подменяет статические методы моделей на время теста и возвращает всё, что в них вызывали.
function stub(t, model, name, impl) {
  const calls = [];
  t.mock.method(model, name, (...args) => {
    calls.push(args);
    return impl(...args);
  });
  return calls;
}

test('touch: upsert по tgId, имя и активность обновляются, умолчания при создании', async (t) => {
  const calls = stub(t, EngUser, 'findOneAndUpdate', () => query({}));
  await store.touch({ id: 111, first_name: 'Тест', username: 'tester' });
  const [filter, update, options] = calls[0];
  assert.deepEqual(filter, { tgId: '111' });
  assert.equal(update.$set.firstName, 'Тест');
  assert.equal(update.$set.username, 'tester');
  assert.ok(update.$set.lastActiveAt instanceof Date);
  assert.deepEqual(options, { upsert: true, new: true, setDefaultsOnInsert: true });
});

test('saveAnalysis: запись разбора, ошибки и слова; сбой побочной записи не теряет разбор', async (t) => {
  const created = stub(t, EngEntry, 'create', async (doc) => ({ _id: OID, ...doc }));
  const mistakes = stub(t, EngMistake, 'insertMany', async () => {
    throw new Error('insertMany failed');
  });
  const vocab = stub(t, EngVocab, 'bulkWrite', async () => ({}));

  const analysis = {
    status: 'ok', transcript: 'I go', corrected: 'I went', praise: 'ok', bridge: '', reply: 'Nice', replyUz: 'Яхши', level: 'A2',
    mistakes: [{ wrong: 'I go', right: 'I went', category: 'tense', why: 'Ўтган замон' }],
    upgrades: [], pronunciation: [],
    vocab: [{ word: 'Topping', uz: 'қўшимча', example: 'x' }],
  };
  const id = await store.saveAnalysis({ tgId: '111', kind: 'voice', analysis, durationSec: 7 });

  assert.equal(id, OID);
  assert.equal(created[0][0].tgId, '111');
  assert.equal(created[0][0].durationSec, 7);
  assert.equal(created[0][0].transcript, 'I go');
  assert.equal(created[0][0].replyUz, 'Яхши');
  assert.deepEqual(mistakes[0][0], [
    { tgId: '111', entryId: OID, category: 'tense', wrong: 'I go', right: 'I went', why: 'Ўтган замон' },
  ]);
  assert.equal(vocab[0][0][0].updateOne.filter.key, 'topping');
});

test('saveAnalysis: без ошибок и слов побочных записей нет', async (t) => {
  stub(t, EngEntry, 'create', async () => ({ _id: OID }));
  const mistakes = stub(t, EngMistake, 'insertMany', async () => ({}));
  const vocab = stub(t, EngVocab, 'bulkWrite', async () => ({}));
  const empty = { status: 'no_speech', transcript: '', corrected: '', praise: '', bridge: '', reply: '', replyUz: '', level: '', mistakes: [], upgrades: [], pronunciation: [], vocab: [] };
  await store.saveAnalysis({ tgId: '1', kind: 'voice', analysis: empty });
  assert.equal(mistakes.length, 0);
  assert.equal(vocab.length, 0);
});

test('getEntry: мусорный id не доходит до базы, запись ищется по владельцу', async (t) => {
  const calls = stub(t, EngEntry, 'findOne', () => query({ replyUz: 'x' }));
  assert.equal(await store.getEntry('1', 'not-an-id'), null);
  assert.equal(calls.length, 0);
  assert.deepEqual(await store.getEntry(111, OID), { replyUz: 'x' });
  assert.deepEqual(calls[0][0], { _id: OID, tgId: '111' });
});

test('recentContext: последние реплики за сутки, от старых к новым, пустые отбрасываются', async (t) => {
  const log = {};
  const calls = stub(t, EngEntry, 'find', () =>
    query([{ transcript: 'second', reply: 'B2' }, { transcript: '', reply: 'skip' }, { transcript: 'first', reply: 'B1' }], log)
  );
  const result = await store.recentContext(111, 4);
  assert.deepEqual(result, [{ learner: 'first', buddy: 'B1' }, { learner: 'second', buddy: 'B2' }]);
  assert.equal(calls[0][0].tgId, '111');
  assert.equal(calls[0][0].status, 'ok');
  assert.ok(Date.now() - calls[0][0].createdAt.$gte.getTime() - DAY < 5000);
  assert.deepEqual(log.sort, { createdAt: -1 });
  assert.equal(log.limit, 4);
});

test('countSince: считает записи человека после даты', async (t) => {
  const calls = stub(t, EngEntry, 'countDocuments', () => Promise.resolve(7));
  assert.equal(await store.countSince(111, NOW), 7);
  assert.deepEqual(calls[0][0], { tgId: '111', createdAt: { $gte: NOW } });
});

test('recordPractice: считает серию и копит XP в существующем профиле', async (t) => {
  const saved = [];
  const user = {
    stats: { streak: 2, bestStreak: 2, freezes: 0, xp: 40, lastPracticeDate: '2026-10-27' },
    save: async function () { saved.push(this); },
  };
  stub(t, EngUser, 'findOne', () => Promise.resolve(user));
  const result = await store.recordPractice(111, { xp: 10, today: '2026-10-28' });

  assert.deepEqual(result.stats, { streak: 3, bestStreak: 3, freezes: 0, lastPracticeDate: '2026-10-28', xp: 50 });
  assert.deepEqual(result.events, [{ type: 'milestone', days: 3 }]);
  assert.equal(result.gainedXp, 10);
  assert.equal(saved.length, 1);
  assert.deepEqual(user.stats, result.stats);
});

test('recordPractice: профиля ещё нет (например, после /forget) — создаётся новый', async (t) => {
  const saved = [];
  stub(t, EngUser, 'findOne', () => Promise.resolve(null));
  t.mock.method(EngUser.prototype, 'save', async function () { saved.push(this); return this; });
  const result = await store.recordPractice('222', { xp: 5, today: '2026-10-28' });

  assert.equal(result.stats.streak, 1);
  assert.equal(result.stats.xp, 5);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].tgId, '222');
});

test('dueWords: слова, которым пора, самые просроченные первыми; id становится строкой', async (t) => {
  const log = {};
  const calls = stub(t, EngVocab, 'find', () =>
    query([{ _id: OID, word: 'topping', uz: 'x', example: 'e', box: 1, dueAt: NOW }], log)
  );
  const cards = await store.dueWords(111, NOW, 3);
  assert.deepEqual(calls[0][0], { tgId: '111', dueAt: { $lte: NOW } });
  assert.deepEqual(log.sort, { dueAt: 1 });
  assert.equal(log.limit, 3);
  assert.deepEqual(cards, [{ id: OID, word: 'topping', uz: 'x', example: 'e', box: 1, dueAt: NOW }]);
});

test('getWord: только своё слово и только с корректным id', async (t) => {
  const calls = stub(t, EngVocab, 'findOne', () => query({ _id: OID, word: 'w', uz: 'u', example: '', box: 0, dueAt: NOW }));
  assert.equal(await store.getWord('1', 'bad'), null);
  assert.equal(calls.length, 0);
  assert.equal((await store.getWord(111, OID)).id, OID);
  assert.deepEqual(calls[0][0], { _id: OID, tgId: '111' });
});

test('gradeWord: обновление условное (dueAt <= now) — двойной тап ничего не меняет', async (t) => {
  const card = { _id: OID, word: 'topping', uz: 'u', example: 'e', box: 0, dueAt: new Date(NOW - 1000) };
  stub(t, EngVocab, 'findOne', () => query(card));
  const updates = stub(t, EngVocab, 'findOneAndUpdate', () => query({ ...card, box: 1, dueAt: new Date(NOW.getTime() + 3 * DAY) }));

  const graded = await store.gradeWord(111, OID, true, NOW);
  const [filter, update, options] = updates[0];
  assert.deepEqual(filter, { _id: OID, tgId: '111', dueAt: { $lte: NOW } });
  assert.equal(update.$set.box, 1);
  assert.equal(update.$set.dueAt.getTime(), NOW.getTime() + 3 * DAY);
  assert.equal(update.$set.lastReviewedAt, NOW);
  assert.deepEqual(options, { new: true });
  assert.equal(graded.id, OID);
  assert.equal(graded.learned, false);

  // второй тап: условие не сработало, обновлять нечего
  t.mock.restoreAll();
  stub(t, EngVocab, 'findOne', () => query(card));
  stub(t, EngVocab, 'findOneAndUpdate', () => query(null));
  assert.equal(await store.gradeWord(111, OID, true, NOW), null);
});

test('gradeWord: неизвестное или чужое слово и кривой id — null без обновления', async (t) => {
  const updates = stub(t, EngVocab, 'findOneAndUpdate', () => query(null));
  stub(t, EngVocab, 'findOne', () => query(null));
  assert.equal(await store.gradeWord(1, 'bad', true, NOW), null);
  assert.equal(await store.gradeWord(1, OID, true, NOW), null);
  assert.equal(updates.length, 0);
});

test('gradeWord: третий верный ответ подряд делает слово выученным', async (t) => {
  const card = { _id: OID, word: 'w', uz: 'u', example: '', box: 2, dueAt: new Date(0) };
  stub(t, EngVocab, 'findOne', () => query(card));
  stub(t, EngVocab, 'findOneAndUpdate', (f, update) => query({ ...card, ...update.$set }));
  const graded = await store.gradeWord(1, OID, true, NOW);
  assert.equal(graded.box, 3);
  assert.equal(graded.learned, true);
});

test('progressSummary: собирает серию, неделю, словарь и слабые места', async (t) => {
  stub(t, EngUser, 'findOne', () => query({ stats: { streak: 4, bestStreak: 9, freezes: 1, xp: 245, lastPracticeDate: '2026-10-28' } }));
  const entries = stub(t, EngEntry, 'countDocuments', () => Promise.resolve(6));
  const vocabCounts = [];
  stub(t, EngVocab, 'countDocuments', (filter) => {
    vocabCounts.push(filter);
    return Promise.resolve(filter.box ? 12 : filter.dueAt ? 5 : 38);
  });
  const agg = stub(t, EngMistake, 'aggregate', () => Promise.resolve([{ _id: 'article', count: 6 }, { _id: 'tense', count: 3 }]));

  const summary = await store.progressSummary(111, { now: NOW });

  assert.deepEqual(summary, {
    stats: { streak: 4, bestStreak: 9, freezes: 1, xp: 245, lastPracticeDate: '2026-10-28' },
    weekMessages: 6,
    vocab: { total: 38, learned: 12, due: 5 },
    topMistakes: [{ category: 'article', count: 6 }, { category: 'tense', count: 3 }],
  });
  assert.deepEqual(entries[0][0].status, { $in: ['ok', 'not_english'] });
  assert.equal(entries[0][0].createdAt.$gte.getTime(), NOW.getTime() - 7 * DAY);
  assert.deepEqual(vocabCounts.find((f) => f.box), { tgId: '111', box: { $gte: 3 } });
  assert.deepEqual(vocabCounts.find((f) => f.dueAt), { tgId: '111', dueAt: { $lte: NOW } });
  const pipeline = agg[0][0];
  assert.equal(pipeline[0].$match.tgId, '111');
  assert.equal(pipeline[0].$match.createdAt.$gte.getTime(), NOW.getTime() - 30 * DAY);
  assert.deepEqual(pipeline.slice(1), [{ $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 2 }]);
});

test('progressSummary: нового человека без профиля — нули', async (t) => {
  stub(t, EngUser, 'findOne', () => query(null));
  stub(t, EngEntry, 'countDocuments', () => Promise.resolve(0));
  stub(t, EngVocab, 'countDocuments', () => Promise.resolve(0));
  stub(t, EngMistake, 'aggregate', () => Promise.resolve([]));
  const summary = await store.progressSummary(5);
  assert.deepEqual(summary.stats, { streak: 0, bestStreak: 0, freezes: 0, xp: 0, lastPracticeDate: '' });
  assert.deepEqual(summary.topMistakes, []);
});

test('forgetAll: удаляет разборы, ошибки, слова и профиль именно этого человека', async (t) => {
  const del = [
    stub(t, EngEntry, 'deleteMany', () => Promise.resolve({})),
    stub(t, EngMistake, 'deleteMany', () => Promise.resolve({})),
    stub(t, EngVocab, 'deleteMany', () => Promise.resolve({})),
    stub(t, EngUser, 'deleteOne', () => Promise.resolve({})),
  ];
  await store.forgetAll(111);
  for (const calls of del) assert.deepEqual(calls[0][0], { tgId: '111' });
});

// ── напоминания и настройки ─────────────────────────────────────────────

test('getUser, listNudgeUsers и countDue: какие фильтры уходят в базу', async (t) => {
  const one = stub(t, EngUser, 'findOne', () => query({ tgId: '111' }));
  assert.deepEqual(await store.getUser(111), { tgId: '111' });
  assert.deepEqual(one[0][0], { tgId: '111' });

  const many = stub(t, EngUser, 'find', () => query([{ tgId: '1' }, { tgId: '2' }]));
  assert.equal((await store.listNudgeUsers()).length, 2);
  assert.deepEqual(many[0][0], { 'settings.nudges': { $ne: false } }, 'профиль без настроек считается включённым');

  const due = stub(t, EngVocab, 'countDocuments', () => Promise.resolve(4));
  assert.equal(await store.countDue(111, NOW), 4);
  assert.deepEqual(due[0][0], { tgId: '111', dueAt: { $lte: NOW } });
});

test('markNudged, markWeekly, snoozeToday: что именно записывается', async (t) => {
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));
  const nudge = { date: '2026-10-28', sentSlots: ['11:00'], lastAt: NOW, lastType: 'talk', lastTemplate: 'talk:0' };

  await store.markNudged(111, nudge);
  await store.markWeekly(111, '2026-10-25');
  await store.snoozeToday(111, '2026-10-28');

  assert.deepEqual(updates[0], [{ tgId: '111' }, { $set: { nudge } }]);
  assert.deepEqual(updates[1], [{ tgId: '111' }, { $set: { 'weekly.lastDate': '2026-10-25' } }]);
  assert.deepEqual(updates[2], [{ tgId: '111' }, { $set: { 'nudge.date': '2026-10-28', 'nudge.sentSlots': ALL_SLOTS } }]);
});

test('updateSettings: только разрешённые поля, upsert, пустой патч ничего не пишет', async (t) => {
  const updates = stub(t, EngUser, 'findOneAndUpdate', () => query({ settings: { nudges: false } }));
  const reads = stub(t, EngUser, 'findOne', () => query({ tgId: '111' }));
  const until = new Date('2026-11-01T00:00:00Z');

  const result = await store.updateSettings(111, { nudges: false, perDay: 3, mutedUntil: until, tgId: 'hack', xp: 9999 });
  assert.deepEqual(result, { settings: { nudges: false } });
  const [filter, update, options] = updates[0];
  assert.deepEqual(filter, { tgId: '111' });
  assert.deepEqual(update.$set, { 'settings.nudges': false, 'settings.perDay': 3, 'settings.mutedUntil': until });
  assert.deepEqual(options, { upsert: true, new: true, setDefaultsOnInsert: true });

  await store.updateSettings(111, { mutedUntil: null });
  assert.deepEqual(updates[1][1].$set, { 'settings.mutedUntil': null });

  await store.updateSettings(111, { perDay: 7, nudges: 'yes' }); // неверные значения отбрасываются
  assert.equal(updates.length, 2, 'ничего допустимого — запись не делается');
  assert.equal(reads.length, 1, 'вместо записи читаем профиль');
});

// ── память ──────────────────────────────────────────────────────────────

test('addFacts: новое добавляется без повторов известного, хранится не больше 30 последних, профиль создаётся при необходимости', async (t) => {
  const reads = stub(t, EngUser, 'findOne', () => query({ facts: [{ text: 'Likes K-pop' }] }));
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));
  const fresh = [
    { text: 'Likes K-pop music', kind: 'interest', followUpDate: '' }, // то же, что уже известно
    { text: 'Plays volleyball', kind: 'interest', followUpDate: '' },
  ];

  assert.equal(await store.addFacts(111, fresh, NOW), 1);
  assert.deepEqual(reads[0][0], { tgId: '111' });
  const [filter, update, options] = updates[0];
  assert.deepEqual(filter, { tgId: '111' });
  assert.deepEqual(update.$push.facts.$each, [{ text: 'Plays volleyball', kind: 'interest', followUpDate: '', createdAt: NOW }]);
  assert.equal(update.$push.facts.$slice, -30);
  assert.deepEqual(options, { upsert: true, setDefaultsOnInsert: true });
});

test('addFacts: пустой список и одни повторы базу не трогают', async (t) => {
  const reads = stub(t, EngUser, 'findOne', () => query({ facts: [{ text: 'Likes K-pop' }] }));
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));

  assert.equal(await store.addFacts(111, []), 0);
  assert.equal(await store.addFacts(111, undefined), 0);
  assert.equal(reads.length, 0, 'пустой список — даже читать не нужно');

  assert.equal(await store.addFacts(111, [{ text: 'Likes K-pop', kind: 'interest', followUpDate: '' }]), 0);
  assert.equal(updates.length, 0);
});

test('addFacts: у человека ещё нет профиля — факты всё равно записываются', async (t) => {
  stub(t, EngUser, 'findOne', () => query(null));
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));
  assert.equal(await store.addFacts(7, [{ text: 'Plays chess', kind: 'interest', followUpDate: '' }], NOW), 1);
  assert.equal(updates.length, 1);
});

test('recentFacts и listFacts: новые первыми, с ограничением; id становится строкой', async (t) => {
  const facts = ['a', 'b', 'c'].map((text, i) => ({ _id: `${i + 1}`.repeat(24), text, kind: 'interest' }));
  stub(t, EngUser, 'findOne', () => query({ facts }));

  assert.deepEqual(await store.recentFacts(111, 2), ['c', 'b']);
  assert.deepEqual(await store.listFacts(111, 10), [
    { id: '3'.repeat(24), text: 'c', kind: 'interest' },
    { id: '2'.repeat(24), text: 'b', kind: 'interest' },
    { id: '1'.repeat(24), text: 'a', kind: 'interest' },
  ]);
  assert.equal((await store.listFacts(111, 1)).length, 1);
});

test('recentFacts и listFacts: нет профиля или фактов — пустой список', async (t) => {
  stub(t, EngUser, 'findOne', () => query(null));
  assert.deepEqual(await store.recentFacts(1), []);
  assert.deepEqual(await store.listFacts(1), []);
});

test('deleteFact: убирает один факт из профиля именно этого человека; мусорный id базу не трогает', async (t) => {
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));
  await store.deleteFact(111, 'not-an-id');
  assert.equal(updates.length, 0);

  await store.deleteFact(111, OID);
  assert.deepEqual(updates[0], [{ tgId: '111' }, { $pull: { facts: { _id: OID } } }]);
});

test('clearFacts и markFactAsked: что именно записывается', async (t) => {
  const updates = stub(t, EngUser, 'updateOne', () => Promise.resolve({}));
  await store.clearFacts(111);
  await store.markFactAsked(111, OID, NOW);
  assert.deepEqual(updates[0], [{ tgId: '111' }, { $set: { facts: [] } }]);
  assert.deepEqual(updates[1], [{ tgId: '111', 'facts._id': OID }, { $set: { 'facts.$.askedAt': NOW } }]);
});
