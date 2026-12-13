// ai/core.js — единая точка вызова ИИ для бота и сайта.
// CommonJS и только fetch: этот файл подключают и bot.js (Node), и маршруты Next.js.
//
// Две ступени запаса:
//  1) модели Gemini по порядку (выключена, лимит, перегрузка → следующая);
//  2) если не ответил весь Gemini и задан GROQ_API_KEY — провайдер Groq (ai/groq.js).
// Свою первую модель можно задать переменными GEMINI_MODEL и GROQ_MODEL.
const groq = require('./groq');

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_DEADLINE_MS = 100000; // на весь запрос, со всеми запасными
const BACKUP_RESERVE_MS = 20000; // столько времени всегда остаётся на Groq
const MIN_ATTEMPT_MS = 5000;

function getModels(env = process.env) {
  const preferred = String(env.GEMINI_MODEL || '').trim();
  return [...new Set([preferred, ...DEFAULT_MODELS].filter(Boolean))];
}

// Токены рассуждения списываются из maxOutputTokens, поэтому думаем по минимуму.
// У 3.x это thinkingLevel ('minimal' есть не у всех, 'low' — у всех), у 2.5 — thinkingBudget.
function thinkingConfigFor(model) {
  if (/^gemini-3/.test(model)) return { thinkingLevel: 'low' };
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  return undefined;
}

class AIError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    Object.assign(this, details);
  }
}

function classify(status, message) {
  if (status === 401 || status === 403 || /api key/i.test(message)) return 'auth';
  if (status === 404) return 'model_gone';
  if (status === 429) return 'quota';
  if (status >= 500) return 'unavailable';
  return 'bad_request';
}

// Что сказать человеку. Технические подробности пишутся в журнал отдельно.
const HUMAN_MESSAGES = {
  no_key: 'GEMINI_API_KEY не задан на сервере.',
  auth: 'Gemini не принял ключ (GEMINI_API_KEY). Проверьте ключ в Google AI Studio.',
  quota: 'Лимит Gemini исчерпан. Подождите несколько минут и повторите.',
  unavailable: 'Gemini сейчас перегружен. Повторите чуть позже.',
  model_gone: 'Модель Gemini недоступна. Задайте другую в GEMINI_MODEL.',
  network: 'Нет связи с Gemini. Повторите чуть позже.',
  blocked: 'Gemini отказался обрабатывать этот запрос.',
  truncated: 'Ответ получился слишком длинным. Скажите короче.',
  empty: 'Gemini вернул пустой ответ. Повторите.',
  bad_request: 'Gemini не понял запрос.',
};

const describeError = (e) => HUMAN_MESSAGES[e && e.code] || 'Внутренняя ошибка ИИ.';

async function callModel({ model, apiKey, body, timeoutMs, fetchImpl }) {
  let res;
  let json;
  try {
    res = await fetchImpl(`${BASE_URL}/${model}:generateContent`, {
      method: 'POST',
      // Ключ в заголовке, а не в адресе: адреса легко попадают в журналы.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    json = await res.json();
  } catch (e) {
    throw new AIError('network', `${model}: ${e.name === 'TimeoutError' ? 'тайм-аут' : e.message}`, { model });
  }

  if (!res.ok || json.error) {
    const status = res.status;
    const message = (json.error && json.error.message) || `HTTP ${status}`;
    throw new AIError(classify(status, message), `${model}: ${status} ${message}`, { model, status });
  }

  const blocked = json.promptFeedback && json.promptFeedback.blockReason;
  if (blocked) throw new AIError('blocked', `${model}: prompt blocked: ${blocked}`, { model });

  const candidate = json.candidates && json.candidates[0];
  const text = ((candidate && candidate.content && candidate.content.parts) || [])
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('')
    .trim();
  const reason = candidate && candidate.finishReason;

  if (reason === 'MAX_TOKENS' && !text) throw new AIError('truncated', `${model}: MAX_TOKENS`, { model });
  if (!text) throw new AIError('empty', `${model}: пустой ответ (finishReason=${reason})`, { model });
  if (reason && reason !== 'STOP') console.warn(`[gemini] ${model} finishReason=${reason}`);
  return text;
}

/**
 * backup: false — спрашивать только Gemini (для проверки конкретной модели).
 * rawTranscript: запрос только на расшифровку звука.
 * @returns {Promise<{ text: string, model: string, provider: 'gemini'|'groq', transcript?: string }>}
 *          transcript есть только у Groq: это дословная расшифровка Whisper.
 */
async function generate({
  parts,
  system,
  schema,
  rawTranscript = false,
  apiKey = process.env.GEMINI_API_KEY,
  groqKey = process.env.GROQ_API_KEY,
  backup = true,
  models = getModels(),
  maxOutputTokens = 8192,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  deadlineMs = DEFAULT_DEADLINE_MS,
  fetchImpl = fetch,
}) {
  const started = Date.now();
  const useBackup = backup && !!groqKey;
  const reserve = useBackup ? Math.min(BACKUP_RESERVE_MS, deadlineMs / 2) : 0;
  let lastError = apiKey ? null : new AIError('no_key', 'GEMINI_API_KEY не задан');

  for (const model of apiKey ? models : []) {
    const left = deadlineMs - reserve - (Date.now() - started);
    if (lastError && left < MIN_ATTEMPT_MS) break;

    const generationConfig = { maxOutputTokens };
    const thinking = thinkingConfigFor(model);
    if (thinking) generationConfig.thinkingConfig = thinking;
    if (schema) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = schema;
    }
    const body = { contents: [{ role: 'user', parts }], generationConfig };
    if (system) body.systemInstruction = { parts: [{ text: system }] };

    try {
      const attemptMs = Math.min(timeoutMs, Math.max(left, MIN_ATTEMPT_MS));
      const text = await callModel({ model, apiKey, body, timeoutMs: attemptMs, fetchImpl });
      return { text, model, provider: 'gemini' };
    } catch (e) {
      lastError = e;
      // Отказ по содержанию не обходим ни другой моделью, ни другим провайдером.
      if (e.code === 'blocked') throw e;
      console.warn(`[gemini] ${e.message}`);
      // Плохой ключ не зависит от модели.
      if (e.code === 'auth') break;
    }
  }

  if (useBackup) {
    try {
      const left = Math.max(deadlineMs - (Date.now() - started), MIN_ATTEMPT_MS);
      const result = await groq.generate({ parts, system, schema, rawTranscript, apiKey: groqKey, timeoutMs: left, fetchImpl });
      console.warn(`[ai] Gemini не ответил, ответил Groq (${result.model})`);
      return { ...result, provider: 'groq' };
    } catch (e) {
      console.error(`[ai] Groq тоже не ответил: ${e.message}`);
    }
  }

  console.error(`[ai] все попытки не удались: ${lastError.message}`);
  throw lastError;
}

module.exports = { generate, getModels, thinkingConfigFor, describeError, AIError, DEFAULT_MODELS };
