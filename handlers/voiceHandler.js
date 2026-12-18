// handlers/voiceHandler.js — голосовые в основном боте.
// Показываем, что именно расслышали, отвечаем по делу; план дня можно сохранить кнопкой,
// ответ на ежечасный вопрос записывается как обычный текстовый.
const axios = require('axios');
const mongoose = require('mongoose');
const { CONFIG } = require('../config');
const { isAllowed, getMasterEmail, splitIntoChunks } = require('../utils/telegram');
const { getOrCreateLog } = require('../utils/dbHelpers');
const { getToday, getTashkentTime } = require('../utils/dates');
const { analyzeVoice } = require('../ai/voice');
const { describeError } = require('../ai/core');
const { getTasks, taskLabel, appendTasks, fillTomorrow } = require('../lib/plan');
const { checkIn } = require('../utils/checkin');
const { redact, setState } = require('../lib/syslog');

const MAX_VOICE_SEC = 300;
const PENDING = 'pending_plans';

async function downloadVoice(bot, fileId) {
  // Ссылка содержит токен бота — не логировать.
  const url = await bot.getFileLink(fileId);
  const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000, maxContentLength: 8 * 1024 * 1024 });
  return Buffer.from(data).toString('base64');
}

function dayContext(log) {
  const tasks = getTasks(log && log.toObject().planning);
  const plan = tasks.length ? tasks.map((t) => `${t.done ? '✅' : '▫️'} ${t.text}`).join('\n') : 'плана ещё нет';
  return `Сейчас ${getToday()} ${getTashkentTime()}.\nПлан на сегодня:\n${plan}`;
}

async function offerPlan(bot, chatId, masterEmail, result) {
  const { insertedId } = await mongoose.connection.db.collection(PENDING).insertOne({
    masterEmail,
    date: getToday(),
    planDay: result.planDay,
    tasks: result.tasks,
    createdAt: new Date(),
  });
  const title = result.planDay === 'tomorrow' ? '📋 Эртанги режа' : '📋 Бугунги режа';
  const list = result.tasks.map((t, i) => `${i + 1}. ${taskLabel(t)}`).join('\n');
  await bot.sendMessage(chatId, `${title}:\n${list}\n\nСайтдаги режага қўшайми?`, {
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ Қўшиш', callback_data: `vplan_ok_${insertedId}` },
        { text: '❌ Керак эмас', callback_data: `vplan_no_${insertedId}` },
      ]],
    },
  });
}

/** Нажатие кнопки под распознанным планом. */
async function handlePlanCallback(bot, query, masterEmail) {
  const [, action, id] = query.data.split('_');
  const edit = (text) =>
    bot.editMessageText(text, { chat_id: query.message.chat.id, message_id: query.message.message_id });

  // findOneAndDelete: двойное нажатие не добавит задачи дважды.
  const pending = await mongoose.connection.db
    .collection(PENDING)
    .findOneAndDelete({ _id: new mongoose.Types.ObjectId(id), masterEmail });
  if (!pending) return bot.answerCallbackQuery(query.id, { text: 'Бу режа аллақачон кўриб чиқилган.' });

  if (action !== 'ok') {
    await bot.answerCallbackQuery(query.id);
    return edit('❌ Режа сақланмади.');
  }
  if (pending.date !== getToday()) {
    await bot.answerCallbackQuery(query.id);
    return edit('⏳ Бу режа эскирган (кун алмашди). Овозли хабарни қайта юборинг.');
  }

  const log = await getOrCreateLog(masterEmail);
  const planning = log.toObject().planning || {};
  const now = Date.now();
  if (pending.planDay === 'tomorrow') {
    log.set('planning.tomorrowPlans', fillTomorrow(planning.tomorrowPlans, pending.tasks));
    log.set('planning.tomorrowAddedAt', now);
  } else {
    const next = appendTasks(planning, pending.tasks, { source: 'bot', now });
    log.set('planning.scheduleTasks', next.scheduleTasks);
    log.set('planning.schedule', next.schedule);
  }
  const { text: seriesText } = await checkIn(masterEmail, log); // сохраняет и план, и отметку

  await bot.answerCallbackQuery(query.id, { text: '✅ Сақланди' });
  const day = pending.planDay === 'tomorrow' ? 'Эртанги режага' : 'Режага';
  return edit(
    [
      `✅ ${day} қўшилди:\n${pending.tasks.map((t) => `• ${taskLabel(t)}`).join('\n')}`,
      seriesText,
      'Сайт очиқ бўлса, саҳифани янгиланг.',
    ].filter(Boolean).join('\n\n')
  );
}

// ИИ перегружен или нет связи — это чаще всего на минуту-две. Голосовое не теряем:
// сохраняем и сами повторяем (через 1, 3 и 8 минут). Ошибки настройки (ключ, модель) не повторяем.
const RETRYABLE = new Set(['unavailable', 'network', 'quota', 'empty']);
const DEFAULT_RETRY_DELAYS_MS = [60 * 1000, 3 * 60 * 1000, 8 * 60 * 1000];
const MAX_WAITING = 5; // сколько голосовых одновременно ждёт повтора
let waiting = 0;

function setupVoiceHandler(bot, { retryDelaysMs = DEFAULT_RETRY_DELAYS_MS } = {}) {
  /** Один заход обработки. ctx: { attempt, loading, questionHour }. */
  async function run(msg, ctx) {
    const tgId = String(msg.from.id);
    const chatId = msg.chat.id;
    let loading = ctx.loading;
    const edit = (text) => bot.editMessageText(text, { chat_id: chatId, message_id: loading.message_id });

    try {
      if (loading) await edit('🎙️ Қайта уриняпман...').catch(() => {});
      else loading = ctx.loading = await bot.sendMessage(chatId, '🎙️ Эшитяпман...');
      const finish = async (text) => {
        // Без Markdown: в расшифровке могут быть символы, ломающие разметку.
        const [first, ...rest] = splitIntoChunks(text, 4000);
        await edit(first);
        for (const chunk of rest) await bot.sendMessage(chatId, chunk);
      };

      if (msg.voice.duration > MAX_VOICE_SEC) {
        return await finish(`⚠️ Овоз жуда узун. ${MAX_VOICE_SEC / 60} дақиқагача юборинг.`);
      }

      const masterEmail = getMasterEmail(tgId, CONFIG.userMap);
      // База недоступна — всё равно отвечаем на голосовое.
      let log = null;
      try {
        log = await getOrCreateLog(masterEmail);
      } catch (e) {
        console.error('[voice] DB error:', e.message);
      }

      // На какой часовой вопрос отвечает это голосовое — запоминаем в момент получения,
      // чтобы повтор через несколько минут не записал ответ на следующий вопрос.
      if (ctx.questionHour === undefined) {
        ctx.questionHour = log && log.questionPending && log.currentQuestionHour != null ? log.currentQuestionHour : null;
      }

      const audio = await downloadVoice(bot, msg.voice.file_id);
      const result = await analyzeVoice({
        audio,
        mimeType: msg.voice.mime_type || 'audio/ogg',
        context: log ? dayContext(log) : '',
      });
      setState({ lastVoiceOkAt: new Date(), lastVoiceModel: `${result.provider}: ${result.model}` });

      if (result.intent === 'unclear') {
        return await finish('🤷 Овозни тушунмадим. Шовқинсиз жойда, яқинроқдан яна бир бор айтинг.');
      }

      let footer = '';
      // Вопрос не считается ответом на ежечасный опрос: он остаётся ждать.
      if (log && ctx.questionHour !== null && result.intent !== 'question') {
        const hour = ctx.questionHour;
        if (!log.hourlyResponses.some((r) => r.hour === hour)) {
          log.hourlyResponses.push({
            time: `${String(hour).padStart(2, '0')}:00`,
            hour,
            text: result.transcript,
            aiReaction: result.reply,
            savedAt: new Date(),
          });
          footer = `\n\n✅ Соатлик жавоб сақланди (${String(hour).padStart(2, '0')}:00)`;
        }
        if (log.currentQuestionHour === hour) {
          log.questionPending = false;
          log.currentQuestionHour = null;
        }
        await log.save();
      }

      if (ctx.attempt > 0) footer += '\n\n⏱️ ИИ банд эди, шунинг учун жавоб кечикди.';
      if (result.provider === 'groq') footer += '\n\n⚙️ Захира ИИ (Groq) жавоб берди: ўзбек ва тожик тилида хато кўпроқ бўлиши мумкин.';
      await finish(`📝 Эшитганим:\n${result.transcript}\n\n🤖 ${result.reply}${footer}`);
      if (result.intent === 'plan' && result.tasks.length && log) await offerPlan(bot, chatId, masterEmail, result);
    } catch (e) {
      console.error('[voice] error:', e.code || '', e.message);
      setState({ lastVoiceErrorAt: new Date(), lastVoiceError: redact(e.message) });
      const reason = e.name === 'AIError' ? describeError(e) : 'Хато юз берди. Тафсилоти: Созлама → Тизим текшируви.';

      const delay = retryDelaysMs[ctx.attempt];
      if (e.name === 'AIError' && RETRYABLE.has(e.code) && delay !== undefined && waiting < MAX_WAITING && loading) {
        waiting += 1;
        const minutes = Math.max(1, Math.round(delay / 60000));
        await edit(`⏳ ${reason}\n\nОвозни сақладим: ${minutes} дақиқадан кейин ўзим қайта уриниб кўраман. Ҳеч нарса қилмасангиз ҳам бўлади.`).catch(() => {});
        const timer = setTimeout(() => {
          waiting -= 1;
          run(msg, { ...ctx, attempt: ctx.attempt + 1, loading }).catch((err) => console.error('[voice] retry:', err.message));
        }, delay);
        if (timer.unref) timer.unref();
        return;
      }

      const text = `⚠️ ${reason}${ctx.attempt > 0 ? '\n\nОвозни қайта юборинг.' : ''}`;
      if (loading) await edit(text).catch(() => {});
      else await bot.sendMessage(chatId, text).catch(() => {});
    }
  }

  bot.on('voice', async (msg) => {
    if (!isAllowed(String(msg.from.id), CONFIG.userMap)) return;
    await run(msg, { attempt: 0 });
  });
}

module.exports = setupVoiceHandler;
module.exports.handlePlanCallback = handlePlanCallback;
