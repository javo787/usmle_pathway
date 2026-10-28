// english/handlers/index.js — регистрация обработчиков.
const createGuard = require('./guard');

module.exports = function registerHandlers(bot, ctx) {
  ctx.callbacks = Object.create(null); // префикс кнопки → обработчик; модули заполняют сами
  const guard = createGuard(bot, ctx);

  require('./id')(bot, ctx, guard); // открыт всем: нужен, чтобы узнать свой ID до выдачи доступа
  require('./start')(bot, ctx, guard);
  require('./help')(bot, ctx, guard);
  require('./talk')(bot, ctx, guard);
  require('./words')(bot, ctx, guard);
  require('./stats')(bot, ctx, guard);
  require('./forget')(bot, ctx, guard);
  require('./replyButtons')(bot, ctx, guard);
  require('./callback')(bot, ctx, guard); // диспетчер кнопок: после модулей, которые ими пользуются
  require('./message')(bot, ctx, guard); // последним: ловит всё, что не команда
};
