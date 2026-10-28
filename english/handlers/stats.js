// english/handlers/stats.js — /progress: серия, XP, неделя, словарь, слабые места.
const texts = require('../texts');
const { sendHtml } = require('../send');
const { currentStreak, localDate } = require('../progress');

module.exports = (bot, ctx, guard) => {
  bot.onText(
    /^\/progress(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      const now = new Date();
      const summary = await ctx.store.progressSummary(String(msg.from.id), { now });
      const streak = currentStreak(summary.stats, localDate(now, ctx.cfg.timezone));
      await sendHtml(
        bot,
        msg.chat.id,
        texts.progress({
          ...summary.stats,
          streak,
          weekMessages: summary.weekMessages,
          vocab: summary.vocab,
          topMistakes: summary.topMistakes,
        })
      );
    })
  );
};
