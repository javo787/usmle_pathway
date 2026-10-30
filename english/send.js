// english/send.js — отправка HTML-сообщений с запасным вариантом.
// Разметка экранируется заранее (html.js), но если Telegram всё же отклонит её,
// отправляем тот же текст без тегов, а не молчим.

const stripTags = (html) =>
  String(html)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

async function sendHtml(bot, chatId, html, extra = {}) {
  try {
    return await bot.sendMessage(chatId, html, { ...extra, parse_mode: 'HTML' });
  } catch (e) {
    if (!/parse entities|can't parse/i.test(String((e && e.message) || ''))) throw e;
    return bot.sendMessage(chatId, stripTags(html), extra);
  }
}

// Правит сообщение (например, показывает ответ в карточке слова и убирает кнопки).
// Если править нельзя (сообщение удалено, устарело), отправляет новое, чтобы ответ не потерялся.
async function editHtml(bot, chatId, messageId, html, extra = {}) {
  const options = {
    chat_id: chatId,
    message_id: messageId,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [] },
    ...extra,
  };
  try {
    return await bot.editMessageText(html, options);
  } catch (e) {
    if (/not modified/i.test(String((e && e.message) || ''))) return null;
    return sendHtml(bot, chatId, html, extra.reply_markup ? { reply_markup: extra.reply_markup } : {});
  }
}

module.exports = { sendHtml, editHtml, stripTags };
