// english/scheduler.js — планировщик напоминаний. Каждую минуту смотрит, кому пора что-то отправить.
// Решения принимает nudges.js; здесь только обход людей, отправка и учёт отправленного.
const cron = require('node-cron');
const texts = require('./texts');
const { sendHtml } = require('./send');
const { currentStreak } = require('./progress');
const { followUpsDue } = require('./memory');
const { planNudge, pickType, planWeekly, pickTemplate, buildNudge, nextNudgeState } = require('./nudges');

// Telegram отвечает так, когда человек закрыл бота или удалил аккаунт: дальше писать бессмысленно.
const BLOCKED = /\b403\b|blocked by the user|user is deactivated|chat not found/i;

async function sendWeekly({ bot, ctx, tgId, plan, now }) {
  const { store } = ctx;
  // Отметка до отправки: лучше пропустить отчёт, чем прислать дважды
  await store.markWeekly(tgId, plan.date);
  const summary = await store.progressSummary(tgId, { now });
  const streak = currentStreak(summary.stats, plan.date);
  const text = texts.progress(
    {
      ...summary.stats,
      streak,
      weekMessages: summary.weekMessages,
      vocab: summary.vocab,
      topMistakes: summary.topMistakes,
    },
    { weekly: true }
  );
  await sendHtml(bot, tgId, text);
  console.log(`[english] weekly tg=${tgId}`);
}

async function sendNudge({ bot, ctx, user, tgId, plan, now, rnd }) {
  const { store } = ctx;
  const streak = currentStreak(user.stats, plan.date);
  const dueCount = await store.countDue(tgId, now);

  const due = followUpsDue(user.facts, plan.date)[0];
  const followUp = due ? { id: String(due._id), text: due.text } : null;

  let type = pickType(plan, { dueCount, streak, followUp });
  const card = type === 'review' ? (await store.dueWords(tgId, now, 1))[0] : null;
  if (type === 'review' && !card) type = 'talk'; // слово успели повторить: вместо него вопрос

  const key = pickTemplate(type, user.nudge && user.nudge.lastTemplate, rnd);
  // Отметка до отправки: при сбое между двумя шагами лучше пропустить напоминание, чем прислать дважды
  await store.markNudged(tgId, nextNudgeState(user, plan, type, key, now));
  if (type === 'followup') await store.markFactAsked(tgId, followUp.id, now);

  const prompt = type === 'talk' ? ctx.pickPrompt(tgId) : null;
  const message = buildNudge({ type, key, streak, card, prompt, fact: followUp && followUp.text });
  await sendHtml(bot, tgId, message.text, { reply_markup: message.markup });
  console.log(`[english] ping tg=${tgId} type=${type} slot=${plan.slot}`);
}

async function processUser({ bot, ctx, user, now, rnd }) {
  const { cfg, store } = ctx;
  const tgId = String(user.tgId);
  if (!cfg.allowedIds.has(tgId)) return; // доступ отозван: не пишем

  try {
    const weekly = planWeekly({ user, now, tz: cfg.timezone });
    if (weekly) {
      await sendWeekly({ bot, ctx, tgId, plan: weekly, now });
      return;
    }
    const plan = planNudge({ user, now, tz: cfg.timezone });
    if (plan) await sendNudge({ bot, ctx, user, tgId, plan, now, rnd });
  } catch (e) {
    if (!BLOCKED.test(String((e && e.message) || ''))) throw e;
    console.warn(`[english] tg=${tgId} закрыл бота, напоминания отключены`);
    await store.updateSettings(tgId, { nudges: false }).catch(() => {});
  }
}

// Один проход по всем, кому напоминания включены. Сбой на одном человеке не мешает остальным.
async function runTick({ bot, ctx, now = new Date(), rnd = Math.random }) {
  const users = await ctx.store.listNudgeUsers();
  for (const user of users) {
    try {
      await processUser({ bot, ctx, user, now, rnd });
    } catch (e) {
      console.warn(`[english] напоминание tg=${user.tgId} не отправлено: ${e.message}`);
    }
  }
}

/**
 * Запускает проход каждую минуту. Проходы не накладываются друг на друга.
 * opts (для тестов): schedule(expr, fn), now(), rnd. Возвращает { task, tick }.
 */
function startScheduler(bot, ctx, opts = {}) {
  const schedule = opts.schedule || ((expression, fn) => cron.schedule(expression, fn));
  const clock = opts.now || (() => new Date());
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runTick({ bot, ctx, now: clock(), rnd: opts.rnd });
    } catch (e) {
      console.error('[english] сбой прохода напоминаний:', e.message);
    } finally {
      running = false;
    }
  };

  const task = schedule('* * * * *', tick);
  return { task, tick };
}

module.exports = { startScheduler, runTick, processUser };
