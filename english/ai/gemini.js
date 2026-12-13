// english/ai/gemini.js — вызов Gemini со structured output.
// Клиент свой, не из ai/gemini.js основного бота: нужны systemInstruction и responseSchema на каждый запрос,
// и английский бот должен работать и отдельно (npm run english).
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { stripOrdering, describeSchema } = require('./schema');
const { AnalyzeError } = require('./errors');
const { thinkingConfigFor } = require('../../ai/core');

const DEFAULT_TIMEOUT_MS = 45000;

// 400 из-за схемы (а не из-за аудио или самого запроса): неизвестное поле, слишком сложная схема.
const isSchemaRejection = (e) =>
  !!e && e.status === 400 && /schema|propertyOrdering|unknown name/i.test(String(e.message));

// Возвращает async ({ systemInstruction, parts, schema, temperature }) => текст JSON.
// thinking сведён к минимуму, как в ai/core.js: иначе токены рассуждения съедают
// maxOutputTokens и JSON приходит обрезанным.
function createJsonGenerator({ apiKey, model, timeoutMs = DEFAULT_TIMEOUT_MS, client } = {}) {
  if (!client && !apiKey) throw new AnalyzeError('no_key', 'GEMINI_API_KEY не задан');
  const genAI = client || new GoogleGenerativeAI(apiKey);
  const gm = genAI.getGenerativeModel({ model }, { timeout: timeoutMs });
  // Для 2.5 pro thinkingConfigFor вернёт undefined — настройку не трогаем.
  const thinking = thinkingConfigFor(model || '');

  async function call({ systemInstruction, parts, schema, temperature }) {
    const generationConfig = { temperature, maxOutputTokens: 8192, responseMimeType: 'application/json' };
    if (schema) generationConfig.responseSchema = schema;
    if (thinking) generationConfig.thinkingConfig = thinking;

    const result = await gm.generateContent({
      systemInstruction,
      contents: [{ role: 'user', parts }],
      generationConfig,
    });
    const response = result.response;

    const blocked = response.promptFeedback && response.promptFeedback.blockReason;
    if (blocked) throw new AnalyzeError('blocked', `prompt blocked: ${blocked}`);

    const candidate = response.candidates && response.candidates[0];
    const reason = candidate && candidate.finishReason;
    if (reason && reason !== 'STOP') {
      throw new AnalyzeError(reason === 'MAX_TOKENS' ? 'truncated' : 'blocked', `finishReason=${reason}`);
    }
    return response.text();
  }

  // Режимы по убыванию строгости. Если API отклонил схему, спускаемся на ступень ниже и запоминаем:
  // дальше каждый запрос идёт сразу в рабочем режиме, без лишних неудачных попыток.
  const modes = [
    (r) => r, // полная схема с порядком полей
    (r) => ({ ...r, schema: stripOrdering(r.schema) }), // без propertyOrdering
    (r) => ({ ...r, schema: null, systemInstruction: `${r.systemInstruction}\n\n${describeSchema(r.schema)}` }), // схема текстом
  ];
  let mode = 0;

  async function generateJson(request) {
    for (;;) {
      try {
        return await call(modes[mode](request));
      } catch (e) {
        if (mode >= modes.length - 1 || !isSchemaRejection(e)) throw e;
        mode += 1;
        console.warn(`[english] API отклонил схему ответа, перехожу на упрощённый режим ${mode}`);
      }
    }
  }
  // 0 — полная схема, 1 — без propertyOrdering, 2 — схема текстом (для диагностики: npm run english:doctor)
  generateJson.getMode = () => mode;
  return generateJson;
}

module.exports = { createJsonGenerator, isSchemaRejection, AnalyzeError };
