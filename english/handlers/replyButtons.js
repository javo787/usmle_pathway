// english/handlers/replyButtons.js — кнопки под ответом собеседника: «Таржима» (tr) и «Қайта айт» (rt).
const texts = require('../texts');

const HEX24 = /^[a-f0-9]{24}$/;

module.exports = (bot, ctx) => {
  // Запись ищем по владельцу: чужую кнопку открыть нельзя
  async function load({ args, tgId }) {
    if (!HEX24.test(args[0] || '')) return undefined; // мусор в данных: молчим
    return (await ctx.store.getEntry(tgId, args[0])) || null; // null — запись устарела (TTL) или чужая
  }

  ctx.callbacks.tr = async (call) => {
    const entry = await load(call);
    if (entry === undefined) return;
    await bot.sendMessage(call.chatId, entry ? texts.translation(entry.replyUz) : texts.expired);
  };

  ctx.callbacks.rt = async (call) => {
    const entry = await load(call);
    if (entry === undefined) return;
    await bot.sendMessage(call.chatId, entry ? texts.retryPrompt(entry.corrected) : texts.expired);
  };
};
