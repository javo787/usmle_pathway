// english/handlers/index.js — регистрация обработчиков.
const createGuard = require('./guard');
const prompts = require('../content/prompts');
const { createPicker } = require('./talk');

module.exports = function registerHandlers(bot, ctx) {
  ctx.callbacks = Object.create(null); // префикс кнопки → обработчик; модули заполняют сами
  ctx.pickPrompt = ctx.pickPrompt || createPicker(prompts); // общий выбор вопроса для /talk, кнопок и напоминаний
  const guard = createGuard(bot, ctx);

  require('./id')(bot, ctx, guard); // открыт всем: нужен, чтобы узнать свой ID до выдачи доступа
  require('./start')(bot, ctx, guard);
  require('./help')(bot, ctx, guard);
  require('./talk')(bot, ctx, guard);
  require('./words')(bot, ctx, guard);
  require('./stats')(bot, ctx, guard);
  require('./forget')(bot, ctx, guard);
  require('./settings')(bot, ctx, guard);
  require('./memory')(bot, ctx, guard);
  require('./replyButtons')(bot, ctx, guard);
  require('./callback')(bot, ctx, guard); // диспетчер кнопок: после модулей, которые ими пользуются
  require('./message')(bot, ctx, guard); // последним: ловит всё, что не команда
};
