// english/srs.js — интервальные повторения слов (ящики Лейтнера).
// box = число успешных повторов подряд. Слово в ящике 0 (новое или забытое) повторяем через день,
// дальше интервалы растут: 1 → 3 → 7 → 14 → 30 дней.

const DAY_MS = 24 * 60 * 60 * 1000;
const DELAY_DAYS = [1, 3, 7, 14, 30]; // индекс = ящик; выше последнего — как последний
const LEARNED_BOX = 3; // три успешных повтора подряд (интервал 14+ дней): слово считаем выученным
const MAX_BOX = 8;
const SESSION_SIZE = 5; // слов за один сеанс /words

// Новое слово впервые повторяем завтра: сегодня она его только что видела.
const firstDueAt = (now) => new Date(now.getTime() + DAY_MS);

// Правильно — ящик выше и интервал длиннее; неправильно — снова в ящик 0, повтор завтра.
function gradeCard(card, correct, now = new Date()) {
  const box = correct ? Math.min((card.box || 0) + 1, MAX_BOX) : 0;
  const days = DELAY_DAYS[Math.min(box, DELAY_DAYS.length - 1)];
  return { box, dueAt: new Date(now.getTime() + days * DAY_MS) };
}

const isLearned = (card) => (card.box || 0) >= LEARNED_BOX;

// Подсказка для вспоминания: первая буква каждого слова и точки вместо остальных («t······ c····»).
function hintFor(word) {
  return String(word)
    .trim()
    .split(/\s+/)
    .map((token) => {
      const chars = Array.from(token);
      return chars[0] + '·'.repeat(chars.length - 1);
    })
    .join(' ');
}

module.exports = { gradeCard, firstDueAt, isLearned, hintFor, DELAY_DAYS, LEARNED_BOX, MAX_BOX, SESSION_SIZE };
