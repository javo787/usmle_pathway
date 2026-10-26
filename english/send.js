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

module.exports = { sendHtml, stripTags };
