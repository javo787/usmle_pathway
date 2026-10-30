// english/test/srs.test.js — интервальные повторения: интервалы, сброс, потолок, подсказка.
const test = require('node:test');
const assert = require('node:assert/strict');

const { gradeCard, firstDueAt, isLearned, hintFor, DELAY_DAYS, LEARNED_BOX, MAX_BOX, SESSION_SIZE } = require('../srs');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-01-01T00:00:00Z');
const daysUntil = (g) => (g.dueAt - NOW) / DAY;

test('верные ответы подряд: интервалы 3 → 7 → 14 → 30 дней и потолок 30', () => {
  let card = { box: 0 };
  const boxes = [];
  const delays = [];
  for (let i = 0; i < 7; i++) {
    card = { ...card, ...gradeCard(card, true, NOW) };
    boxes.push(card.box);
    delays.push(daysUntil(card));
  }
  assert.deepEqual(boxes, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(delays, [3, 7, 14, 30, 30, 30, 30]);
});

test('ошибка возвращает слово в ящик 0 с повтором через день, с любого ящика', () => {
  for (const box of [0, 1, 4, 7]) {
    const g = gradeCard({ box }, false, NOW);
    assert.equal(g.box, 0);
    assert.equal(daysUntil(g), 1);
  }
});

test('ящик не растёт бесконечно', () => {
  const g = gradeCard({ box: MAX_BOX }, true, NOW);
  assert.equal(g.box, MAX_BOX);
  assert.equal(daysUntil(g), DELAY_DAYS[DELAY_DAYS.length - 1]);
});

test('карточка без поля box считается новой', () => {
  assert.deepEqual(gradeCard({}, true, NOW).box, 1);
  assert.deepEqual(gradeCard({}, false, NOW).box, 0);
});

test('новое слово впервые повторяем завтра', () => {
  assert.equal((firstDueAt(NOW) - NOW) / DAY, 1);
});

test('выученным считаем слово после трёх успешных повторов подряд', () => {
  assert.equal(isLearned({ box: LEARNED_BOX - 1 }), false);
  assert.equal(isLearned({ box: LEARNED_BOX }), true);
  assert.equal(isLearned({}), false);
});

test('подсказка: первая буква каждого слова и точки вместо остальных', () => {
  assert.equal(hintFor('topping'), 't······');
  assert.equal(hintFor('to be into'), 't· b· i···');
  assert.equal(hintFor('  crispy   crust '), 'c····· c····');
  assert.equal(hintFor('a'), 'a');
});

test('сеанс повторения: 5 слов', () => {
  assert.equal(SESSION_SIZE, 5);
});
