// english/handlers/start.js — /start: короткое приветствие, без онбординга.
const texts = require('../texts');

module.exports = (bot, ctx, guard) => {
  bot.onText(
    /^\/start(?:@\w+)?(?:\s.*)?$/,
    guard.onlyAllowed(async (msg) => {
      try {
        await ctx.users.touch(msg.from);
      } catch (e) {
        // приветствие важнее, чем запись профиля
        console.warn('[english] профиль не сохранён:', e.message);
      }
      const name = msg.from.first_name || 'дўстим';
      await bot.sendMessage(msg.chat.id, texts.greeting(name));
    })
  );
};
