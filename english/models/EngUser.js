// english/models/EngUser.js — профиль ученицы. Коллекция eng_users.
// Намеренно CommonJS и без привязки к моделям Next.js: бот живёт отдельно от веб-части.
const mongoose = require('mongoose');

const EngUserSchema = new mongoose.Schema(
  {
    tgId: { type: String, required: true, unique: true, trim: true },
    firstName: { type: String, default: '' },
    username: { type: String, default: '' },
    lang: { type: String, default: 'uz-Cyrl' }, // язык интерфейса и объяснений
    level: { type: String, default: 'A2-B1' }, // стартовая оценка, уточняется по её речи
    lastActiveAt: { type: Date, default: null },
    stats: {
      streak: { type: Number, default: 0 }, // дней подряд
      bestStreak: { type: Number, default: 0 },
      freezes: { type: Number, default: 0 }, // заморозки: спасают серию при одном пропущенном дне
      xp: { type: Number, default: 0 },
      lastPracticeDate: { type: String, default: '' }, // 'YYYY-MM-DD' в её часовом поясе
    },
  },
  { timestamps: true, collection: 'eng_users' }
);

module.exports = mongoose.models.EngUser || mongoose.model('EngUser', EngUserSchema);
