// english/handlers/id.js — /id отвечает любому в личке: его Telegram ID и есть ли доступ.
// Так сестра может прислать тебе свой ID, пока доступа к боту у неё ещё нет.
const texts = require('../texts');

module.exports = (bot, ctx, guard) => {
  bot.onText(/^\/id(?:@\w+)?\s*$/, async (msg) => {
    if (!guard.isPrivate(msg)) return;
    try {
      await bot.sendMessage(msg.chat.id, texts.id(msg.from.id, guard.isAllowed(msg.from.id)));
    } catch (e) {
      console.warn('[english] /id не отправлен:', e.message);
    }
  });
};
