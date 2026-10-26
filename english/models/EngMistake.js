// english/models/EngMistake.js — одна ошибка за одно сообщение. Коллекция eng_mistakes.
// Хранятся только короткие фрагменты: из них потом считаем слабые места (по category).
const mongoose = require('mongoose');

const { Schema } = mongoose;

const EngMistakeSchema = new Schema(
  {
    tgId: { type: String, required: true },
    entryId: { type: Schema.Types.ObjectId },
    category: { type: String, default: 'other' },
    wrong: { type: String, default: '' },
    right: { type: String, default: '' },
    why: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'eng_mistakes' }
);

EngMistakeSchema.index({ tgId: 1, category: 1, createdAt: -1 });

module.exports = mongoose.models.EngMistake || mongoose.model('EngMistake', EngMistakeSchema);
