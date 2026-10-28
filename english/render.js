// english/render.js — карточки для Telegram (parse_mode HTML).
// Всё, что пришло от модели или от пользователя, экранируется. Карточка всегда укладывается в лимит Telegram.
const { esc } = require('./html');
const texts = require('./texts');

const MAX_LEN = 3800; // запас до лимита Telegram в 4096 символов
const ORDER = ['bridge', 'heard', 'praise', 'mistakes', 'full', 'upgrades', 'pronunciation', 'vocab'];
const DROP_FIRST = ['pronunciation', 'upgrades', 'vocab', 'full', 'praise']; // что убираем первым, если не влезло

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const assemble = (parts) =>
  ORDER.filter((key) => parts[key])
    .map((key) => parts[key])
    .join('\n\n');

function fit(parts) {
  let text = assemble(parts);
  for (const key of DROP_FIRST) {
    if (text.length <= MAX_LEN) break;
    delete parts[key];
    text = assemble(parts);
  }
  return text;
}

function vocabBlock(items) {
  const lines = items.map(
    (v) => `• <b>${esc(v.word)}</b> — ${esc(v.uz)}` + (v.example ? `\n   <i>${esc(v.example)}</i>` : '')
  );
  return `${texts.card.vocab}\n${lines.join('\n')}`;
}

function renderCard(a) {
  const c = texts.card;
  const parts = {};

  if (a.status === 'not_english') {
    if (a.bridge) parts.bridge = `${c.bridge}\n<b>${esc(a.bridge)}</b>`;
  } else {
    parts.heard = `${c.heard}\n<i>${esc(a.transcript)}</i>`;
    if (a.praise) parts.praise = `${c.praise} ${esc(a.praise)}`;

    parts.mistakes = a.mistakes.length
      ? `${c.fix}\n` +
        a.mistakes
          .map((m, i) => `${i + 1}. ❌ <s>${esc(m.wrong)}</s> → ✅ <b>${esc(m.right)}</b>\n   💡 ${esc(m.why)}`)
          .join('\n')
      : c.noMistakes;

    if (a.corrected && a.mistakes.length && norm(a.corrected) !== norm(a.transcript)) {
      parts.full = `${c.full}\n${esc(a.corrected)}`;
    }
    if (a.upgrades.length) {
      parts.upgrades =
        `${c.upgrades}\n` +
        a.upgrades.map((u) => `• <s>${esc(u.instead)}</s> → <b>${esc(u.say)}</b>\n   ${esc(u.why)}`).join('\n');
    }
    if (a.pronunciation.length) {
      parts.pronunciation =
        `${c.pronunciation}\n` +
        a.pronunciation
          .map((p) => {
            const sounds = p.heard || p.target ? `: «${esc(p.heard)}» → «${esc(p.target)}»` : '';
            return `• <b>${esc(p.word)}</b>${sounds}\n   ${esc(p.tip)}`;
          })
          .join('\n');
    }
  }
  if (a.vocab.length) parts.vocab = vocabBlock(a.vocab);
  return fit(parts);
}

const renderReply = (a) => `💬 ${esc(a.reply)}`;

function replyKeyboard(entryId, a) {
  const row = [];
  if (a.replyUz) row.push({ text: texts.buttons.translate, callback_data: `tr:${entryId}` });
  if (a.corrected && a.mistakes.length) row.push({ text: texts.buttons.retry, callback_data: `rt:${entryId}` });
  return row.length ? { inline_keyboard: [row] } : undefined;
}

/**
 * Превращает разбор в список сообщений: [{ text, html?, markup? }].
 * Сначала карточка с разбором, последним — ответ собеседника с кнопками: на него ей и отвечать дальше.
 */
function buildMessages(a, entryId) {
  if (a.status === 'no_speech') return [{ text: texts.noSpeech }];
  if (a.status === 'unclear') return [{ text: texts.unclear }];

  const card = renderCard(a);
  if (!card) return [{ text: texts.unclear }];

  const out = [{ text: card, html: true }];
  if (a.reply) {
    const markup = entryId ? replyKeyboard(entryId, a) : undefined;
    out.push({ text: renderReply(a), html: true, ...(markup ? { markup } : {}) });
  }
  return out;
}

module.exports = { renderCard, renderReply, replyKeyboard, buildMessages };
