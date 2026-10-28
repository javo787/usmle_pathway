// english/models/EngEntry.js — одно разобранное сообщение. Коллекция eng_entries.
// Аудио не храним, только текст. Записи сами удаляются через ENGLISH_ENTRY_TTL_DAYS (по умолчанию 30 дней).
const mongoose = require('mongoose');
const { loadEnglishConfig } = require('../config');

const { Schema } = mongoose;
const { entryTtlDays } = loadEnglishConfig();

const Mistake = new Schema({ wrong: String, right: String, category: String, why: String }, { _id: false });
const Upgrade = new Schema({ instead: String, say: String, why: String }, { _id: false });
const Pronunciation = new Schema({ word: String, heard: String, target: String, tip: String }, { _id: false });
const Vocab = new Schema({ word: String, uz: String, example: String }, { _id: false });

const EngEntrySchema = new Schema(
  {
    tgId: { type: String, required: true },
    kind: { type: String, enum: ['voice', 'text'], required: true },
    status: { type: String, default: 'ok' },
    transcript: { type: String, default: '' },
    corrected: { type: String, default: '' },
    praise: { type: String, default: '' },
    bridge: { type: String, default: '' },
    reply: { type: String, default: '' },
    replyUz: { type: String, default: '' },
    level: { type: String, default: '' },
    mistakes: [Mistake],
    upgrades: [Upgrade],
    pronunciation: [Pronunciation],
    vocab: [Vocab],
    durationSec: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'eng_entries' }
);

EngEntrySchema.index({ tgId: 1, createdAt: -1 });
EngEntrySchema.index({ createdAt: 1 }, { expireAfterSeconds: entryTtlDays * 24 * 60 * 60 });

module.exports = mongoose.models.EngEntry || mongoose.model('EngEntry', EngEntrySchema);
