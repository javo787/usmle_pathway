// english/handlers/index.js — регистрация обработчиков.
const createGuard = require('./guard');

module.exports = function registerHandlers(bot, ctx) {
  const guard = createGuard(bot, ctx);
  require('./id')(bot, ctx, guard); // открыт всем: нужен, чтобы узнать свой ID до выдачи доступа
  require('./start')(bot, ctx, guard);
  require('./help')(bot, ctx, guard);
  require('./talk')(bot, ctx, guard);
  require('./callback')(bot, ctx, guard);
  require('./message')(bot, ctx, guard); // последним: ловит всё, что не команда
};
