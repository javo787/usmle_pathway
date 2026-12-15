// /snow — что видит бот сейчас; /snowtext <текст> — что юзербот напишет первым при снеге.
const { safeSend, isAllowed } = require('../../utils/telegram');
const { CONFIG } = require('../../config');
const snow = require('../../lib/snow');
const alert = require('../../cron/snowAlert');

const plain = { parse_mode: undefined };

module.exports = (bot) => {
  bot.onText(/^\/snow(?:@\w+)?$/, async (msg) => {
    const tgId = String(msg.from.id);
    if (!isAllowed(tgId, CONFIG.userMap)) return;
    try {
      const contacts = alert.parseContacts(process.env.SNOW_CONTACTS);
      const state = await alert.getSeasonState();
      const key = snow.seasonKey(new Date(), CONFIG.timezone);
      const sent = state && key !== null && state.season === key;
      let weather;
      try {
        weather = (await snow.fetchWeather()).map((w) => `${snow.describe(w)}: ${w.snowing ? '❄️ барф ёғяпти' : 'барф йўқ'}`).join('\n');
      } catch (e) {
        weather = `погода недоступна: ${e.message}`;
      }
      await safeSend(bot, tgId,
        `❄️ Биринчи барф хабари\n\n${weather}\n\n` +
        `Олувчилар: ${contacts.length ? contacts.join(', ') : 'йўқ (Render’да SNOW_CONTACTS қўшинг)'}\n` +
        `Бу қиш: ${key === null ? 'мавсум эмас' : sent ? 'юборилган ✅' : 'ҳали юборилмаган'}\n\n` +
        `Матн:\n${await alert.getMessageText()}\n\n` +
        `Матнни ўзгартириш: /snowtext <матн>\nСтандарт матн: /snowtext reset`,
        plain);
    } catch (e) {
      console.error('[snow] /snow:', e.message);
      await safeSend(bot, tgId, 'Хатолик юз берди.', plain);
    }
  });

  bot.onText(/^\/snowtext(?:@\w+)?(?:\s+([\s\S]+))?$/, async (msg, match) => {
    const tgId = String(msg.from.id);
    if (!isAllowed(tgId, CONFIG.userMap)) return;
    try {
      const text = (match[1] || '').trim();
      if (!text) {
        return await safeSend(bot, tgId, `Жорий матн:\n${await alert.getMessageText()}\n\nЎзгартириш: /snowtext <матн>`, plain);
      }
      if (text.toLowerCase() === 'reset') {
        await alert.setMessageText(null);
        return await safeSend(bot, tgId, `Стандарт матн қайтарилди:\n${snow.DEFAULT_TEXT}`, plain);
      }
      if (text.length > alert.MAX_TEXT) {
        return await safeSend(bot, tgId, `Матн жуда узун (${text.length}). Энг кўпи ${alert.MAX_TEXT} белги.`, plain);
      }
      await alert.setMessageText(text);
      await safeSend(bot, tgId, `✅ Сақланди. Барф ёққанда шу матн юборилади:\n\n${text}`, plain);
    } catch (e) {
      console.error('[snow] /snowtext:', e.message);
      await safeSend(bot, tgId, 'Хатолик юз берди.', plain);
    }
  });
};
