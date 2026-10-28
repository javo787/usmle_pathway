// english/telegramFile.js — скачивание голосового из Telegram.
// Ссылка на файл содержит токен бота: её нельзя логировать и показывать в ошибках.
const axios = require('axios');

async function fetchAudio(bot, fileId, { maxBytes = 8 * 1024 * 1024, timeoutMs = 20000 } = {}) {
  const url = await bot.getFileLink(fileId);
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: timeoutMs,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
  });
  const buffer = Buffer.from(res.data);
  // Голосовые Telegram — OGG/Opus, Gemini принимает как audio/ogg
  return { base64: buffer.toString('base64'), mimeType: 'audio/ogg', bytes: buffer.length };
}

module.exports = { fetchAudio };
