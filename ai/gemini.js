// ai/gemini.js — текстовые запросы основного бота. Модели, повторы и ошибки — в ai/core.js.
const { generate } = require('./core');

function createGemini(apiKey) {
  async function callGemini(prompt) {
    const { text } = await generate({ apiKey, parts: [{ text: prompt }] });
    return text;
  }

  return { callGemini };
}

module.exports = createGemini;
