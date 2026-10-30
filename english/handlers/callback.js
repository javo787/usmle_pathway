// english/handlers/callback.js — диспетчер нажатий на кнопки.
// Формат callback_data: «префикс:аргумент:аргумент». Обработчики префиксов регистрируют сами модули
// (ctx.callbacks.tr, .rt, .rv, .fg): сюда попадают только свои, в личном чате, и на каждое нажатие
// сразу отвечаем, чтобы у кнопки не крутился индикатор.
module.exports = (bot, ctx, guard) => {
  bot.on('callback_query', async (query) => {
    try {
      await Promise.resolve(bot.answerCallbackQuery(query.id)).catch(() => {});

      const message = query.message;
      const allowed =
        message && message.chat && message.chat.type === 'private' && guard.isAllowed(query.from.id);
      if (!allowed) return;

      const [prefix, ...args] = String(query.data || '').split(':');
      const handler = ctx.callbacks[prefix];
      if (!handler) return;

      await handler({ query, args, chatId: message.chat.id, tgId: String(query.from.id) });
    } catch (e) {
      console.warn('[english] callback error:', e.message);
    }
  });
};
