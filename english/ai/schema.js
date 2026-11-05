// english/ai/schema.js — форма ответа Gemini (structured output).
// Порядок полей важен: сначала дословная расшифровка и разбор, ответ собеседника — последним.
const { SchemaType } = require('@google/generative-ai');
const { FACT_KINDS } = require('../memory');

const STATUSES = ['ok', 'no_speech', 'not_english', 'unclear'];
const LEVELS = ['A1', 'A2', 'B1', 'B2'];
const CATEGORIES = [
  'tense',
  'verb_form',
  'subject_verb_agreement',
  'article',
  'preposition',
  'word_order',
  'plural',
  'pronoun',
  'word_choice',
  'vocabulary_gap',
  'missing_word',
  'other',
];

const str = (description) => ({ type: SchemaType.STRING, description });
const oneOf = (values, description) => ({
  type: SchemaType.STRING,
  format: 'enum',
  enum: values,
  description,
});
const list = (items, description) => ({ type: SchemaType.ARRAY, items, description });
function object(properties, description) {
  const keys = Object.keys(properties);
  return { type: SchemaType.OBJECT, description, properties, required: keys, propertyOrdering: keys };
}

const responseSchema = object({
  status: oneOf(
    STATUSES,
    'ok = normal English speech or text; no_speech = silence or noise only; ' +
      'not_english = she spoke mostly Uzbek or Russian; unclear = English is there but too unclear to analyse'
  ),
  transcript: str(
    'Verbatim transcript INCLUDING her mistakes. Never correct it. Use [unclear] for unintelligible parts. Empty if no_speech.'
  ),
  corrected: str(
    'The same message rewritten correctly and naturally for her level, keeping her meaning. Empty unless status is ok.'
  ),
  praise_uz: str('ONE specific genuine compliment in Uzbek Cyrillic, max 20 words. Empty unless status is ok.'),
  mistakes: list(
    object({
      wrong: str('Her exact words from the transcript (short fragment)'),
      right: str('The corrected fragment'),
      category: oneOf(CATEGORIES),
      why_uz: str('Very simple explanation in Uzbek Cyrillic, 1-2 short sentences, with the mini-rule'),
    }),
    'At most 3, the highest-impact ones. Empty array if she made no real mistakes.'
  ),
  upgrades: list(
    object({
      instead: str('A correct but basic phrase (hers or typical for A2)'),
      say: str('A more natural B1-B2 way to say the same'),
      why_uz: str('Why it sounds better, Uzbek Cyrillic, 1 short sentence'),
    }),
    'At most 2. Empty if nothing is worth upgrading.'
  ),
  pronunciation: list(
    object({
      word: str('The English word'),
      heard: str('How it sounded, as a simple respelling (no IPA)'),
      target: str('How it should sound, as a simple respelling (no IPA)'),
      tip_uz: str('One practical tip in Uzbek Cyrillic'),
    }),
    'Voice only. At most 2. ONLY clearly audible problems. Empty array if unsure.'
  ),
  vocab: list(
    object({
      word: str('English word or phrase (prefer collocations and chunks)'),
      uz: str('Uzbek Cyrillic translation'),
      example: str('Short English example, max 12 words, about HER topic'),
    }),
    '3 to 6 useful B1-B2 items related to what she talked about; not words she already used'
  ),
  facts: list(
    object({
      text: str(
        'A short neutral note about HER in English, max 12 words, e.g. "Likes K-pop" or "Has an English exam on Friday". ' +
          'No names of people, no places, nothing about health, feelings, religion, politics, money, relationships or family.'
      ),
      kind: oneOf(FACT_KINDS, 'interest = hobby or favorite thing; plan = upcoming event; detail = other harmless detail'),
      follow_up_date: str(
        'Only for a plan with a date: the day AFTER the event as YYYY-MM-DD (resolve "tomorrow", "on Friday" from the date in the context). Otherwise empty.'
      ),
    }),
    'At most 2 NEW facts she revealed in this message that make future conversations more personal. Usually empty. Never repeat a known fact.'
  ),
  bridge_en: str(
    'Only for not_english: the natural English version of what she wanted to say. Otherwise empty.'
  ),
  reply_en: str('1-3 short sentences in simple English: react first, then ask exactly ONE open question.'),
  reply_uz: str('Natural Uzbek Cyrillic translation of reply_en'),
  level: oneOf(LEVELS, 'CEFR level shown by THIS message'),
});

// propertyOrdering необязательное поле: если API его не примет, запрос повторяется без него.
function stripOrdering(node) {
  if (Array.isArray(node)) return node.map(stripOrdering);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (key !== 'propertyOrdering') out[key] = stripOrdering(value);
    }
    return out;
  }
  return node;
}

// Запасной режим, если API не принимает responseSchema: ту же форму просим текстом.
function skeleton(node) {
  if (node.type === SchemaType.OBJECT) {
    const fields = Object.entries(node.properties).map(([key, value]) => `"${key}": ${skeleton(value)}`);
    return `{ ${fields.join(', ')} }`;
  }
  if (node.type === SchemaType.ARRAY) return `[ ${skeleton(node.items)}, ... ]`;
  if (node.enum) return `"${node.enum.join(' | ')}"`;
  return '"string"';
}

function fieldNotes(node, prefix = '') {
  const lines = [];
  for (const [key, value] of Object.entries(node.properties || {})) {
    const path = prefix + key;
    if (value.description) lines.push(`- ${path}: ${value.description}`);
    if (value.properties) lines.push(...fieldNotes(value, `${path}.`));
    if (value.items && value.items.properties) lines.push(...fieldNotes(value.items, `${path}[].`));
  }
  return lines;
}

function describeSchema(schema) {
  return (
    'Return ONLY one JSON object (no markdown, no comments) with exactly these keys, in this order:\n' +
    `${skeleton(schema)}\n\nField notes:\n${fieldNotes(schema).join('\n')}`
  );
}

module.exports = { responseSchema, stripOrdering, describeSchema, STATUSES, LEVELS, CATEGORIES };
