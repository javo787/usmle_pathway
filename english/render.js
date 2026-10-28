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

// Серия и XP под ответом: «🔥 3 кун · ⭐ 125 (+10)» и, если было, праздничная строка.
// progress: { stats, events, gainedXp } из store.recordPractice. Возвращает HTML для дописывания в конец сообщения.
function progressFooter(progress) {
  if (!progress || !progress.stats) return '';
  const { stats, events = [], gainedXp = 0 } = progress;
  const lines = [
    texts.footer({ streak: stats.streak, xp: stats.xp, gained: gainedXp, freezes: stats.freezes }),
  ];
  for (const event of events) {
    const line = texts.event(event);
    if (line) lines.push(line);
  }
  return `\n\n<i>${lines.map(esc).join('\n')}</i>`;
}

function replyKeyboard(entryId, a) {
  const row = [];
  if (a.replyUz) row.push({ text: texts.buttons.translate, callback_data: `tr:${entryId}` });
  if (a.corrected && a.mistakes.length) row.push({ text: texts.buttons.retry, callback_data: `rt:${entryId}` });
  return row.length ? { inline_keyboard: [row] } : undefined;
}

/**
 * Превращает разбор в список сообщений: [{ text, html?, markup? }].
 * Сначала карточка с разбором, последним — ответ собеседника с кнопками: на него ей и отвечать дальше.
 * progress (необязательно) дописывается в конец последнего сообщения.
 */
function buildMessages(a, entryId, progress = null) {
  if (a.status === 'no_speech') return [{ text: texts.noSpeech }];
  if (a.status === 'unclear') return [{ text: texts.unclear }];

  const card = renderCard(a);
  if (!card) return [{ text: texts.unclear }];

  const out = [{ text: card, html: true }];
  if (a.reply) {
    const markup = entryId ? replyKeyboard(entryId, a) : undefined;
    out.push({ text: renderReply(a), html: true, ...(markup ? { markup } : {}) });
  }

  const footer = progressFooter(progress);
  if (footer) out[out.length - 1].text += footer;
  return out;
}

module.exports = { renderCard, renderReply, replyKeyboard, progressFooter, buildMessages };
