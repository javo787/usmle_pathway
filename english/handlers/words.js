// english/handlers/words.js — /words: повторение слов по интервалам.
// Без состояния на сервере: номер слова в сеансе едет в callback_data («rv:действие:id:n»).
const texts = require('../texts');
const { sendHtml, editHtml } = require('../send');
const { progressFooter } = require('../render');
const { hintFor, SESSION_SIZE } = require('../srs');
const { localDate, XP } = require('../progress');

const HEX24 = /^[a-f0-9]{24}$/;
const keyboard = (...buttons) => ({ inline_keyboard: [buttons] });

async function soft(fn, fallback) {
  try {
    return await fn();
  } catch (e) {
    console.warn('[english] хранилище недоступно:', e.message);
    return fallback;
  }
}

module.exports = (bot, ctx, guard) => {
  const { cfg, store } = ctx;

  // Показывает следующее слово. false — повторять нечего.
  async function sendCard(chatId, tgId, n) {
    const [card] = await store.dueWords(tgId, new Date(), 1);
    if (!card) return false;
    const text = texts.reviewCard({ n: n + 1, total: SESSION_SIZE, uz: card.uz, hint: hintFor(card.word) });
    await sendHtml(bot, chatId, text, {
      reply_markup: keyboard({ text: texts.buttons.show, callback_data: `rv:sh:${card.id}:${n}` }),
    });
    return true;
  }

  bot.onText(
    /^\/words(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      const tgId = String(msg.from.id);
      if (await sendCard(msg.chat.id, tgId, 0)) return;
      const total = await soft(() => store.countWords(tgId), 0);
      await bot.sendMessage(msg.chat.id, texts.noWords(total));
    })
  );

  ctx.callbacks.rv = async ({ query, args, chatId, tgId }) => {
    const [action, id, nRaw] = args;
    if (!HEX24.test(id || '')) return;
    const n = Math.min(Math.max(parseInt(nRaw, 10) || 0, 0), SESSION_SIZE - 1);
    const messageId = query.message.message_id;

    if (action === 'sh') {
      const card = await store.getWord(tgId, id);
      if (!card) {
        await bot.sendMessage(chatId, texts.expired);
        return;
      }
      await editHtml(bot, chatId, messageId, texts.reviewShown(card), {
        reply_markup: keyboard(
          { text: texts.buttons.know, callback_data: `rv:ok:${id}:${n}` },
          { text: texts.buttons.dontKnow, callback_data: `rv:no:${id}:${n}` }
        ),
      });
      return;
    }
    if (action !== 'ok' && action !== 'no') return;

    const correct = action === 'ok';
    const now = new Date();
    const graded = await store.gradeWord(tgId, id, correct, now);
    if (!graded) {
      // слово уже оценено (двойной тап) или удалено
      await bot.sendMessage(chatId, texts.alreadyDone);
      return;
    }

    const gained = correct ? XP.reviewCorrect : XP.reviewWrong;
    const progress = await soft(
      () => store.recordPractice(tgId, { xp: gained, today: localDate(now, cfg.timezone) }),
      null
    );
    await editHtml(bot, chatId, messageId, texts.reviewResult({ correct, word: graded.word, gained }));

    if (n + 1 < SESSION_SIZE && (await sendCard(chatId, tgId, n + 1))) return;
    await sendHtml(bot, chatId, texts.reviewFinished(n + 1) + progressFooter(progress));
  };
};
