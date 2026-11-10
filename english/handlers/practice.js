// english/handlers/practice.js — общий сценарий разбора для голосовых и текста.
const texts = require('../texts');
const { buildMessages } = require('../render');
const { sendHtml } = require('../send');
const { localDate, xpFor, countsAsPractice } = require('../progress');

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;

// Сбой хранилища не должен ломать разбор: пишем в лог и идём дальше.
async function soft(fn, fallback) {
  try {
    return await fn();
  } catch (e) {
    console.warn('[english] хранилище недоступно:', e.message);
    return fallback;
  }
}

function createPractice(bot, ctx) {
  const { cfg, store } = ctx;
  const inFlight = new Set(); // одно сообщение на человека за раз

  async function deliver(chatId, analysis, entryId, progress) {
    for (const m of buildMessages(analysis, entryId, progress)) {
      const extra = m.markup ? { reply_markup: m.markup } : {};
      if (m.html) await sendHtml(bot, chatId, m.text, extra);
      else await bot.sendMessage(chatId, m.text, extra);
    }
  }

  async function underLimit(chatId, tgId) {
    const used = await soft(() => store.countSince(tgId, new Date(Date.now() - DAY_MS)), 0);
    if (used < cfg.dailyLimit) return true;
    await bot.sendMessage(chatId, texts.dailyLimit);
    return false;
  }

  // Проверка входных данных: возвращает текст отказа или null.
  function rejection(msg, kind) {
    if (kind === 'voice') {
      const v = msg.voice || {};
      if (!(v.duration >= 1)) return texts.tooShort;
      if (v.duration > cfg.maxVoiceSec || (v.file_size && v.file_size > MAX_AUDIO_BYTES)) {
        return texts.tooLong(cfg.maxVoiceSec);
      }
      return null;
    }
    return String(msg.text || '').length > MAX_TEXT_CHARS ? texts.tooLongText : null;
  }

  async function run(msg, kind) {
    const chatId = msg.chat.id;
    const tgId = String(msg.from.id);

    const reason = rejection(msg, kind);
    if (reason) {
      await bot.sendMessage(chatId, reason);
      return;
    }
    if (inFlight.has(tgId)) {
      await bot.sendMessage(chatId, texts.busy);
      return;
    }

    inFlight.add(tgId);
    const ping = () => Promise.resolve(bot.sendChatAction(chatId, 'typing')).catch(() => {});
    ping();
    const typing = setInterval(ping, 4000);
    const started = Date.now();

    try {
      if (!(await underLimit(chatId, tgId))) return;

      const audio = kind === 'voice' ? await ctx.fetchAudio(bot, msg.voice.file_id) : null;
      const history = await soft(() => store.recentContext(tgId, 4), []);
      const facts = await soft(() => store.recentFacts(tgId, 8), []);
      const { analysis, meta } = await ctx.analyze({
        kind,
        text: msg.text,
        audio,
        history,
        facts,
        today: localDate(new Date(), cfg.timezone),
        level: cfg.level,
      });
      const entryId = await soft(
        () =>
          store.saveAnalysis({
            tgId,
            kind,
            analysis,
            durationSec: kind === 'voice' ? msg.voice.duration : 0,
          }),
        null
      );

      // Новые факты о ней (хобби, планы): без чувствительного, она видит и удаляет их через /memory
      if (analysis.facts && analysis.facts.length) await soft(() => store.addFacts(tgId, analysis.facts), 0);

      // Серия и XP: только за настоящую практику (не за тишину и неразборчивое)
      const progress = countsAsPractice(analysis)
        ? await soft(
            () =>
              store.recordPractice(tgId, {
                xp: xpFor({ kind, analysis }),
                today: localDate(new Date(), cfg.timezone),
              }),
            null
          )
        : null;

      await deliver(chatId, analysis, entryId, progress);
      console.log(
        `[english] ${kind} ok tg=${tgId} status=${analysis.status} mistakes=${analysis.mistakes.length} ` +
          `vocab=${analysis.vocab.length} attempts=${meta.attempts} ${Date.now() - started}ms`
      );
    } catch (e) {
      console.error(`[english] ${kind} fail tg=${tgId} code=${e.code || '-'} msg=${e.message}`);
      const text = e.code === 'blocked' ? texts.blocked : texts.analyzeFailed;
      await bot.sendMessage(chatId, text).catch(() => {});
    } finally {
      clearInterval(typing);
      inFlight.delete(tgId);
    }
  }

  return { run };
}

module.exports = createPractice;
