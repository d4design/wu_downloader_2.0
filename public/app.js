(function () {
  var form = document.getElementById('form');
  var submitBtn = document.getElementById('submit');
  var statusEl = document.getElementById('status');
  var statusText = document.getElementById('statusText') || statusEl;
  var statusSpinner = document.getElementById('statusSpinner');
  var progressWrap = document.getElementById('progressWrap');
  var progressBar = document.getElementById('progressBar');
  var progressLabel = document.getElementById('progressLabel');
  var progressTrack = progressWrap ? progressWrap.querySelector('.progress') : null;
  var apiBase = window.WU_SCRAPER_API || '';
  var source = null;
  var currentPercent = 0;
  var hasFirstProgress = false;

  function countDaysInclusive(startDate, endDate) {
    var start = new Date(startDate + 'T00:00:00');
    var end = new Date(endDate + 'T00:00:00');
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
    var diff = end.getTime() - start.getTime();
    return Math.floor(diff / 86400000) + 1;
  }

  function resetProgress() {
    currentPercent = 0;
    if (!progressWrap) return;
    progressWrap.hidden = true;
    if (progressBar) progressBar.style.width = '0%';
    if (progressLabel) progressLabel.textContent = '0/0 days';
    if (progressTrack) {
      progressTrack.setAttribute('aria-valuenow', '0');
      progressTrack.classList.remove('is-indeterminate');
    }
  }

  function showProgress(total) {
    if (!progressWrap) return;
    progressWrap.hidden = false;
    if (progressLabel && total) progressLabel.textContent = '0/' + total + ' days';
  }

  function updateProgress(current, total, date) {
    if (!progressWrap || !progressBar) return;
    var safeTotal = total && total > 0 ? total : 1;
    var target = Math.max(0, Math.min(100, Math.round((current / safeTotal) * 100)));
    var delta = Math.abs(target - currentPercent);
    progressBar.style.transitionDuration = Math.min(800, Math.max(200, delta * 12)) + 'ms';
    progressBar.style.width = target + '%';
    currentPercent = target;
    if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(target));
    if (progressLabel) {
      var label = current + '/' + safeTotal + ' days';
      if (date) label += ' - ' + date;
      progressLabel.textContent = label;
    }
  }

  function startWorkingIndicator() {
    if (statusSpinner) statusSpinner.classList.add('is-visible');
    if (progressTrack) progressTrack.classList.add('is-indeterminate');
  }

  function stopWorkingIndicator() {
    if (statusSpinner) statusSpinner.classList.remove('is-visible');
    if (progressTrack) progressTrack.classList.remove('is-indeterminate');
  }

  function finishRequest() {
    submitBtn.disabled = false;
    stopWorkingIndicator();
    if (source) {
      source.close();
      source = null;
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var stationId = document.getElementById('stationId').value.trim();
    var startDate = document.getElementById('startDate').value;
    var endDate = document.getElementById('endDate').value;
    var units = document.getElementById('units').value;
    var resolution = document.getElementById('resolution').value || 'original';

    if (!stationId || !startDate || !endDate) {
      statusEl.textContent = 'Please fill Station ID and both dates.';
      statusEl.classList.add('error');
      return;
    }
    if (new Date(startDate) > new Date(endDate)) {
      statusEl.textContent = 'Start date must be on or before end date.';
      statusEl.classList.add('error');
      return;
    }

    submitBtn.disabled = true;
    if (statusText) statusText.textContent = 'Fetching data';
    statusEl.classList.remove('error');
    resetProgress();
    hasFirstProgress = false;
    startWorkingIndicator();

    var url = apiBase + '/scrape?' + [
      'mode=job',
      'stationId=' + encodeURIComponent(stationId),
      'startDate=' + encodeURIComponent(startDate),
      'endDate=' + encodeURIComponent(endDate),
      'units=' + encodeURIComponent(units),
      'resolution=' + encodeURIComponent(resolution)
    ].join('&');

    var expectedTotal = countDaysInclusive(startDate, endDate);
    if (expectedTotal > 0) showProgress(expectedTotal);

    fetch(url)
      .then(function (res) {
        if (!res.ok) return res.json().then(function (j) { throw new Error(j.error || res.statusText); }).catch(function () { throw new Error(res.statusText); });
        return res.json();
      })
      .then(function (payload) {
        var jobId = payload.jobId;
        if (!jobId) throw new Error('Missing job id.');

        var progressUrl = apiBase + '/scrape/progress?id=' + encodeURIComponent(jobId);
        var downloadUrl = apiBase + '/scrape/download?id=' + encodeURIComponent(jobId);

        if (source) source.close();
        source = new EventSource(progressUrl);

        source.addEventListener('progress', function (evt) {
          var data = {};
          try { data = JSON.parse(evt.data || '{}'); } catch (_) { data = {}; }
          if (!hasFirstProgress) {
            hasFirstProgress = true;
            if (progressTrack) progressTrack.classList.remove('is-indeterminate');
          }
          if (data.total) showProgress(data.total);
          if (data.current && data.total) updateProgress(data.current, data.total, data.date);
        });

        source.addEventListener('done', function (evt) {
          var data = {};
          try { data = JSON.parse(evt.data || '{}'); } catch (_) { data = {}; }
          updateProgress(expectedTotal || (data.total || 1), expectedTotal || (data.total || 1), '');
          fetch(downloadUrl)
            .then(function (res) {
              if (!res.ok) return res.json().then(function (j) { throw new Error(j.error || res.statusText); }).catch(function () { throw new Error(res.statusText); });
              return res.blob();
            })
            .then(function (blob) {
              var a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = data.filename || ('wu_' + stationId + '_' + startDate + '_' + endDate + '.csv');
              a.click();
              URL.revokeObjectURL(a.href);
              if (statusText) statusText.textContent = 'Your CSV is downloading now.';
            })
            .catch(function (err) {
              if (statusText) statusText.textContent = err.message || 'Download failed.';
              statusEl.classList.add('error');
            })
            .then(function () {
              finishRequest();
            });
        });

        source.addEventListener('error', function (evt) {
          if (evt && evt.data) {
            try {
              var data = JSON.parse(evt.data || '{}');
              if (statusText) statusText.textContent = data.error || 'Download failed.';
            } catch (_) {
              if (statusText) statusText.textContent = 'Download failed.';
            }
          } else {
            if (statusText) statusText.textContent = 'Connection lost.';
          }
          statusEl.classList.add('error');
          finishRequest();
        });
      })
      .catch(function (err) {
        if (statusText) statusText.textContent = err.message || 'Download failed.';
        statusEl.classList.add('error');
        finishRequest();
      });
  });

  var today = new Date().toISOString().slice(0, 10);
  var weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  var weekAgoStr = weekAgo.toISOString().slice(0, 10);
  if (!document.getElementById('startDate').value) document.getElementById('startDate').value = weekAgoStr;
  if (!document.getElementById('endDate').value) document.getElementById('endDate').value = today;
})();
