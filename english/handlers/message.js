// english/handlers/message.js — всё, что не команда.
// PR-0: заглушка. В PR-1 здесь появится разбор голосовых и текста.
const texts = require('../texts');

// У этих команд свои обработчики — общий их не трогает.
const KNOWN_COMMAND = /^\/(start|help|id)(?:@\w+)?(?:\s|$)/;

module.exports = (bot, ctx, guard) => {
  const handle = guard.onlyAllowed(async (msg) => {
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (text.startsWith('/')) {
      await bot.sendMessage(msg.chat.id, texts.unknownCommand);
      return;
    }
    if (msg.voice || text) {
      await bot.sendMessage(msg.chat.id, texts.placeholder);
    }
  });

  bot.on('message', (msg) => {
    const text = msg && typeof msg.text === 'string' ? msg.text : '';
    if (KNOWN_COMMAND.test(text)) return;
    return handle(msg);
  });
};
