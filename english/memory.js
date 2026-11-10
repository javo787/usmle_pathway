// english/memory.js — память о ней: что можно запомнить, чего нельзя, как не дублировать и когда спросить «как прошло?».
// Только чистые функции. Главный принцип: лучше забыть лишнее, чем запомнить личное.
// Первая линия защиты — промпт (ai/prompt.js), вторая — фильтр здесь: он намеренно широкий.
const { dayDiff } = require('./progress');

const FACT_KINDS = ['interest', 'plan', 'detail'];
const MAX_FACTS = 30; // сколько фактов хранить (старые вытесняются)
const MAX_PER_MESSAGE = 2;
const MAX_TEXT = 80;
const FOLLOW_UP_WINDOW_DAYS = 7; // «как прошло?» актуально неделю после события, дальше молча забываем
const MAX_FOLLOW_UP_AHEAD_DAYS = 60;

// Чувствительное не запоминаем: здоровье, настроение, религия, политика, отношения и семья, деньги, адреса и документы.
const SENSITIVE = [
  /\b(sick|ill|illness|disease|cancer|diabet\w*|pregnan\w*|surgery|hospital|doctor|medic\w*|pills?|therap\w*|depress\w*|anxi\w*|panic|mental|suicid\w*|self[- ]?harm|disorder|diet|dieting|weight|disabled|disabilit\w*)\b/i,
  /\b(sad|lonely|angry|upset|stress\w*|tired|cry\w*|scared|afraid|hate|worried|worry|unhappy|bored)\b/i, // настроение: только в PR-3 и только с согласием
  /\b(god|allah|pray\w*|mosque|church|islam\w*|muslim|christian\w*|religio\w*|ramadan|hijab|fasting|bible|quran|koran)\b/i,
  /\b(politic\w*|government|president|election\w*|vote|voting|protest\w*|war)\b/i,
  /\b(boyfriend|girlfriend|husband|wife|marri\w*|wedding|engag\w*|dating|crush|in love|sex\w*|gay|lesbian|divorc\w*|breakup|break up|broke up)\b/i,
  /\b(mother|father|mom|dad|parents?|brother|sister|family|abus\w*|violen\w*|fight\w*|argu\w*|conflict)\b/i,
  /\b(salary|debt|loan|poor|rich|money|income|paid|bank|credit|broke|afford)\b/i,
  /\b(address|lives? in|street|apartment|passport|password|phone number|id card|visa)\b/i,
];
const IDENTIFIER = /\d{5,}|@|https?:|www\./i; // номера, почта, ссылки

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function clip(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : text;
}

// Факты пишутся по-английски; если пришло что-то на другом языке, не запоминаем (проверить смысл не сможем)
function mostlyLatin(text) {
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const other = (text.match(/[^\x00-\x7F]/g) || []).length;
  return latin > 0 && latin / (latin + other) >= 0.8;
}

function isSensitiveFact(text) {
  const t = String(text || '');
  return !mostlyLatin(t) || IDENTIFIER.test(t) || SENSITIVE.some((re) => re.test(t));
}

// Один и тот же факт, сказанный по-разному: совпадение слов от 70% или одно целиком входит в другое
function isDuplicate(a, b) {
  const x = new Set(norm(a).split(' ').filter(Boolean));
  const y = new Set(norm(b).split(' ').filter(Boolean));
  if (!x.size || !y.size) return false;
  const common = [...x].filter((w) => y.has(w)).length;
  const union = x.size + y.size - common;
  const subset = common === Math.min(x.size, y.size) && Math.min(x.size, y.size) >= 2;
  return subset || common / union >= 0.7;
}

// Из новых фактов оставляет только те, которых ещё нет среди известных (строк или объектов с text)
function dedupeFacts(fresh, known = []) {
  const texts = known.map((k) => (typeof k === 'string' ? k : k.text));
  const out = [];
  for (const fact of fresh) {
    if (texts.some((t) => isDuplicate(fact.text, t))) continue;
    texts.push(fact.text);
    out.push(fact);
  }
  return out;
}

const validFollowUp = (date, today) =>
  typeof date === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) &&
  !!today &&
  dayDiff(today, date) >= 1 &&
  dayDiff(today, date) <= MAX_FOLLOW_UP_AHEAD_DAYS;

/**
 * Приводит факты из ответа модели к безопасной форме: [{ text, kind, followUpDate }].
 * known — уже известные факты (строки), today — её сегодняшняя дата 'YYYY-MM-DD'.
 * Дата «как прошло?» оставляется только у планов и только если она завтра или позже, но не дальше чем через 60 дней.
 */
function pickFacts(list, today, known = []) {
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    const text = clip(f && f.text, MAX_TEXT);
    if (text.length < 3 || isSensitiveFact(text)) continue;
    if ([...known, ...out.map((o) => o.text)].some((t) => isDuplicate(text, typeof t === 'string' ? t : t.text))) continue;

    const kind = FACT_KINDS.includes(f.kind) ? f.kind : 'detail';
    const followUpDate = kind === 'plan' && validFollowUp(f.follow_up_date, today) ? f.follow_up_date : '';
    out.push({ text, kind, followUpDate });
    if (out.length === MAX_PER_MESSAGE) break;
  }
  return out;
}

// Планы, о которых пора спросить: день после события наступил (не позже недели назад), ещё не спрашивали.
function followUpsDue(facts, today) {
  return (facts || [])
    .filter((f) => f.kind === 'plan' && f.followUpDate && !f.askedAt)
    .filter((f) => {
      const late = dayDiff(f.followUpDate, today);
      return late >= 0 && late <= FOLLOW_UP_WINDOW_DAYS;
    })
    .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
}

module.exports = {
  FACT_KINDS,
  MAX_FACTS,
  MAX_PER_MESSAGE,
  MAX_TEXT,
  FOLLOW_UP_WINDOW_DAYS,
  isSensitiveFact,
  isDuplicate,
  dedupeFacts,
  pickFacts,
  followUpsDue,
};
