// english/handlers/guard.js — доступ только для своих и только в личных чатах.
const texts = require('../texts');

const REFUSAL_COOLDOWN_MS = 60 * 1000; // чужому отвечаем не чаще раза в минуту
const MAX_TRACKED_STRANGERS = 500;

function createGuard(bot, ctx) {
  const lastRefusal = new Map(); // tgId -> время последнего отказа

  const isAllowed = (tgId) => ctx.cfg.allowedIds.has(String(tgId));
  const isPrivate = (msg) => !!(msg && msg.from && msg.chat && msg.chat.type === 'private');

  async function refuse(msg) {
    const id = String(msg.from.id);
    const now = Date.now();
    if (now - (lastRefusal.get(id) || 0) < REFUSAL_COOLDOWN_MS) return;
    if (lastRefusal.size >= MAX_TRACKED_STRANGERS) lastRefusal.clear();
    lastRefusal.set(id, now);
    console.log(`[english] отказ чужому tgId=${id}`);
    try {
      await bot.sendMessage(msg.chat.id, texts.refusal);
    } catch (e) {
      console.warn('[english] не удалось отправить отказ:', e.message);
    }
  }

  // Оборачивает обработчик: чужим — отказ, своим — handler(msg, ...rest).
  function onlyAllowed(handler) {
    return async (msg, ...rest) => {
      if (!isPrivate(msg)) return;
      if (!isAllowed(msg.from.id)) return refuse(msg);
      try {
        await handler(msg, ...rest);
      } catch (e) {
        console.error('[english] ошибка обработчика:', e.message);
        try {
          await bot.sendMessage(msg.chat.id, texts.error);
        } catch (_) {
          // отправить не вышло — молча идём дальше
        }
      }
    };
  }

  return { isAllowed, isPrivate, onlyAllowed };
}

module.exports = createGuard;
