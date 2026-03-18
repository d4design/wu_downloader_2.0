# WU Scraper - Weather Underground PWS to CSV

Export **5-minute interval** table data from any [Weather Underground](https://www.wunderground.com/dashboard/pws) Personal Weather Station (PWS) by station ID and date range. The data is the same as the **Table** view on the station dashboard. CSV headers include units (e.g. `Temperature (deg F)`); cells contain numeric values only.

**Note:** The old WU API is deprecated. The [PWS Historical API](https://developer.weather.com/docs/openapi/pws-historical-2-0) (hourly/daily only) requires an API key. This app scrapes the public dashboard to get 5-minute data without an API.

---

## Requirements

- **Node.js** 18+ (for the scraper and optional web server)
- **npm** (to install Puppeteer)

Runs on Windows (e.g. your Azure VM) or any system with Node. For cPanel, you can run the Node app on your Azure VM and use the PHP page on cPanel to point to it.

---

## Quick start

### 1. Install dependencies

```bash
cd "WU Scraper"
npm install
```

### 2. Command-line (no UI)

```bash
node scraper.js <stationId> <startDate> <endDate> [--units=english|metric] [--resolution=original|15|30|60] [--output=file.csv]
```

Examples:

```bash
node scraper.js IGOLDC915 2026-03-01 2026-03-11
node scraper.js IGOLDC915 2026-03-01 2026-03-11 --output=goldcoast.csv
node scraper.js IGOLDC915 2026-03-01 2026-03-11 --units=metric
```

CSV is printed to stdout (or written to `--output`). UTF-8 BOM is included for Excel. Default units are `metric` unless you set `--units=english`.

### 3. Web UI (Node server)

```bash
npm start
```

Then open **http://localhost:3000** in a browser. Enter Station ID and date range, click **Download CSV**. The server runs the scraper and returns the file.

### 4. PHP front-end (e.g. cPanel)

- Upload the project to your cPanel server.
- Run the Node server somewhere that has Node (e.g. Azure VM): `node server.js` (or run `node scraper.js` via PHP `exec` if Node is installed on cPanel).
- If the Node API runs on another host, set `WU_SCRAPER_API` to that base URL (e.g. `https://your-azure-vm:3000`) in your PHP environment or in `index.php`.
- Open `index.php` in the browser; the form will call the scraper API and trigger the CSV download.

---

## Inputs

| Input       | Description |
|------------|-------------|
| **Station ID** | PWS ID from the dashboard URL, e.g. `IGOLDC915` from `https://www.wunderground.com/dashboard/pws/IGOLDC915` |
| **Start date** | First day to include (YYYY-MM-DD). |
| **End date**   | Last day to include (YYYY-MM-DD). |
| **Units**      | `english` (deg F, mph, in) or `metric` (deg C, km/h, mm). |
| **Resolution** | `original` (5-min), or `15`, `30`, `60` to aggregate to 15/30/60-minute rows. |

---

## Output

- **CSV** with one row per 5-minute observation (or per chosen resolution).
- **Header row**: human-readable names with units, e.g. `Temperature (deg F)`, `Wind Speed (mph)`.
- **Data rows**: numeric values only (no "deg F", "mph" in cells).
- **Filename**: `wu_<stationId>_<start>_<end>.csv` when using the web download.
When using `--resolution=15|30|60`, rows are bucketed by time and values are averaged per bucket. The time column is output as `YYYY-MM-DD HH:MM`. Precipitation rate is converted into a bucketed **amount** (e.g. `Precip. Amount (mm)` or `Precip. Amount (in)`).

## Resampled resolution math

When you choose `--resolution=15|30|60`, the scraper groups all 5-minute rows into fixed time buckets and produces one row per bucket.

- **Time column**: set to the start of the bucket (e.g. 10:00, 10:15, 10:30, 10:45).
- **Most numeric columns**: averaged across all rows in the bucket.
- **Precip. Rate**: converted from a rate to an **amount** per bucket by multiplying each 5‑minute rate by `5/60` hours, then summing for the bucket. The header changes to `Precip. Amount (mm)` or `Precip. Amount (in)`.

---

## Finding stations (nice-to-have)

There is no built-in station search in this app. You can:

1. **WunderMap** - [wunderground.com/wundermap](https://www.wunderground.com/wundermap) - zoom to your area and click a station; open its dashboard and copy the ID from the URL.
2. **Search** - Search "weather underground" + your suburb/city; open a PWS link and take the ID from the dashboard URL.
3. **Dashboard list** - [wunderground.com/dashboard/pws](https://www.wunderground.com/dashboard/pws) to browse stations.

A future enhancement could add a small map or text search that uses WunderMap or WU pages to suggest station IDs.

---

## Deployment

### Azure VM (Windows)

1. Install Node.js from [nodejs.org](https://nodejs.org/).
2. Copy the project onto the VM.
3. Run `npm install` then `node server.js` (or use a process manager / Windows Service to keep it running).
4. Open firewall for port 3000 (or your chosen port).
5. Optionally run IIS or another reverse proxy in front and serve the `public` folder + proxy `/scrape` to Node.

### cPanel

- **Option A:** Run only the PHP + static files on cPanel. Run the Node scraper on your Azure VM and set `WU_SCRAPER_API` in PHP to the VM URL.
- **Option B:** If Node is available on cPanel (e.g. "Setup Node.js App"), run `npm install` and `node server.js` there and point the PHP (or static) UI at `http://localhost:3000`.

---

## API (when using the Node server)

- **GET /scrape?stationId=ID&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&units=english&resolution=original|15|30|60**  
  Runs the scraper and returns the CSV file (attachment).

- **GET /**  
  Serves the web UI (index.html).

- **GET /scrape?mode=job&stationId=...**  
  Starts an async scrape job and returns a `jobId`.

- **GET /scrape/progress?id=JOB_ID**  
  Server-sent events (SSE) stream for progress updates.

- **GET /scrape/download?id=JOB_ID**  
  Downloads the completed CSV for a finished job.

---

## Limitations

- Scraping is slower than an API; long date ranges (many days) can take several minutes.
- Weather Underground may change the dashboard layout; selectors in `scraper.js` might need updates.
- Use responsibly (e.g. reasonable date ranges and delay between requests).

---

## License

MIT.
