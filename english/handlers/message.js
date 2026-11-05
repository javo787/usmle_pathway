// english/handlers/message.js — всё, что не команда: голос и текст идут на разбор.
const texts = require('../texts');
const createPractice = require('./practice');

// У этих команд свои обработчики — общий их не трогает.
const KNOWN_COMMAND = /^\/(start|help|id|talk|words|progress|forget|settings|memory)(?:@\w+)?(?:\s|$)/;

module.exports = (bot, ctx, guard) => {
  const practice = createPractice(bot, ctx);

  const handle = guard.onlyAllowed(async (msg) => {
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (text.startsWith('/')) {
      await bot.sendMessage(msg.chat.id, texts.unknownCommand);
    } else if (msg.voice) {
      await practice.run(msg, 'voice');
    } else if (text.trim()) {
      await practice.run(msg, 'text');
    } else if (
      msg.photo || msg.sticker || msg.video || msg.video_note || msg.document || msg.audio || msg.animation
    ) {
      await bot.sendMessage(msg.chat.id, texts.sendVoiceHint);
    }
  });

  bot.on('message', (msg) => {
    const text = msg && typeof msg.text === 'string' ? msg.text : '';
    if (KNOWN_COMMAND.test(text)) return;
    return handle(msg);
  });
};
