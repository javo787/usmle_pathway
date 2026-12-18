// lib/snow.js — идёт ли снег в Душанбе и Хўжанде. Чистые функции плюс один запрос к Open-Meteo
// (бесплатно, без ключа). Для Центральной Азии это модельный прогноз, а не датчик, так что
// возможны ошибки в обе стороны.
const CITIES = [
  { name: 'Душанбе', lat: 38.5598, lon: 68.787 },
  { name: 'Хўжанд', lat: 40.2826, lon: 69.6222 },
];

// Коды погоды WMO: снег, снежные зёрна, снежные ливни.
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

// Снег в модели иногда мелькает на один проход. Засчитываем только заметный: код снега
// или не меньше 1 мм снега за последние 15 минут (поле snowfall в сантиметрах).
const MIN_SNOWFALL_CM = 0.1;

const SEND_FROM = 5; // не пишем людям глубокой ночью: с 5:00 до 23:00 по местному времени
const SEND_UNTIL = 23;

const DEFAULT_TEXT = 'Барф меборад! ❄️ Ман аввал хабар додам: зиёфат аз шумо! 😄';

function localParts(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', hour: 'numeric', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)])
  );
  return { year: parts.year, month: parts.month, hour: parts.hour };
}

/** Зима, к которой относится дата: октябрь–декабрь → год начала, январь–апрель → прошлый год. Летом null. */
function seasonKey(now, timeZone) {
  const { year, month } = localParts(now, timeZone);
  if (month >= 10) return String(year);
  if (month <= 4) return String(year - 1);
  return null;
}

const isDaytime = (now, timeZone) => {
  const { hour } = localParts(now, timeZone);
  return hour >= SEND_FROM && hour < SEND_UNTIL;
};

/** Ответ Open-Meteo для нескольких точек — массив в том же порядке, что и города. */
function parseWeather(json, cities = CITIES) {
  const list = Array.isArray(json) ? json : [json];
  return cities.map((city, i) => {
    const current = (list[i] && list[i].current) || {};
    const code = current.weather_code;
    return {
      city: city.name,
      code,
      temp: current.temperature_2m,
      snowing: SNOW_CODES.has(code) || current.snowfall >= MIN_SNOWFALL_CM,
    };
  });
}

async function fetchWeather({ fetchImpl = fetch, cities = CITIES, timeoutMs = 15000 } = {}) {
  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${cities.map((c) => c.lat).join(',')}&longitude=${cities.map((c) => c.lon).join(',')}` +
    '&current=temperature_2m,weather_code,snowfall';
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Open-Meteo ответил ${res.status}`);
  return parseWeather(await res.json(), cities);
}

const describe = (w) => `${w.city}${typeof w.temp === 'number' ? ` (${Math.round(w.temp)}°C)` : ''}`;

module.exports = { CITIES, SNOW_CODES, MIN_SNOWFALL_CM, DEFAULT_TEXT, SEND_FROM, SEND_UNTIL, seasonKey, isDaytime, parseWeather, fetchWeather, describe };
