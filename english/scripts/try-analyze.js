// english/scripts/try-analyze.js — проверка разбора без Telegram и без базы.
//   npm run english:try -- путь/к/голосовому.ogg
//   npm run english:try -- "I very like pizza and yesterday I go to cinema"
// Нужен GEMINI_API_KEY (из окружения или .env). Так можно прогнать живые голосовые и оценить качество.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { loadEnglishConfig } = require('../config');
const { createJsonGenerator } = require('../ai/gemini');
const { analyze } = require('../ai/analyze');
const { buildMessages } = require('../render');
const { stripTags } = require('../send');

const MIME = {
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.m4a': 'audio/aac',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

(async () => {
  const input = process.argv.slice(2).join(' ').trim();
  if (!input) {
    console.error('Использование: npm run english:try -- <файл.ogg | "текст">');
    process.exit(1);
  }
  const cfg = loadEnglishConfig();
  if (!cfg.geminiApiKey) {
    console.error('❌ GEMINI_API_KEY не задан');
    process.exit(1);
  }

  const isFile = fs.existsSync(input);
  const request = isFile
    ? {
        kind: 'voice',
        audio: {
          base64: fs.readFileSync(input).toString('base64'),
          mimeType: MIME[path.extname(input).toLowerCase()] || 'audio/ogg',
        },
        history: [],
        level: cfg.level,
      }
    : { kind: 'text', text: input, history: [], level: cfg.level };

  const generateJson = createJsonGenerator({ apiKey: cfg.geminiApiKey, model: cfg.geminiModel });
  const { analysis, meta } = await analyze(request, { generateJson });

  console.log(JSON.stringify(analysis, null, 2));
  console.log('\n--- как это увидит она (без разметки) ---');
  for (const m of buildMessages(analysis, 'a'.repeat(24))) {
    console.log('\n' + (m.html ? stripTags(m.text) : m.text));
    if (m.markup) console.log('[кнопки: ' + m.markup.inline_keyboard[0].map((b) => b.text).join(' | ') + ']');
  }
  console.log(`\nпопыток: ${meta.attempts}, ${meta.ms} мс${meta.warnings.length ? ', предупреждения: ' + meta.warnings : ''}`);
})().catch((e) => {
  console.error('❌', e.code || '', e.message);
  process.exit(1);
});
