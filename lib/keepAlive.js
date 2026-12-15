// lib/keepAlive.js — не даёт бесплатному web-сервису Render уснуть.
// Render останавливает процесс через 15 минут без входящих HTTP-запросов, а бот только
// сам ходит в Telegram, поэтому для Render он «молчит» и засыпает. Раз в 10 минут бот
// обращается к собственному публичному адресу: для Render это входящий запрос.
// Адрес Render задаёт сам (RENDER_EXTERNAL_URL). Нет переменной — это не Render, ничего не делаем.
function startKeepAlive({ url = process.env.RENDER_EXTERNAL_URL, everyMs = 10 * 60 * 1000, fetchImpl = fetch } = {}) {
  if (!url) return null;
  const timer = setInterval(async () => {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) console.warn(`[keepAlive] ${url} ответил ${res.status}`);
    } catch (e) {
      console.warn(`[keepAlive] ${url}: ${e.message}`);
    }
  }, everyMs);
  timer.unref();
  return timer;
}

module.exports = { startKeepAlive };
