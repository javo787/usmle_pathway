// english/handlers/talk.js — /talk: вопрос для разговора + две полезные фразы.
// Для тех дней, когда не знаешь, о чём говорить: порог входа минимальный.
const prompts = require('../content/prompts');
const texts = require('../texts');
const { sendHtml } = require('../send');

// Случайный вопрос, но не тот же самый подряд для одного человека.
function createPicker(list, rnd = Math.random) {
  const last = new Map();
  return (tgId) => {
    let i = Math.floor(rnd() * list.length);
    if (list.length > 1 && i === last.get(tgId)) i = (i + 1) % list.length;
    last.set(tgId, i);
    return list[i];
  };
}

function register(bot, ctx, guard) {
  const pick = ctx.pickPrompt || createPicker(prompts);
  bot.onText(
    /^\/talk(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      await sendHtml(bot, msg.chat.id, texts.talk(pick(String(msg.from.id))));
    })
  );
}

module.exports = register;
module.exports.createPicker = createPicker;
