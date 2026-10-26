// english/ai/gemini.js — вызов Gemini со structured output.
// Клиент свой, не из ai/gemini.js основного бота: нужны systemInstruction и responseSchema на каждый запрос,
// и английский бот должен работать и отдельно (npm run english).
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { stripOrdering } = require('./schema');
const { AnalyzeError } = require('./errors');

const DEFAULT_TIMEOUT_MS = 45000;

// Возвращает async ({ systemInstruction, parts, schema, temperature }) => текст JSON.
// thinking выключен, как в ai/gemini.js основного бота: иначе токены рассуждения съедают
// maxOutputTokens и JSON приходит обрезанным.
function createJsonGenerator({ apiKey, model, timeoutMs = DEFAULT_TIMEOUT_MS, client } = {}) {
  if (!client && !apiKey) throw new AnalyzeError('no_key', 'GEMINI_API_KEY не задан');
  const genAI = client || new GoogleGenerativeAI(apiKey);
  const gm = genAI.getGenerativeModel({ model }, { timeout: timeoutMs });
  const thinkingOff = /flash/i.test(model || '');

  async function call({ systemInstruction, parts, schema, temperature }) {
    const generationConfig = {
      temperature,
      maxOutputTokens: 4096,
      responseMimeType: 'application/json',
      responseSchema: schema,
    };
    if (thinkingOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };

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

  return async function generateJson(request) {
    try {
      return await call(request);
    } catch (e) {
      // propertyOrdering необязателен: если API его не принял, повторяем без него
      const unsupported =
        e && e.status === 400 && /propertyOrdering|unknown name/i.test(String(e.message));
      if (!unsupported) throw e;
      return call({ ...request, schema: stripOrdering(request.schema) });
    }
  };
}

module.exports = { createJsonGenerator, AnalyzeError };
