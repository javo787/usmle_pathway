// english/store.js — доступ к данным. Тонкий слой, чтобы обработчики не зависели от mongoose
// напрямую (и тестировались без БД).
const EngUser = require('./models/EngUser');

// Создаёт профиль при первом /start, дальше обновляет имя и время последней активности.
async function touch(from) {
  return EngUser.findOneAndUpdate(
    { tgId: String(from.id) },
    {
      $set: {
        firstName: from.first_name || '',
        username: from.username || '',
        lastActiveAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

module.exports = { touch };
