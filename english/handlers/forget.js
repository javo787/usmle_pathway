// english/handlers/forget.js — /forget: удалить всё, что бот знает о человеке. С подтверждением.
const texts = require('../texts');
const { editHtml } = require('../send');

module.exports = (bot, ctx, guard) => {
  bot.onText(
    /^\/forget(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      await bot.sendMessage(msg.chat.id, texts.forgetAsk, {
        reply_markup: {
          inline_keyboard: [
            [
              { text: texts.buttons.yesDelete, callback_data: 'fg:y' },
              { text: texts.buttons.no, callback_data: 'fg:n' },
            ],
          ],
        },
      });
    })
  );

  ctx.callbacks.fg = async ({ query, args, chatId, tgId }) => {
    const messageId = query.message.message_id;
    if (args[0] === 'y') {
      await ctx.store.forgetAll(tgId);
      await editHtml(bot, chatId, messageId, texts.forgetDone);
    } else if (args[0] === 'n') {
      await editHtml(bot, chatId, messageId, texts.forgetCancelled);
    }
  };
};
