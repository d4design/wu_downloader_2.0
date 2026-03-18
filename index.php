<?php
/**
 * WU Scraper – PHP front-end (optional).
 * Use this on cPanel if you run the Node scraper API elsewhere (e.g. Azure VM).
 * Set WU_SCRAPER_API to your Node API base URL (e.g. https://yourserver.com:3000).
 */
header('Content-Type: text/html; charset=utf-8');
$apiBase = getenv('WU_SCRAPER_API') ?: 'http://localhost:3000';
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>WU Scraper – Weather Underground data export</title>
  <link rel="stylesheet" href="public/style.css">
</head>
<body>
  <div class="wrap">
    <header>
      <h1>Weather Underground PWS → CSV</h1>
      <p class="tagline">Export 5-minute table data from any PWS station by date range.</p>
    </header>
    <main>
      <form id="form" class="card">
        <label>
          <span>Station ID</span>
          <input type="text" id="stationId" placeholder="e.g. IGOLDC915" required>
          <small>From the station URL: wunderground.com/dashboard/pws/<strong>IGOLDC915</strong></small>
        </label>
        <label>
          <span>Start date</span>
          <input type="date" id="startDate" required>
        </label>
        <label>
          <span>End date</span>
          <input type="date" id="endDate" required>
        </label>
        <label>
          <span>Units</span>
          <select id="units">
            <option value="english">English (°F, mph, in)</option>
            <option value="metric">Metric (°C, km/h, mm)</option>
          </select>
        </label>
        <label>
          <span>Time resolution</span>
          <select id="resolution">
            <option value="original">5 min (original)</option>
            <option value="15">15 min</option>
            <option value="30">30 min</option>
            <option value="60">60 min</option>
          </select>
        </label>
        <div class="actions">
          <button type="submit" id="submit">Download CSV</button>
          <span id="status" class="status">
            <span id="statusText"></span>
            <span id="statusSpinner" class="status-spinner" aria-hidden="true"></span>
          </span>
        </div>
        <div id="progressWrap" class="progress-wrap" hidden>
          <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div id="progressBar" class="progress-bar"></div>
          </div>
          <div id="progressLabel" class="progress-label">0/0 days</div>
        </div>
      </form>
      <section class="card help">
        <h2>How to use</h2>
        <ol>
          <li>Find your station at <a href="https://www.wunderground.com/dashboard/pws" target="_blank" rel="noopener">Weather Underground PWS</a>. The Station ID is in the URL (e.g. <code>IGOLDC915</code>).</li>
          <li>Enter Station ID and start/end dates, then click <strong>Download CSV</strong>.</li>
          <li>CSV contains 5-minute table data with units in the header row only.</li>
        </ol>
      </section>
      <section class="card api">
        <h2>Station search</h2>
        <p>Use <a href="https://www.wunderground.com/wundermap" target="_blank" rel="noopener">WunderMap</a> or search "weather underground" + your suburb; open a station and copy the ID from the dashboard URL.</p>
      </section>
    </main>
    <footer>
      <p>Data from Weather Underground public dashboard. No API key required.</p>
    </footer>
  </div>
  <script>
    window.WU_SCRAPER_API = <?php echo json_encode(rtrim($apiBase, '/')); ?>;
  </script>
  <script src="public/app.js"></script>
</body>
</html>
