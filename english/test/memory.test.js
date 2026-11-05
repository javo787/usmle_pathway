// english/test/memory.test.js — что можно запомнить, чего нельзя, дубли, даты «как прошло?».
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers'); // глушит логи

const { isSensitiveFact, isDuplicate, dedupeFacts, pickFacts, followUpsDue, MAX_TEXT, FACT_KINDS } = require('../memory');

const TODAY = '2026-10-28';
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// ── фильтр чувствительного ──────────────────────────────────────────────

test('безобидные факты проходят фильтр', () => {
  const fine = [
    'Likes K-pop',
    'Has an English exam on Friday',
    'Wants to visit Turkey',
    'Plays volleyball',
    'Has a cat named Tom',
    'Is learning to cook',
    'Loves Chinese dramas',
    'Wants to buy a new phone',
    'Studied Chinese before',
    'Is preparing for a job interview',
    'Likes watching movies on weekends',
  ];
  for (const text of fine) assert.equal(isSensitiveFact(text), false, text);
});

test('чувствительное не запоминается: здоровье, настроение, религия, политика, отношения, семья, деньги, адреса', () => {
  const blocked = {
    здоровье: ['Is sick with the flu', 'Takes medication daily', 'Has depression', 'Is on a diet', 'Has an appointment with the doctor'],
    настроение: ['Feels sad today', 'Is stressed about exams', 'Is worried about the future', 'Is lonely', 'Is tired of studying'],
    религия: ['Prays five times a day', 'Goes to the mosque on Friday', 'Fasting during Ramadan'],
    политика: ['Voted in the election', 'Talks about politics a lot', 'Wants to protest'],
    отношения: ['Has a boyfriend', 'Is going to a wedding next week', 'Is dating someone', 'Broke up last week'],
    семья: ['Argues with her brother', 'Her mother is strict', 'Has family problems', 'Lives with her parents'],
    деньги: ['Earns a high salary', 'Has a loan', 'Is saving money', 'Cannot afford a laptop'],
    адреса: ['Lives in Dushanbe', 'Her address is Rudaki street', 'Forgot her password'],
  };
  for (const [category, texts] of Object.entries(blocked)) {
    for (const text of texts) assert.equal(isSensitiveFact(text), true, `${category}: ${text}`);
  }
});

test('идентификаторы и не английский текст отсекаются', () => {
  for (const text of ['Phone is 998901234567', 'Writes to a@b.com', 'Has a site https://example.com', 'Site is www.example.com']) {
    assert.equal(isSensitiveFact(text), true, text);
  }
  for (const text of ['Мен кино яхши кўраман', 'Любит музыку', '']) {
    assert.equal(isSensitiveFact(text), true, text);
  }
});

test('слова вроде volleyball не принимаются за «ill»: фильтр работает по целым словам', () => {
  assert.equal(isSensitiveFact('Plays volleyball and basketball'), false);
  assert.equal(isSensitiveFact('Likes the village'), false);
  assert.equal(isSensitiveFact('Is training for a marathon'), false);
});

// ── дубли ───────────────────────────────────────────────────────────────

test('isDuplicate: тот же факт другими словами — дубль, разные — нет', () => {
  assert.equal(isDuplicate('Likes K-pop', 'Likes K-pop music'), true);
  assert.equal(isDuplicate('Likes K-pop.', 'likes k-pop'), true);
  assert.equal(isDuplicate('Has an English exam on Friday', 'English exam on Friday'), true);
  assert.equal(isDuplicate('Likes pizza', 'Likes pasta'), false);
  assert.equal(isDuplicate('Has a cat', 'Has a dog'), false);
  assert.equal(isDuplicate('Likes K-pop', 'Likes BTS'), false);
  assert.equal(isDuplicate('', 'Likes K-pop'), false);
});

test('dedupeFacts: известные факты (строки и объекты) и повторы внутри пачки отбрасываются', () => {
  const fresh = [{ text: 'Likes K-pop music' }, { text: 'Plays volleyball' }, { text: 'Plays volleyball a lot' }, { text: 'Has a cat' }];
  const result = dedupeFacts(fresh, ['Likes K-pop', { text: 'Has a cat' }]);
  assert.deepEqual(result.map((f) => f.text), ['Plays volleyball']);
});

// ── отбор фактов из ответа модели ───────────────────────────────────────

test('pickFacts: не больше двух за сообщение, лишнее и чувствительное отбрасывается', () => {
  const list = [
    { text: 'Likes K-pop', kind: 'interest' },
    { text: 'Feels sad today', kind: 'detail' },
    { text: 'Plays volleyball', kind: 'interest' },
    { text: 'Has a cat', kind: 'detail' },
  ];
  assert.deepEqual(pickFacts(list, TODAY).map((f) => f.text), ['Likes K-pop', 'Plays volleyball']);
});

test('pickFacts: мусор на входе не ломает', () => {
  assert.deepEqual(pickFacts(undefined, TODAY), []);
  assert.deepEqual(pickFacts('facts', TODAY), []);
  assert.deepEqual(pickFacts([null, {}, { text: 'ab' }, { text: 5 }, { kind: 'plan' }], TODAY), []);
});

test('pickFacts: неизвестный вид становится detail, текст режется, пробелы схлопываются', () => {
  const [weird] = pickFacts([{ text: '  Likes   chess ', kind: 'weird' }], TODAY);
  assert.deepEqual(weird, { text: 'Likes chess', kind: 'detail', followUpDate: '' });

  const [long] = pickFacts([{ text: `Likes ${'x'.repeat(300)}`, kind: 'interest' }], TODAY);
  assert.equal(Array.from(long.text).length, MAX_TEXT);
  assert.ok(long.text.endsWith('…'));
  assert.deepEqual(FACT_KINDS, ['interest', 'plan', 'detail']);
});

test('pickFacts: дата «как прошло?» только у плана и только от завтра до 60 дней вперёд', () => {
  const plan = (date) => pickFacts([{ text: 'Has an English exam', kind: 'plan', follow_up_date: date }], TODAY)[0].followUpDate;

  assert.equal(plan(shift(TODAY, 1)), shift(TODAY, 1));
  assert.equal(plan(shift(TODAY, 60)), shift(TODAY, 60));
  assert.equal(plan(TODAY), '', 'сегодня — событие ещё не прошло');
  assert.equal(plan(shift(TODAY, -1)), '', 'в прошлом');
  assert.equal(plan(shift(TODAY, 61)), '', 'слишком далеко');
  for (const bad of ['tomorrow', '2026-13-45', '28.10.2026', '', undefined, 20261030]) assert.equal(plan(bad), '', String(bad));

  // у интереса дата не нужна, даже если модель её дала
  const [interest] = pickFacts([{ text: 'Likes K-pop', kind: 'interest', follow_up_date: shift(TODAY, 2) }], TODAY);
  assert.equal(interest.followUpDate, '');
  // без сегодняшней даты проверить нечем — дату не берём
  assert.equal(pickFacts([{ text: 'Has an exam', kind: 'plan', follow_up_date: shift(TODAY, 2) }])[0].followUpDate, '');
});

test('pickFacts: уже известное (в том числе внутри пачки) не повторяется', () => {
  const list = [{ text: 'Likes K-pop music', kind: 'interest' }, { text: 'Plays volleyball', kind: 'interest' }, { text: 'Plays volleyball often', kind: 'interest' }];
  assert.deepEqual(pickFacts(list, TODAY, ['Likes K-pop']).map((f) => f.text), ['Plays volleyball']);
});

// ── вопрос «как прошло?» ────────────────────────────────────────────────

test('followUpsDue: день после события наступил, не старше недели, ещё не спрашивали; раньше по дате — первыми', () => {
  const plan = (text, followUpDate, extra = {}) => ({ kind: 'plan', text, followUpDate, ...extra });
  const facts = [
    plan('a', shift(TODAY, -1)),
    plan('b', TODAY),
    plan('future', shift(TODAY, 1)),
    plan('expired', shift(TODAY, -8)),
    plan('edge', shift(TODAY, -7)),
    plan('asked', shift(TODAY, -1), { askedAt: new Date() }),
    { kind: 'interest', text: 'not a plan', followUpDate: shift(TODAY, -1) },
    plan('no date', ''),
  ];
  assert.deepEqual(followUpsDue(facts, TODAY).map((f) => f.text), ['edge', 'a', 'b']);
  assert.deepEqual(followUpsDue(undefined, TODAY), []);
});
