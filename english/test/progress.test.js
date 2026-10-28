// english/test/progress.test.js — серия, заморозки, XP и локальные даты (чистые функции).
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  localDate,
  dayDiff,
  applyPractice,
  currentStreak,
  xpFor,
  countsAsPractice,
  XP,
  MAX_FREEZES,
} = require('../progress');

const types = (events) => events.map((e) => e.type);

// Проживает последовательность дней подряд и возвращает итог каждого дня
function liveDays(startDate, count, prev = {}) {
  const out = [];
  let stats = prev;
  for (let i = 0; i < count; i++) {
    const date = new Date(Date.parse(`${startDate}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    const r = applyPractice(stats, date);
    stats = r.stats;
    out.push({ date, ...r });
  }
  return out;
}

test('localDate: граница дня — местная полночь выбранного пояса', () => {
  assert.equal(localDate(new Date('2026-10-28T20:30:00Z'), 'Asia/Dushanbe'), '2026-10-29'); // 01:30 в UTC+5
  assert.equal(localDate(new Date('2026-10-28T20:30:00Z'), 'UTC'), '2026-10-28');
  assert.equal(localDate(new Date('2026-10-28T18:59:59Z'), 'Asia/Dushanbe'), '2026-10-28');
  assert.equal(localDate(new Date('2026-10-28T19:00:00Z'), 'Asia/Dushanbe'), '2026-10-29');
});

test('dayDiff: через границу месяца и в обе стороны', () => {
  assert.equal(dayDiff('2026-10-28', '2026-10-30'), 2);
  assert.equal(dayDiff('2026-10-31', '2026-11-01'), 1);
  assert.equal(dayDiff('2026-11-01', '2026-10-31'), -1);
  assert.equal(dayDiff('2026-10-28', '2026-10-28'), 0);
});

test('первый день: серия 1, событий нет', () => {
  const r = applyPractice({}, '2026-10-28');
  assert.deepEqual(r.stats, { streak: 1, bestStreak: 1, freezes: 0, lastPracticeDate: '2026-10-28' });
  assert.deepEqual(r.events, []);
  assert.equal(r.firstToday, true);
});

test('тот же день повторно не меняет серию', () => {
  const first = applyPractice({}, '2026-10-28');
  const again = applyPractice(first.stats, '2026-10-28');
  assert.deepEqual(again.stats, first.stats);
  assert.equal(again.firstToday, false);
  assert.deepEqual(again.events, []);
});

test('следующий день продолжает серию, лучший результат растёт', () => {
  const days = liveDays('2026-10-01', 4);
  assert.deepEqual(days.map((d) => d.stats.streak), [1, 2, 3, 4]);
  assert.equal(days[3].stats.bestStreak, 4);
});

test('пропущенный день без заморозки: серия начинается заново, о потере сообщаем только если было ≥ 3', () => {
  const short = applyPractice({ streak: 2, bestStreak: 2, lastPracticeDate: '2026-10-01' }, '2026-10-03');
  assert.equal(short.stats.streak, 1);
  assert.deepEqual(short.events, [], 'серия из 2 дней — без «потери»');

  const long = applyPractice({ streak: 5, bestStreak: 5, lastPracticeDate: '2026-10-01' }, '2026-10-03');
  assert.equal(long.stats.streak, 1);
  assert.equal(long.stats.bestStreak, 5, 'рекорд сохраняется');
  assert.deepEqual(long.events, [{ type: 'streak_lost', was: 5 }]);
});

test('один пропущенный день с заморозкой: серия жива, заморозка потрачена', () => {
  const r = applyPractice({ streak: 4, bestStreak: 4, freezes: 1, lastPracticeDate: '2026-10-01' }, '2026-10-03');
  assert.equal(r.stats.streak, 5);
  assert.equal(r.stats.freezes, 0);
  assert.deepEqual(types(r.events), ['freeze_used']);
});

test('пропущено два дня и больше: заморозка не помогает и не тратится', () => {
  const r = applyPractice({ streak: 6, bestStreak: 6, freezes: 2, lastPracticeDate: '2026-10-01' }, '2026-10-04');
  assert.equal(r.stats.streak, 1);
  assert.equal(r.stats.freezes, 2);
  assert.deepEqual(r.events, [{ type: 'streak_lost', was: 6 }]);
});

test('вехи 3 и 7 дней; на 7-й день заморозка; не больше двух заморозок', () => {
  const days = liveDays('2026-10-01', 21);
  const at = (n) => types(days[n - 1].events);

  assert.deepEqual(at(2), []);
  assert.deepEqual(at(3), ['milestone']);
  assert.deepEqual(at(7).sort(), ['freeze_earned', 'milestone']);
  assert.equal(days[6].stats.freezes, 1);
  assert.deepEqual(at(14).sort(), ['freeze_earned', 'milestone']);
  assert.equal(days[13].stats.freezes, 2);
  assert.deepEqual(at(21), [], 'лимит заморозок достигнут — новая не выдаётся, вехи на 21 нет');
  assert.equal(days[20].stats.freezes, MAX_FREEZES);
});

test('часы «прыгнули» назад: серию не ломаем', () => {
  const stats = { streak: 3, bestStreak: 3, freezes: 0, lastPracticeDate: '2026-10-10' };
  const r = applyPractice(stats, '2026-10-09');
  assert.deepEqual(r.stats, stats);
  assert.equal(r.firstToday, false);
});

test('currentStreak: оборванная серия показывается как 0, а спасённая заморозкой — жива', () => {
  const stats = { streak: 5, freezes: 0, lastPracticeDate: '2026-10-10' };
  assert.equal(currentStreak(stats, '2026-10-10'), 5);
  assert.equal(currentStreak(stats, '2026-10-11'), 5, 'вчера занималась — серия ещё жива');
  assert.equal(currentStreak(stats, '2026-10-12'), 0, 'пропущен день без заморозки');
  assert.equal(currentStreak({ ...stats, freezes: 1 }, '2026-10-12'), 5, 'заморозка спасёт серию');
  assert.equal(currentStreak({ ...stats, freezes: 1 }, '2026-10-13'), 0);
  assert.equal(currentStreak({}, '2026-10-12'), 0);
  assert.equal(currentStreak(null, '2026-10-12'), 0);
});

test('xpFor: голос дороже текста, безошибочная речь даёт бонус только в статусе ok', () => {
  const ok = (mistakes) => ({ status: 'ok', mistakes });
  assert.equal(xpFor({ kind: 'voice', analysis: ok([{}]) }), XP.voice);
  assert.equal(xpFor({ kind: 'text', analysis: ok([{}]) }), XP.text);
  assert.equal(xpFor({ kind: 'voice', analysis: ok([]) }), XP.voice + XP.perfectBonus);
  assert.equal(xpFor({ kind: 'text', analysis: ok([]) }), XP.text + XP.perfectBonus);
  assert.equal(xpFor({ kind: 'voice', analysis: { status: 'not_english', mistakes: [] } }), XP.voice);
});

test('countsAsPractice: тишина и неразборчивое практикой не считаются', () => {
  assert.equal(countsAsPractice({ status: 'ok' }), true);
  assert.equal(countsAsPractice({ status: 'not_english' }), true);
  assert.equal(countsAsPractice({ status: 'no_speech' }), false);
  assert.equal(countsAsPractice({ status: 'unclear' }), false);
});
