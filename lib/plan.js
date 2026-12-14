// lib/plan.js — общий формат плана дня для бота и сайта.
// План лежит в двух видах: planning.scheduleTasks (список) и planning.schedule (текст "[ ] задача").

// Заголовки, которые сайт сам пишет над списком: это не задачи.
const HEADERS = ['Бугунги асосий вазифалар:', 'Кечадан қолган муҳим вазифалар:'];

function parseSchedule(schedule) {
  return String(schedule || '')
    .split('\n')
    .filter((line) => line.trim() && !HEADERS.includes(line.trim()))
    .map((line, i) => ({
      id: `task-${i}`,
      text: line.replace(/^\[[ x]\]\s*/, ''),
      done: line.startsWith('[x]'),
    }));
}

const serialize = (tasks) => tasks.map((t) => `[${t.done ? 'x' : ' '}] ${t.text}`).join('\n');

function getTasks(planning) {
  if (planning && planning.scheduleTasks) return planning.scheduleTasks;
  return parseSchedule(planning && planning.schedule);
}

const taskLabel = (t) => (t.time ? `${t.time} — ${t.text}` : t.text);

/** Дописывает задачи [{time,text}] в конец плана. source='bot' помечает добавленные из Telegram. */
function appendTasks(planning, items, { source = 'voice', now = Date.now() } = {}) {
  const tasks = [
    ...getTasks(planning),
    ...items.map((item, i) => ({
      id: `${source}-${now}-${i}`,
      text: taskLabel(item),
      done: false,
      ...(source === 'bot' ? { addedAt: now } : {}),
    })),
  ];
  return { scheduleTasks: tasks, schedule: serialize(tasks) };
}

/** Вчерашние планы «на завтра» → план нового дня. null, если переносить нечего. */
function carryOver(prevPlanning) {
  const items = ((prevPlanning && prevPlanning.tomorrowPlans) || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (!items.length) return null;
  return { ...appendTasks({}, items.map((text) => ({ text })), { source: 'carry' }), carried: true };
}

/** Кладёт задачи в свободные из пяти мест "на завтра"; что не поместилось — дописывает в конец. */
function fillTomorrow(current, items) {
  const plans = [...(current || [])];
  while (plans.length < 5) plans.push('');
  for (const item of items) {
    const free = plans.findIndex((p) => !String(p || '').trim());
    if (free >= 0) plans[free] = taskLabel(item);
    else plans.push(taskLabel(item));
  }
  return plans;
}

/**
 * Сайт сохраняет план целиком. Чтобы открытая вкладка не стёрла задачи, которые бот добавил
 * уже после её загрузки, возвращаем их на место.
 */
function keepBotTasks(stored, incoming, loadedAt) {
  if (!stored || !incoming || !loadedAt) return incoming;
  const have = new Set(getTasks(incoming).map((t) => t.id));
  const missed = (stored.scheduleTasks || []).filter((t) => t.addedAt > loadedAt && !have.has(t.id));

  let result = incoming;
  if (missed.length) {
    const tasks = [...getTasks(incoming), ...missed];
    result = { ...result, scheduleTasks: tasks, schedule: serialize(tasks) };
  }
  if (stored.tomorrowAddedAt > loadedAt) {
    result = { ...result, tomorrowPlans: stored.tomorrowPlans, tomorrowAddedAt: stored.tomorrowAddedAt };
  }
  return result;
}

module.exports = { parseSchedule, serialize, getTasks, appendTasks, fillTomorrow, keepBotTasks, taskLabel, carryOver };
