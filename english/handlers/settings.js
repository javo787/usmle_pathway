// english/handlers/settings.js — /settings и кнопки напоминаний.
// st:* — настройки (вкл/выкл, сколько в день, пауза). nd:* — кнопки под самими напоминаниями.
const texts = require('../texts');
const { sendHtml, editHtml } = require('../send');
const { localDate } = require('../progress');

const DAY_MS = 24 * 60 * 60 * 1000;
const MUTE_DAYS = 3;
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

module.exports = (bot, ctx, guard) => {
  const { cfg, store } = ctx;

  // Что показываем. Если профиля ещё нет — настройки по умолчанию.
  function view(user, now) {
    const s = (user && user.settings) || {};
    const muted = !!(s.mutedUntil && new Date(s.mutedUntil) > now);
    return {
      nudges: s.nudges !== false,
      perDay: [1, 2, 3].includes(s.perDay) ? s.perDay : 2,
      muted,
      mutedDate: muted ? localDate(new Date(s.mutedUntil), cfg.timezone) : '',
    };
  }

  function keyboard(v) {
    return {
      inline_keyboard: [
        [
          {
            text: v.nudges ? texts.buttons.nudgesOff : texts.buttons.nudgesOn,
            callback_data: v.nudges ? 'st:off' : 'st:on',
          },
        ],
        [1, 2, 3].map((n) => ({ text: texts.buttons.perDay(n, v.perDay === n), callback_data: `st:n${n}` })),
        [
          v.muted
            ? { text: texts.buttons.unmute, callback_data: 'st:m0' }
            : { text: texts.buttons.mute3, callback_data: 'st:m3' },
        ],
      ],
    };
  }

  bot.onText(
    /^\/settings(?:@\w+)?\s*$/,
    guard.onlyAllowed(async (msg) => {
      const v = view(await store.getUser(String(msg.from.id)), new Date());
      await sendHtml(bot, msg.chat.id, texts.settings(v), { reply_markup: keyboard(v) });
    })
  );

  const muteUntil = (now) => new Date(now.getTime() + MUTE_DAYS * DAY_MS);

  ctx.callbacks.st = async ({ query, args, chatId, tgId }) => {
    const now = new Date();
    const patches = {
      on: { nudges: true },
      off: { nudges: false },
      n1: { perDay: 1 },
      n2: { perDay: 2 },
      n3: { perDay: 3 },
      m3: { mutedUntil: muteUntil(now) },
      m0: { mutedUntil: null },
    };
    if (!hasOwn(patches, args[0])) return;

    const user = await store.updateSettings(tgId, patches[args[0]]);
    const v = view(user, now);
    await editHtml(bot, chatId, query.message.message_id, texts.settings(v), { reply_markup: keyboard(v) });
  };

  ctx.callbacks.nd = async ({ args, chatId, tgId }) => {
    const now = new Date();
    if (args[0] === 'talk') {
      await sendHtml(bot, chatId, texts.talk(ctx.pickPrompt(tgId)));
    } else if (args[0] === 'snooze') {
      await store.snoozeToday(tgId, localDate(now, cfg.timezone));
      await bot.sendMessage(chatId, texts.snoozed);
    } else if (args[0] === 'mute3') {
      await store.updateSettings(tgId, { mutedUntil: muteUntil(now) });
      await bot.sendMessage(chatId, texts.muted3);
    }
  };
};
