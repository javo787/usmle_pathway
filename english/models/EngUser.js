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
    settings: {
      nudges: { type: Boolean, default: true }, // напоминания включены
      perDay: { type: Number, default: 2, min: 1, max: 3 }, // сколько напоминаний в день не больше
      mutedUntil: { type: Date, default: null }, // пауза
    },
    nudge: {
      date: { type: String, default: '' }, // местная дата, за которую записаны слоты
      sentSlots: { type: [String], default: [] }, // слоты, по которым сегодня уже писали
      lastAt: { type: Date, default: null },
      lastType: { type: String, default: '' },
      lastTemplate: { type: String, default: '' }, // «тип:номер», чтобы не повторять один текст подряд
    },
    weekly: {
      lastDate: { type: String, default: '' }, // когда последний раз отправлен недельный отчёт
    },
    // Память: безобидные факты из разговора (ai/schema.js → facts, memory.js фильтрует чувствительное).
    // Она видит и удаляет их через /memory; /forget стирает вместе с профилем.
    facts: [
      {
        text: { type: String, required: true },
        kind: { type: String, enum: ['interest', 'plan', 'detail'], default: 'detail' },
        followUpDate: { type: String, default: '' }, // для планов: день, с которого можно спросить «как прошло?»
        askedAt: { type: Date, default: null },
        createdAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true, collection: 'eng_users' }
);

module.exports = mongoose.models.EngUser || mongoose.model('EngUser', EngUserSchema);
