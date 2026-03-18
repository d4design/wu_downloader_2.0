/**
 * Weather Underground PWS Scraper
 * Fetches 5-minute interval table data from the dashboard and outputs CSV.
 * Usage: node scraper.js <stationId> <startDate> <endDate> [--units=english|metric] [--resolution=original|15|30|60] [--output=file.csv]
 * Example: node scraper.js IGOLDC915 2026-03-01 2026-03-11
 */

const puppeteer = require('puppeteer');

const BASE_URL = 'https://www.wunderground.com/dashboard/pws';
const DELAY_MS = 2000; // Be polite between page/date changes

// Direct URL for 5-min daily table (no date picker needed)
function tableUrl(stationId, dateStr) {
  return `${BASE_URL}/${stationId}/table/${dateStr}/${dateStr}/daily`;
}

function parseArgs() {
  const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const opts = {};
  process.argv.slice(2).forEach(a => {
    if (a.startsWith('--units=')) opts.units = a.split('=')[1];
    if (a.startsWith('--resolution=')) opts.resolution = a.split('=')[1];
    if (a.startsWith('--output=')) opts.output = a.split('=')[1];
  });
  const stationId = args[0];
  const startDate = args[1];
  const endDate = args[2];
  if (!stationId || !startDate || !endDate) {
    console.error('Usage: node scraper.js <stationId> <startDate YYYY-MM-DD> <endDate YYYY-MM-DD> [--units=english|metric] [--output=file.csv]');
    process.exit(1);
  }
  return { stationId, startDate, endDate, ...opts };
}

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { year: y, month: m, day: d };
}

function* dateRange(start, end) {
  const startD = new Date(start.year, start.month - 1, start.day);
  const endD = new Date(end.year, end.month - 1, end.day);
  for (let d = new Date(startD); d <= endD; d.setDate(d.getDate() + 1)) {
    yield {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate()
    };
  }
}

function stripUnits(value) {
  if (value == null || value === '' || value === '--' || value === 'N/A') return '';
  let s = String(value).trim();
  // Remove degree symbol (°) - WU uses it for humidity and other columns
  s = s.replace(/\s*°\s*/g, '').replace(/°/g, '');
  // Remove trailing unit suffixes
  s = s
    .replace(/\s*°[FfCc]\s*$/i, '')
    .replace(/\s*mph\s*$/i, '')
    .replace(/\s*km\/h\s*$/i, '')
    .replace(/\s*°?in\s*$/i, '')
    .replace(/\s*mm\s*$/i, '')
    .replace(/\s*%\s*$/, '')
    .replace(/\s*mb\s*$/i, '')
    .replace(/\s*inHg\s*$/i, '')
    .trim();
  return s === '' || s === '°' ? '' : s;
}

async function scrapeDate(page, stationId, dateStr, units, setUnitsOnPage) {
  const url = tableUrl(stationId, dateStr);
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  await new Promise(r => setTimeout(r, 1500));

  // When metric requested, use the page's gear/settings to switch to Celsius (only on first page load; WU may persist)
  if (setUnitsOnPage && units === 'metric') {
    try {
      const gearClicked = await page.evaluate(() => {
        const gear = document.querySelector('button[aria-label="Settings"], button[aria-label="settings"], [class*="settings"] button, [class*="gear"], button svg[class*="settings"], [data-testid="settings"], button[title*="ettings"]');
        if (gear) { gear.click(); return true; }
        const buttons = Array.from(document.querySelectorAll('button, a, [role="button"]'));
        const gearBtn = buttons.find(el => /settings|gear|preference|unit/i.test(el.getAttribute('aria-label') || '') || (el.querySelector('svg') && el.textContent.trim().length < 3));
        if (gearBtn) { gearBtn.click(); return true; }
        return false;
      });
      if (gearClicked) {
        await new Promise(r => setTimeout(r, 600));
        const switched = await page.evaluate(() => {
          const all = Array.from(document.querySelectorAll('button, a, [role="button"], [role="menuitem"], label, span, div'));
          const celsius = all.find(el => /celsius|°c|metric/i.test(el.textContent || ''));
          if (celsius) { celsius.click(); return true; }
          const toggle = document.querySelector('input[type="checkbox"]');
          if (toggle && /celsius|metric/i.test((toggle.closest('label') || toggle.parentElement || {}).textContent || '')) { toggle.click(); return true; }
          return false;
        });
        if (switched) await new Promise(r => setTimeout(r, 1200));
      }
    } catch (_) { /* ignore; scrape in default units */ }
  }

  const tableData = await page.evaluate((dateStr) => {
    const result = { headers: [], rows: [], date: dateStr };
    const container = document.querySelector('lib-history-table');
    if (!container) {
      const tables = document.querySelectorAll('table');
      for (const table of tables) {
        const headerCells = table.querySelectorAll('thead th, thead td, tr:first-child th, tr:first-child td');
        const headers = Array.from(headerCells).map(c => c.textContent.trim());
        const dataRows = table.querySelectorAll('tbody tr, tr:not(:first-child)');
        const rows = [];
        dataRows.forEach(tr => {
          const cells = tr.querySelectorAll('td, th');
          if (cells.length) rows.push(Array.from(cells).map(c => c.textContent.trim()));
        });
        if (headers.length && rows.length > 0) {
          result.headers = headers;
          result.rows = rows;
          return result;
        }
      }
      return result;
    }
    const tbodies = container.querySelectorAll('tbody');
    const timeTbody = tbodies[0];
    const dataTbody = tbodies[1];
    if (!timeTbody || !dataTbody) return result;
    const times = Array.from(timeTbody.querySelectorAll('tr')).map(tr => tr.textContent.trim());
    const valueSpans = dataTbody.querySelectorAll('span.wu-value, span.wu-value-to, span.wu-unit-no-value');
    const rawValues = Array.from(valueSpans).map(s => s.textContent.trim());
    const columns = ['Temperature', 'Dew Point', 'Humidity', 'Wind Speed', 'Wind Gust', 'Pressure', 'Precip. Rate', 'Precip. Accum.'];
    const numCols = columns.length;
    if (rawValues.length === 0) return result;
    result.headers = ['Time'].concat(columns);
    const numRows = Math.ceil(rawValues.length / numCols);
    for (let r = 0; r < numRows && r < times.length; r++) {
      const row = [times[r] || ''];
      for (let c = 0; c < numCols; c++) {
        const idx = r * numCols + c;
        row.push(rawValues[idx] !== undefined ? rawValues[idx] : '');
      }
      result.rows.push(row);
    }
    return result;
  }, dateStr);

  return tableData;
}

function buildCsvHeaderWithUnits(headers, units) {
  const isMetric = units === 'metric';
  const unitMap = isMetric
    ? [
        ['time', 'Time'],
        ['temperature', 'Temperature (°C)'],
        ['temp', 'Temperature (°C)'],
        ['dew', 'Dew Point (°C)'],
        ['point', 'Dew Point (°C)'],
        ['humidity', 'Humidity (%)'],
        ['speed', 'Wind Speed (km/h)'],
        ['gust', 'Wind Gust (km/h)'],
        ['wind', 'Wind (km/h)'],
        ['direction', 'Wind Direction'],
        ['pressure', 'Pressure (mb)'],
        ['precip. rate', 'Precip. Rate (mm/hr)'],
        ['precip. accum', 'Precip. Accum. (mm)'],
        ['precip', 'Precipitation (mm)'],
        ['rain', 'Precipitation (mm)'],
        ['solar', 'Solar Radiation'],
        ['uv', 'UV']
      ]
    : [
        ['time', 'Time'],
        ['temperature', 'Temperature (°F)'],
        ['temp', 'Temperature (°F)'],
        ['dew', 'Dew Point (°F)'],
        ['point', 'Dew Point (°F)'],
        ['humidity', 'Humidity (%)'],
        ['speed', 'Wind Speed (mph)'],
        ['gust', 'Wind Gust (mph)'],
        ['wind', 'Wind (mph)'],
        ['direction', 'Wind Direction'],
        ['pressure', 'Pressure (inHg)'],
        ['precip. rate', 'Precip. Rate (in/hr)'],
        ['precip. accum', 'Precip. Accum. (in)'],
        ['precip', 'Precipitation (in)'],
        ['rain', 'Precipitation (in)'],
        ['solar', 'Solar Radiation'],
        ['uv', 'UV']
      ];
  return headers.map(h => {
    const lower = h.toLowerCase();
    for (const [key, label] of unitMap) {
      if (lower.includes(key)) return label;
    }
    return h;
  });
}

function rowsToCsvLines(headersWithUnits, rows, stripCellUnits) {
  const escape = v => {
    const s = String(v == null ? '' : v).trim();
    if (s.includes(',') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const line = arr => arr.map(escape).join(',');
  const out = [line(headersWithUnits)];
  for (const row of rows) {
    const cells = stripCellUnits ? row.map(stripUnits) : row;
    out.push(line(cells));
  }
  return out.join('\r\n');
}

function parseDateTimeFromRow(row, timeColIndex) {
  const raw = row[timeColIndex] || '';
  const v = String(raw).trim();
  if (!v) return null;

  // Supported formats:
  // - "HH:MM"
  // - "HH:MM AM/PM"
  // - "YYYY-MM-DD HH:MM"
  // - "YYYY-MM-DD HH:MM AM/PM"
  const dateTimeMatch = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i.exec(v);
  const timeOnlyMatch = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i.exec(v);

  let year = 2000;
  let month = 1;
  let day = 1;
  let hour;
  let minute;
  let ampm;

  if (dateTimeMatch) {
    year = Number(dateTimeMatch[1]);
    month = Number(dateTimeMatch[2]);
    day = Number(dateTimeMatch[3]);
    hour = Number(dateTimeMatch[4]);
    minute = Number(dateTimeMatch[5]);
    ampm = dateTimeMatch[6];
  } else if (timeOnlyMatch) {
    hour = Number(timeOnlyMatch[1]);
    minute = Number(timeOnlyMatch[2]);
    ampm = timeOnlyMatch[3];
  } else {
    return null;
  }

  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;

  if (ampm) {
    const upper = ampm.toUpperCase();
    if (upper === 'PM' && hour < 12) hour += 12;
    if (upper === 'AM' && hour === 12) hour = 0;
  }

  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatBucketTime(minutesSinceEpoch, includeDate) {
  const ms = minutesSinceEpoch * 60000;
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  return includeDate ? `${y}-${m}-${day} ${hh}:${mm}` : `${hh}:${mm}`;
}

function refactorResolution(headersWithUnits, rows, resolutionMinutes) {
  if (!rows.length) return { headers: headersWithUnits, rows };

  const lowerHeaders = headersWithUnits.map(h => (h || '').toLowerCase());
  const timeColIndex = lowerHeaders.findIndex(h => h.includes('time') || h.includes('date'));
  const includeDateInOutput = true;

  const precipRateIndex = lowerHeaders.findIndex(h => h.includes('precip. rate') || h.includes('precip rate'));

  const buckets = new Map();

  for (const row of rows) {
    const dt = parseDateTimeFromRow(row, timeColIndex);
    if (!dt) continue;
    const minutes = Math.floor(dt.getTime() / 60000);
    const bucketIndex = Math.floor(minutes / resolutionMinutes);
    const key = bucketIndex;
    if (!buckets.has(key)) {
      buckets.set(key, []);
    }
    buckets.get(key).push(row);
  }

  const sortedBucketKeys = Array.from(buckets.keys()).sort((a, b) => a - b);

  const numericOrNull = v => toNumberOrNull(v);

  const outRows = [];

  for (const key of sortedBucketKeys) {
    const bucketRows = buckets.get(key);
    if (!bucketRows || !bucketRows.length) continue;

    const aggRow = new Array(headersWithUnits.length).fill('');
    const bucketStartMinutes = key * resolutionMinutes;
    aggRow[timeColIndex] = formatBucketTime(bucketStartMinutes, includeDateInOutput);

    for (let col = 0; col < headersWithUnits.length; col++) {
      if (col === timeColIndex) continue;

      if (col === precipRateIndex) {
        let totalAmount = 0;
        let any = false;
        for (const r of bucketRows) {
          const n = numericOrNull(r[col]);
          if (n != null) {
            // Convert rate (per hour) to amount over 5 minutes, then sum
            totalAmount += n * (5 / 60);
            any = true;
          }
        }
        aggRow[col] = any ? String(round2(totalAmount)) : '';
        continue;
      }

      let sum = 0;
      let count = 0;
      for (const r of bucketRows) {
        const n = numericOrNull(r[col]);
        if (n != null) {
          sum += n;
          count++;
        }
      }
      aggRow[col] = count ? String(round2(sum / count)) : '';
    }

    outRows.push(aggRow);
  }

  const newHeaders = [...headersWithUnits];
  if (precipRateIndex >= 0) {
    const isMetric = /mm\/hr|mm\/h/i.test(headersWithUnits[precipRateIndex]);
    newHeaders[precipRateIndex] = isMetric ? 'Precip. Amount (mm)' : 'Precip. Amount (in)';
  }

  return { headers: newHeaders, rows: outRows };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function toNumberOrNull(v) {
  const s = stripUnits(v);
  if (!s) return null;
  const n = Number(String(s).replace(/\u00A0/g, ' ').trim());
  return Number.isFinite(n) ? n : null;
}

function convertRowToMetricIfNeeded(row, shouldConvert) {
  // Expected row shape: [Time, Temperature, Dew Point, Humidity, Wind Speed, Wind Gust, Pressure, Precip Rate, Precip Accum]
  if (!shouldConvert) return row;
  const out = [...row];

  const tempF = toNumberOrNull(out[1]);
  const dewF = toNumberOrNull(out[2]);
  const windMph = toNumberOrNull(out[4]);
  const gustMph = toNumberOrNull(out[5]);
  const pressInHg = toNumberOrNull(out[6]);
  const prInHr = toNumberOrNull(out[7]);
  const paIn = toNumberOrNull(out[8]);

  if (tempF != null) out[1] = String(round2((tempF - 32) * (5 / 9)));
  if (dewF != null) out[2] = String(round2((dewF - 32) * (5 / 9)));
  // humidity stays %
  if (windMph != null) out[4] = String(round2(windMph * 1.609344));
  if (gustMph != null) out[5] = String(round2(gustMph * 1.609344));
  if (pressInHg != null) out[6] = String(round2(pressInHg * 33.8638866667)); // mb (hPa)
  if (prInHr != null) out[7] = String(round2(prInHr * 25.4)); // mm/hr
  if (paIn != null) out[8] = String(round2(paIn * 25.4)); // mm

  return out;
}

function shouldConvertEnglishToMetric(sampleTempValue) {
  // Heuristic: if a temperature value is > 55, it's almost certainly °F (rather than °C).
  // Helps avoid double conversion if WU is already showing metric.
  const t = toNumberOrNull(sampleTempValue);
  if (t == null) return false;
  return t > 55;
}

async function main() {
  const { stationId, startDate, endDate, units = 'metric', resolution = 'original', output } = parseArgs();
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  const dates = [...dateRange(start, end)];

  console.error(`Station: ${stationId}, from ${startDate} to ${endDate} (${dates.length} days). Units: ${units}. Resolution: ${resolution}`);

  const browser = await puppeteer.launch({
    headless: "new",
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const allRows = [];
  let headerWithUnits = null;
  let metricConvertMode = null; // null until we see first temperature

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 2000 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');

    for (let i = 0; i < dates.length; i++) {
      const d = dates[i];
      process.stderr.write(`Fetching ${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')} (${i + 1}/${dates.length})... `);
      try {
        const dateStr = `${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')}`;
        const data = await scrapeDate(page, stationId, dateStr, units, i === 0);
        if (data.headers.length && data.rows.length) {
          if (!headerWithUnits) headerWithUnits = buildCsvHeaderWithUnits(data.headers, units);
          const dateCol = data.headers.findIndex(h => /time|date/i.test(h));
          for (const row of data.rows) {
            const r = [...row];
            if (dateCol >= 0 && r[dateCol] && !/^\d{4}-\d{2}-\d{2}/.test(r[dateCol])) {
              r[dateCol] = `${data.date} ${r[dateCol]}`;
            }
            if (units === 'metric') {
              if (metricConvertMode == null) metricConvertMode = shouldConvertEnglishToMetric(r[1]);
              allRows.push(convertRowToMetricIfNeeded(r, metricConvertMode));
            } else {
              allRows.push(r);
            }
          }
          console.error('OK');
        } else {
          console.error('No table data');
        }
      } catch (e) {
        console.error('Error:', e.message);
      }
      if (i < dates.length - 1) await new Promise(r => setTimeout(r, DELAY_MS));
    }

    await browser.close();
  } catch (e) {
    await browser.close();
    console.error(e);
    process.exit(1);
  }

  if (!headerWithUnits) headerWithUnits = units === 'metric'
    ? ['Time', 'Temperature (°C)', 'Dew Point (°C)', 'Humidity (%)', 'Wind Speed (km/h)', 'Wind Gust (km/h)', 'Pressure (mb)', 'Precip. Rate (mm/hr)', 'Precip. Accum. (mm)']
    : ['Time', 'Temperature (°F)', 'Dew Point (°F)', 'Humidity (%)', 'Wind Speed (mph)', 'Wind Gust (mph)', 'Pressure (inHg)', 'Precip. Rate (in/hr)', 'Precip. Accum. (in)'];

  let finalHeaders = headerWithUnits;
  let finalRows = allRows;

  if (resolution !== 'original') {
    const minutes = parseInt(resolution, 10);
    if (minutes === 15 || minutes === 30 || minutes === 60) {
      const refactored = refactorResolution(headerWithUnits, allRows, minutes);
      finalHeaders = refactored.headers;
      finalRows = refactored.rows;
    }
  }

  const csv = rowsToCsvLines(finalHeaders, finalRows, true);

  if (output) {
    const fs = require('fs');
    fs.writeFileSync(output, '\uFEFF' + csv, 'utf8');
    console.error(`Wrote ${allRows.length} rows to ${output}`);
  } else {
    process.stdout.write('\uFEFF' + csv);
  }
}

main();
