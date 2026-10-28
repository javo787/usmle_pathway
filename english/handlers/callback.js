// english/handlers/callback.js — кнопки под ответом: «Таржима» и «Қайта айт».
const texts = require('../texts');

const DATA = /^(tr|rt):([a-f0-9]{24})$/;

module.exports = (bot, ctx, guard) => {
  bot.on('callback_query', async (query) => {
    const ack = () => Promise.resolve(bot.answerCallbackQuery(query.id)).catch(() => {});
    try {
      const message = query.message;
      const allowed = message && message.chat && message.chat.type === 'private' && guard.isAllowed(query.from.id);
      const match = DATA.exec(String(query.data || ''));
      await ack();
      if (!allowed || !match) return;

      // Запись ищем по владельцу: чужую кнопку открыть нельзя
      const entry = await ctx.store.getEntry(String(query.from.id), match[2]);
      if (!entry) {
        await bot.sendMessage(message.chat.id, texts.expired);
        return;
      }
      if (match[1] === 'tr') await bot.sendMessage(message.chat.id, texts.translation(entry.replyUz));
      else await bot.sendMessage(message.chat.id, texts.retryPrompt(entry.corrected));
    } catch (e) {
      console.warn('[english] callback error:', e.message);
    }
  });
};
