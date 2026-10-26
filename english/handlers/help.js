// english/handlers/help.js — /help.
const texts = require('../texts');

module.exports = (bot, ctx, guard) => {
  bot.onText(
    /^\/help(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      await bot.sendMessage(msg.chat.id, texts.help);
    })
  );
};
