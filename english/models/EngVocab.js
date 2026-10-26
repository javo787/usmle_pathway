// english/models/EngVocab.js — личный словарь ученицы. Коллекция eng_vocab.
// Поля box и dueAt нужны для интервальных повторений (PR-2): пока только заполняются.
const mongoose = require('mongoose');

const { Schema } = mongoose;

const EngVocabSchema = new Schema(
  {
    tgId: { type: String, required: true },
    key: { type: String, required: true }, // слово в нижнем регистре: по нему ищем и не дублируем
    word: { type: String, default: '' },
    uz: { type: String, default: '' },
    example: { type: String, default: '' },
    seen: { type: Number, default: 0 },
    box: { type: Number, default: 0 },
    dueAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'eng_vocab' }
);

EngVocabSchema.index({ tgId: 1, key: 1 }, { unique: true });
EngVocabSchema.index({ tgId: 1, dueAt: 1 });

module.exports = mongoose.models.EngVocab || mongoose.model('EngVocab', EngVocabSchema);
