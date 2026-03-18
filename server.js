/**
 * Simple API server for WU Scraper.
 * Run: node server.js
 * Then open http://localhost:3000 in a browser.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

const MIMES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.ico': 'image/x-icon'
};

const jobs = new Map();
const JOB_TTL_MS = 30 * 60 * 1000;

function parseQuery(qs) {
  const params = new URLSearchParams(qs);
  return {
    stationId: params.get('stationId') || params.get('station_id'),
    startDate: params.get('startDate') || params.get('start_date'),
    endDate: params.get('endDate') || params.get('end_date'),
    units: params.get('units') || 'metric',
    format: params.get('format') || 'csv'
  };
}

function createJob({ stationId, startDate, endDate, units, resolution }) {
  const id = crypto.randomUUID();
  const job = {
    id,
    stationId,
    startDate,
    endDate,
    units,
    resolution,
    status: 'running',
    current: 0,
    total: 0,
    date: null,
    csv: null,
    error: null,
    filename: `wu_${stationId}_${startDate}_${endDate}.csv`,
    listeners: new Set(),
    createdAt: Date.now()
  };
  jobs.set(id, job);
  setTimeout(() => jobs.delete(id), JOB_TTL_MS).unref();
  return job;
}

function sendSse(res, eventName, payload) {
  res.write(`event: ${eventName}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcast(job, eventName, payload) {
  for (const res of job.listeners) {
    sendSse(res, eventName, payload);
  }
}

function startScrapeJob(job) {
  const args = [
    path.join(__dirname, 'scraper.js'),
    job.stationId,
    job.startDate,
    job.endDate,
    `--units=${job.units}`,
    `--resolution=${job.resolution}`
  ];
  const child = spawn(process.execPath, args, { cwd: __dirname });
  let stdout = '';
  let stderrBuffer = '';

  child.stdout.on('data', d => { stdout += d; });
  child.stderr.on('data', d => {
    stderrBuffer += String(d);
    let idx;
    while ((idx = stderrBuffer.indexOf('\n')) !== -1) {
      const line = stderrBuffer.slice(0, idx).trim();
      stderrBuffer = stderrBuffer.slice(idx + 1);
      const match = /Fetching (\d{4}-\d{2}-\d{2}) \((\d+)\/(\d+)\)/.exec(line);
      if (match) {
        job.date = match[1];
        job.current = Number(match[2]);
        job.total = Number(match[3]);
        broadcast(job, 'progress', {
          status: job.status,
          current: job.current,
          total: job.total,
          date: job.date
        });
      }
    }
  });

  child.on('close', code => {
    if (code !== 0) {
      job.status = 'error';
      job.error = 'Scraper failed';
      broadcast(job, 'error', { status: job.status, error: job.error });
      return;
    }
    job.status = 'done';
    job.csv = '\uFEFF' + stdout;
    broadcast(job, 'progress', {
      status: job.status,
      current: job.total || job.current,
      total: job.total || job.current || 1,
      date: job.date
    });
    broadcast(job, 'done', {
      status: job.status,
      filename: job.filename
    });
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '', `http://localhost:${PORT}`);

  if (url.pathname === '/scrape' || url.pathname === '/api/scrape') {
    const { stationId, startDate, endDate, units } = parseQuery(url.searchParams.toString());
    const resolution = url.searchParams.get('resolution') || 'original';
    if (!stationId || !startDate || !endDate) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing stationId, startDate, or endDate' }));
      return;
    }
    const mode = url.searchParams.get('mode') || '';
    if (mode.toLowerCase() === 'job') {
      const job = createJob({ stationId, startDate, endDate, units, resolution });
      startScrapeJob(job);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobId: job.id }));
      return;
    }
    const args = [
      path.join(__dirname, 'scraper.js'),
      stationId,
      startDate,
      endDate,
      `--units=${units}`,
      `--resolution=${resolution}`
    ];
    const child = spawn(process.execPath, args, { cwd: __dirname });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', code => {
      if (code !== 0) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Scraper failed', stderr: stderr.slice(-500) }));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="wu_${stationId}_${startDate}_${endDate}.csv"`
      });
      res.end('\uFEFF' + stdout);
    });
    return;
  }

  if (url.pathname === '/scrape/progress') {
    const id = url.searchParams.get('id');
    const job = id && jobs.get(id);
    if (!job) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Job not found' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    sendSse(res, 'progress', {
      status: job.status,
      current: job.current,
      total: job.total,
      date: job.date
    });
    if (job.status === 'done') {
      sendSse(res, 'done', { status: job.status, filename: job.filename });
    }
    if (job.status === 'error') {
      sendSse(res, 'error', { status: job.status, error: job.error || 'Scraper failed' });
    }
    job.listeners.add(res);
    req.on('close', () => job.listeners.delete(res));
    return;
  }

  if (url.pathname === '/scrape/download') {
    const id = url.searchParams.get('id');
    const job = id && jobs.get(id);
    if (!job) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Job not found' }));
      return;
    }
    if (job.status !== 'done' || !job.csv) {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Job not complete' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${job.filename}"`
    });
    res.end(job.csv);
    return;
  }

  let filePath = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!path.resolve(filePath).startsWith(path.resolve(PUBLIC))) {
    res.writeHead(404);
    res.end();
    return;
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('WU Scraper API. Use GET /scrape?stationId=ID&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD');
      return;
    }
    res.writeHead(404);
    res.end();
    return;
  }
  const ext = path.extname(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIMES[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`WU Scraper at http://localhost:${PORT}`);
});
