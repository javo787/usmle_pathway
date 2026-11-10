// english/ai/analyze.js — разбор сообщения: промпт → Gemini → проверенный и очищенный результат.
// Модели нельзя верить на слово: всё, что пришло, режется по лимитам, фильтруется и приводится к одной форме.
const { buildSystemPrompt, buildUserParts } = require('./prompt');
const { responseSchema, STATUSES, LEVELS, CATEGORIES } = require('./schema');
const { AnalyzeError } = require('./errors');
const { pickFacts } = require('../memory');

const MAX_ATTEMPTS = 2;

const LIMITS = {
  transcript: 800,
  corrected: 500,
  praise: 200,
  fragment: 120,
  why: 220,
  upgradeWhy: 200,
  word: 40,
  respell: 60,
  tip: 200,
  vocabWord: 60,
  vocabUz: 80,
  example: 140,
  bridge: 300,
  reply: 400,
  replyUz: 500,
  mistakes: 3,
  upgrades: 2,
  pronunciation: 2,
  vocab: 6,
};

function clip(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : text;
}

// для сравнений: регистр, пунктуация и пробелы не важны
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

const asList = (v) => (Array.isArray(v) ? v : []);

function pickMistakes(list) {
  const out = [];
  for (const m of asList(list)) {
    const wrong = clip(m && m.wrong, LIMITS.fragment);
    const right = clip(m && m.right, LIMITS.fragment);
    const why = clip(m && m.why_uz, LIMITS.why);
    if (!wrong || !right || !why || norm(wrong) === norm(right)) continue;
    out.push({ wrong, right, category: CATEGORIES.includes(m.category) ? m.category : 'other', why });
    if (out.length === LIMITS.mistakes) break;
  }
  return out;
}

function pickUpgrades(list) {
  const out = [];
  for (const u of asList(list)) {
    const instead = clip(u && u.instead, LIMITS.fragment);
    const say = clip(u && u.say, LIMITS.fragment);
    const why = clip(u && u.why_uz, LIMITS.upgradeWhy);
    if (!instead || !say || !why || norm(instead) === norm(say)) continue;
    out.push({ instead, say, why });
    if (out.length === LIMITS.upgrades) break;
  }
  return out;
}

function pickPronunciation(list) {
  const out = [];
  for (const p of asList(list)) {
    const word = clip(p && p.word, LIMITS.word);
    const heard = clip(p && p.heard, LIMITS.respell);
    const target = clip(p && p.target, LIMITS.respell);
    const tip = clip(p && p.tip_uz, LIMITS.tip);
    if (!word || !tip || (heard && norm(heard) === norm(target))) continue;
    out.push({ word, heard, target, tip });
    if (out.length === LIMITS.pronunciation) break;
  }
  return out;
}

function pickVocab(list, transcript) {
  const used = new Set(norm(transcript).split(' ').filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const v of asList(list)) {
    const word = clip(v && v.word, LIMITS.vocabWord);
    const uz = clip(v && v.uz, LIMITS.vocabUz);
    const key = norm(word);
    if (!word || !uz || seen.has(key)) continue;
    if (!key.includes(' ') && used.has(key)) continue; // это слово она уже сказала сама
    seen.add(key);
    out.push({ word, uz, example: clip(v.example, LIMITS.example) });
    if (out.length === LIMITS.vocab) break;
  }
  return out;
}

/**
 * Приводит сырой ответ модели к безопасной форме.
 * kind: 'voice' | 'text'. Для статусов, кроме ok, разбор очищается.
 */
function normalizeAnalysis(raw, { kind = 'text', today, known = [] } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const transcript = clip(r.transcript, LIMITS.transcript);

  let status = STATUSES.includes(r.status) ? r.status : transcript ? 'ok' : 'unclear';
  if (status === 'ok' && !transcript) status = 'unclear'; // нечего разбирать

  const a = {
    status,
    transcript,
    corrected: '',
    praise: '',
    mistakes: [],
    upgrades: [],
    pronunciation: [],
    vocab: [],
    facts: [],
    bridge: status === 'not_english' ? clip(r.bridge_en, LIMITS.bridge) : '',
    reply: clip(r.reply_en, LIMITS.reply),
    replyUz: clip(r.reply_uz, LIMITS.replyUz),
    level: LEVELS.includes(r.level) ? r.level : '',
  };

  if (status === 'ok') {
    a.corrected = clip(r.corrected, LIMITS.corrected);
    a.praise = clip(r.praise_uz, LIMITS.praise);
    a.mistakes = pickMistakes(r.mistakes);
    a.upgrades = pickUpgrades(r.upgrades);
    a.pronunciation = kind === 'voice' ? pickPronunciation(r.pronunciation) : [];
    a.facts = pickFacts(r.facts, today, known); // что запомнить о ней: с фильтром чувствительного
  }
  if (status === 'ok' || status === 'not_english') a.vocab = pickVocab(r.vocab, transcript);
  return a;
}

// Узбекский текст должен быть кириллицей. Английские примеры в кавычках не считаем.
function uzbekCyrillicOk(a) {
  const text = [
    a.praise,
    ...a.mistakes.map((m) => m.why),
    ...a.upgrades.map((u) => u.why),
    ...a.pronunciation.map((p) => p.tip),
    ...a.vocab.map((v) => v.uz),
    a.replyUz,
  ]
    .join(' ')
    .replace(/«[^»]*»|“[^”]*”|"[^"]*"|`[^`]*`/g, ' ');
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (cyrillic + latin < 25) return true; // мало текста — судить рано
  return cyrillic / (cyrillic + latin) >= 0.6;
}

function parseJson(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    const value = JSON.parse(cleaned);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (_) {
    // ниже бросим понятную ошибку
  }
  throw new AnalyzeError('invalid_json', 'Gemini вернул не JSON');
}

// Что повторять: сбои сети, перегрузку, битый JSON. Что нет: ключ, блокировку, ошибки запроса.
function classifyError(e) {
  const code = e && e.code;
  const status = e && e.status;
  const message = String((e && e.message) || '');
  if (code === 'invalid_json' || code === 'truncated') return { retryable: true, delayMs: 300 };
  if (code === 'blocked' || code === 'no_key') return { retryable: false };
  if (status === 429) return { retryable: true, delayMs: 2000 };
  if (status >= 500) return { retryable: true, delayMs: 1000 };
  if (status >= 400) return { retryable: false };
  if (/abort|timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(message)) {
    return { retryable: true, delayMs: 800 };
  }
  return { retryable: false };
}

/**
 * input: { kind, text?, audio?: { base64, mimeType }, history?, level? }
 * deps:  { generateJson, sleep? }
 * Возвращает { analysis, meta: { attempts, ms, warnings } } или бросает AnalyzeError.
 */
async function analyze(input, deps) {
  const { kind, text, audio, history, level, today, facts } = input;
  const { generateJson } = deps;
  const sleep = deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  const systemInstruction = buildSystemPrompt({ level });
  const baseParts = buildUserParts({ kind, text, audio, history, today, facts });
  const started = Date.now();

  let hint = '';
  let lastError = null;
  let best = null; // результат с узбекским не кириллицей: лучше показать его, чем ничего

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const parts = hint ? [{ text: hint }, ...baseParts] : baseParts;
    try {
      const rawText = await generateJson({
        systemInstruction,
        parts,
        schema: responseSchema,
        temperature: attempt === 1 ? 0.4 : 0.2,
      });
      const analysis = normalizeAnalysis(parseJson(rawText), { kind, today, known: facts });

      if (!uzbekCyrillicOk(analysis)) {
        best = analysis;
        lastError = new AnalyzeError('uzbek_script', 'Узбекские поля не на кириллице');
        hint =
          'IMPORTANT: every Uzbek field (praise_uz, why_uz, tip_uz, reply_uz, vocab uz) must be written in ' +
          'Uzbek CYRILLIC script, for example «Салом», never «Salom».';
        continue;
      }
      return { analysis, meta: { attempts: attempt, ms: Date.now() - started, warnings: [] } };
    } catch (e) {
      lastError = e;
      const verdict = classifyError(e);
      if (!verdict.retryable || attempt === MAX_ATTEMPTS) break;
      if (e.code === 'invalid_json' || e.code === 'truncated') {
        hint = 'Your previous answer was invalid or cut off. Return compact, valid JSON that follows the schema.';
      }
      await sleep(verdict.delayMs);
    }
  }

  if (best) {
    return {
      analysis: best,
      meta: { attempts: MAX_ATTEMPTS, ms: Date.now() - started, warnings: ['uzbek_script'] },
    };
  }
  throw lastError instanceof AnalyzeError
    ? lastError
    : new AnalyzeError('api', lastError ? lastError.message : 'неизвестная ошибка', lastError);
}

module.exports = { analyze, normalizeAnalysis, uzbekCyrillicOk, parseJson, classifyError, LIMITS, AnalyzeError };
