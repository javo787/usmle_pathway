// english/handlers/memory.js — /memory: что бот о ней запомнил. Она видит список и может удалить любой факт или всё.
// Прозрачность памяти — условие её доверия: бот ничего не помнит «тайком».
const texts = require('../texts');
const { sendHtml, editHtml } = require('../send');

const HEX24 = /^[a-f0-9]{24}$/;
const MAX_SHOWN = 10;
const PER_ROW = 5;

// Текст и кнопки: у каждого факта своя кнопка с его номером, внизу «забыть всё»
function view(facts) {
  if (!facts.length) return { text: texts.memoryEmpty, markup: { inline_keyboard: [] } };
  const buttons = facts.map((f, i) => ({ text: texts.buttons.memoryDelete(i + 1), callback_data: `mm:d:${f.id}` }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += PER_ROW) rows.push(buttons.slice(i, i + PER_ROW));
  rows.push([{ text: texts.buttons.memoryClear, callback_data: 'mm:clear' }]);
  return { text: texts.memory(facts), markup: { inline_keyboard: rows } };
}

module.exports = (bot, ctx, guard) => {
  const { store } = ctx;

  bot.onText(
    /^\/memory(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      const v = view(await store.listFacts(String(msg.from.id), MAX_SHOWN));
      await sendHtml(bot, msg.chat.id, v.text, v.markup.inline_keyboard.length ? { reply_markup: v.markup } : {});
    })
  );

  ctx.callbacks.mm = async ({ query, args, chatId, tgId }) => {
    if (args[0] === 'd' && HEX24.test(args[1] || '')) await store.deleteFact(tgId, args[1]);
    else if (args[0] === 'clear') await store.clearFacts(tgId);
    else return;

    // Показываем список заново: удалённого в нём уже нет
    const v = view(await store.listFacts(tgId, MAX_SHOWN));
    await editHtml(bot, chatId, query.message.message_id, v.text, { reply_markup: v.markup });
  };
};
