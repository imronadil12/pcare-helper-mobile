export const PCARE_URL = 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login';

/** True for any page on the BPJS domain (the mobile login redirects across subdomains). */
export function isPcareUrl(url: string): boolean {
  return /^https:\/\/([\w-]+\.)*bpjs-kesehatan\.go\.id(\/|$)/.test(url);
}

export const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

/**
 * Faithful port of the Chrome extension's `content.js` (v1.4.1) engine, as
 * specified in ANDROID_PORT.md section 6.4. Only the storage/messaging surface
 * changes:
 *
 *   - `chrome.storage.local.get(null)`  -> `getState()` over the RN bridge
 *   - `chrome.storage.local.set(...)`   -> `set(key, value)` over the RN bridge
 *   - `chrome.runtime.sendMessage`      -> `post({type, ...})`
 *   - the number-API `fetch` moves to React Native (WebView CORS)
 *
 * Every selector, timeout, and state-machine rule is copied verbatim so the
 * DOM contract stays in sync with the extension.
 */
export const ENGINE_SOURCE = `(() => {
  if (window.__pcareHelperLoaded) return;
  try {
    if (/(^|\\/)login(\\/|$)/i.test(String((window.location && window.location.pathname) || ''))) return;
  } catch (e) {}
  window.__pcareHelperLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let running = false;
  let pendingNumber = null;
  let cardAttempts = 0;
  let reusedLoaded = false;
  let lastLoadedDate = null;
  let consecutiveFails = 0;
  let abortReason = null;
  let uiHeld = false;
  let lastAjaxInfo = '';
  let lastSearchXhr = null;
  let lastSearchSentAt = 0;
  let lastSaveXhr = null;
  let forbiddenMessage = '';
  let ajaxSendSeq = 0;
  let ajaxCompleteSeq = 0;
  let riwayatDrawSeq = 0;
  let lastRiwayatSig = '';
  let riwayatSyncTimer = null;
  let riwayatScanActive = false;
  let riwayatScanMode = null;
  let riwayatScanCancelled = false;
  let capturedRiwayatAjax = null;
  let bgDrawSeq = 100;
  const BG_CFG_STORAGE_KEY = '__pcareRiwayatBgCfg';

  function scheduleRiwayatSync(delayMs) {
    if (riwayatScanActive && riwayatScanMode === 'dom') return;
    if (riwayatSyncTimer) clearTimeout(riwayatSyncTimer);
    riwayatSyncTimer = setTimeout(() => {
      riwayatSyncTimer = null;
      if (!(riwayatScanActive && riwayatScanMode === 'dom')) reportCurrentRiwayat();
    }, delayMs || 350);
  }

  function installAjaxProbe() {
    const jq = window.jQuery || window.$;
    if (!jq || typeof jq !== 'function' || window.__pcareAjaxProbe) return;
    try {
      window.__pcareAjaxProbe = true;
      const doc = jq(document);
      if (!doc || typeof doc.on !== 'function') return;
      const shortUrl = (s) => {
        const raw = String((s && s.url) || '').split('?')[0];
        const parts = raw.split('/').filter(Boolean);
        return parts.length ? parts[parts.length - 1].slice(0, 14) : 'xhr';
      };
      doc.on('ajaxSend', function (_e, xhr, s) {
        ajaxSendSeq += 1;
        lastAjaxInfo = shortUrl(s) + ':...';
        try {
          const reqUrl = String((s && s.url) || '');
          if (/getpeserta/i.test(reqUrl) && xhr) {
            lastSearchXhr = xhr;
            lastSearchSentAt = Date.now();
          } else if (
            /simpan|insert|daftar/i.test(reqUrl) &&
            !/getPendaftarByPpkTgl/i.test(reqUrl) &&
            xhr
          ) {
            lastSaveXhr = xhr;
          }
          if (/getPendaftarByPpkTgl/i.test(reqUrl)) {
            const domDateEl = document.getElementById('bulanRiwayat');
            const domKunjEl = document.getElementById('kunjSakitRiwayat');
            capturedRiwayatAjax = {
              url: reqUrl,
              method: String((s && (s.type || s.method)) || 'GET').toUpperCase(),
              data: s ? s.data : null,
              contentType: s && typeof s.contentType === 'string' ? s.contentType : '',
              headers:
                s && s.headers && typeof s.headers === 'object'
                  ? Object.assign({}, s.headers)
                  : {},
              domDate: domDateEl ? String(domDateEl.value || '').trim() : '',
              domKunj: domKunjEl ? String(domKunjEl.value || '').trim() : '',
            };
          }
        } catch (err) {}
      });
      doc.on('ajaxComplete', function (_e, xhr, s) {
        ajaxCompleteSeq += 1;
        lastAjaxInfo = shortUrl(s) + ':' + (xhr ? xhr.status : '?');
        scheduleRiwayatSync(350);
        setTimeout(dismissNoticePopups, 150);
      });
      doc.on('ajaxError', function (_e, xhr, s) {
        ajaxCompleteSeq += 1;
        lastAjaxInfo = shortUrl(s) + '!E' + (xhr ? xhr.status : '?');
      });
      doc.on('draw.dt', function (e) {
        const t = e && e.target;
        if (!t || t.id === 'example' || (t.closest && t.closest('#example_wrapper'))) {
          riwayatDrawSeq += 1;
          scheduleRiwayatSync(250);
        }
      });
    } catch (e) {}
  }

  /** Parks automation cleanly while the user edits Queue fields or modals. */
  async function waitWhileHeld() {
    if (!uiHeld) return false;
    status('Waiting (editing)…');
    while (uiHeld && !abortReason) {
      await sleep(200);
    }
    return true;
  }

  /** Sleeps in short slices so Pause/Skip interrupt immediately, updating 1s countdowns. */
  async function waitDelay(ms, label) {
    if (ms < 1000) {
      await sleep(ms);
      if (uiHeld && !abortReason) await waitWhileHeld();
      return;
    }
    const end = Date.now() + ms;
    while (true) {
      if (abortReason) return;
      const leftMs = end - Date.now();
      if (leftMs <= 0) {
        if (uiHeld) await waitWhileHeld();
        return;
      }
      if (uiHeld) {
        status('Waiting (editing)…');
        await sleep(200);
        continue;
      }
      status(label + ' (' + Math.ceil(leftMs / 1000) + 's)');
      await sleep(Math.min(200, leftMs));
    }
  }

  // ---- bridge (replaces chrome.storage + runtime messaging) ----
  // Every message is sent over BOTH available channels — the native
  // postMessage interface and a custom-scheme navigation the app cancels —
  // so delivery works even when one of them is unreliable on a device. The
  // app deduplicates by ctx + seq. Scheme navigation is skipped while the page
  // is still loading and identical status messages are dropped so the fallback
  // channel never sits in a hot loop.
  const ctx = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  let reqSeq = 0;
  let msgSeq = 0;
  const pending = {};
  let lastStatus = null;
  const post = (payload) => {
    if (payload.type === 'status') {
      if (payload.text === lastStatus) return;
      lastStatus = payload.text;
    }
    const meta = { ctx: ctx, seq: ++msgSeq };
    if (typeof window.__pcareNavGen === 'number') meta.navGen = window.__pcareNavGen;
    const json = JSON.stringify(Object.assign({}, payload, meta));
    const bridge =
      window.ReactNativeWebView &&
      typeof window.ReactNativeWebView.postMessage === 'function';
    let sentViaBridge = false;
    if (bridge) {
      try {
        window.ReactNativeWebView.postMessage(json);
        sentViaBridge = true;
      } catch (e) {
        console.error('postMessage failed', e);
      }
    }
    if (
      !(sentViaBridge && window.__pcareBridgeOk) &&
      document.readyState !== 'loading' &&
      !(window.ReactNativeWebView && window.ReactNativeWebView.__noScheme)
    ) {
      try {
        window.location.href = 'pcarehelper://msg/' + encodeURIComponent(json);
      } catch (e) {
        console.error('scheme post failed', e);
      }
    }
  };
  const request = (payload, timeoutMs) => new Promise((resolve, reject) => {
    const id = ++reqSeq;
    let timer = null;
    pending[id] = {
      resolve: (value) => { if (timer) clearTimeout(timer); resolve(value); },
      reject: (err) => { if (timer) clearTimeout(timer); reject(err); },
    };
    if (timeoutMs) {
      timer = setTimeout(() => {
        delete pending[id];
        reject(new Error('Bridge timeout: ' + payload.type));
      }, timeoutMs);
    }
    post(Object.assign({}, payload, { id: id }));
  });
  window.__pcareResolve = (id, result) => {
    const req = pending[id];
    if (req) { delete pending[id]; req.resolve(result); }
  };

  const getState = async () => JSON.parse(await request({ type: 'getState' }, 5000));
  const set = async (key, value) => { await request({ type: 'setState', key: key, value: value }, 5000); };
  const status = (text) => post({ type: 'status', text: text });
  const log = (text) => post({ type: 'log', text: text });
  const saveMap = async (key, obj) => set(key, JSON.stringify(obj));
  const signalReady = () => {
    post({ type: 'engineReady' });
  };

  // ---- number API (delegated to React Native to bypass WebView CORS) ----
  async function getNum() {
    const raw = await request({ type: 'fetchNumber' }, 16000);
    const res = JSON.parse(raw);
    if (!res || res.ok !== true || typeof res.numbers !== 'string' || !res.numbers.trim())
      throw new Error('Number API returned no number');
    return res.numbers;
  }

  // ---- date formatting ----
  function formatTanggal(v) {
    if (/^\\d{4}-\\d{2}-\\d{2}$/.test(v)) {
      const parts = v.split('-');
      return parts[2] + '-' + parts[1] + '-' + parts[0];
    }
    const d = new Date(v);
    if (isNaN(d.getTime())) return v;
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return p(d.getDate()) + '-' + p(d.getMonth() + 1) + '-' + d.getFullYear();
  }

  function parsePcareDateToIso(raw) {
    const s = String(raw || '').trim();
    const dmy = /^(\\d{2})-(\\d{2})-(\\d{4})$/.exec(s);
    if (dmy) return dmy[3] + '-' + dmy[2] + '-' + dmy[1];
    if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
    return null;
  }

  // ---- Riwayat Pendaftaran Peserta (Kunjungan Sehat) reader ----
  function findRiwayatDateInput(container) {
    const inputs = queryAllSafe(container, 'input[type="text"], input:not([type])')
      .filter((el) => el.id !== 'txttanggal' && el.id !== 'txtnokartu' && isVisible(el));
    for (let i = 0; i < inputs.length; i++) {
      const group = inputs[i].closest && inputs[i].closest('.form-group, .row, tr, div');
      if (group && /tanggal/i.test(group.innerText || group.textContent || '')) {
        return inputs[i];
      }
    }
    return inputs.find((el) =>
      /^\\d{2}-\\d{2}-\\d{4}$/.test(String(el.value || '').trim()) ||
      /tgl|tanggal|date/i.test((el.id || '') + ' ' + (el.name || '')),
    ) || null;
  }

  function isInsideScrollClone(el) {
    return !!(el && el.closest && el.closest('.dataTables_scrollHead, .dataTables_scrollFoot'));
  }

  function isRealDataTable(table) {
    const jq = window.jQuery || window.$;
    if (!jq || !table || typeof jq !== 'function' || !jq.fn || !jq.fn.dataTable) return false;
    try {
      if (typeof jq.fn.dataTable.isDataTable === 'function') {
        return !!jq.fn.dataTable.isDataTable(table);
      }
      if (typeof jq.fn.dataTable.fnIsDataTable === 'function') {
        return !!jq.fn.dataTable.fnIsDataTable(table);
      }
    } catch (e) {}
    return false;
  }

  function pickRiwayatTable(container) {
    // Live PCARE Riwayat table is #example inside #example_wrapper .dataTables_scrollBody.
    const direct = document.getElementById('example');
    if (direct && !isInsideScrollClone(direct)) return direct;

    // scrollX:true DataTables put a header-only clone in .dataTables_scrollHead before the real body table.
    const scrollBodyTables = queryAllSafe(container, '.dataTables_scrollBody table');
    const dtScrollBody = scrollBodyTables.find(isRealDataTable);
    if (dtScrollBody) return dtScrollBody;
    if (scrollBodyTables.length) return scrollBodyTables[0];

    const allTables = queryAllSafe(container, 'table').filter(
      (t) => !isInsideScrollClone(t) && t.id !== 'tbKartuLain' && t.id !== 'daftarRujukan_tbl',
    );
    const dtReal = allTables.find(isRealDataTable);
    if (dtReal) return dtReal;
    const withBody = allTables.find((t) => t.querySelector && t.querySelector('tbody tr'));
    return withBody || allTables[0] || (container.querySelector && container.querySelector('table')) || null;
  }

  /** Safely accesses an already-initialized DataTable without ever constructing a blank one. */
  function getExistingDataTable(table) {
    const jq = window.jQuery || window.$;
    if (!jq || !table || typeof jq !== 'function' || !isRealDataTable(table)) return null;
    try {
      const $t = jq(table);
      if (typeof $t.DataTable === 'function') {
        return { kind: 'v10', api: $t.DataTable() };
      }
      if (typeof $t.dataTable === 'function') {
        return { kind: 'v9', dt: $t.dataTable({ bRetrieve: true }) };
      }
    } catch (e) {}
    return null;
  }

  function parseInfoTotal(infoText) {
    if (!infoText) return null;
    const m = /(?:of|dari)\\s+([\\d.,]+)\\s*(?:entries|entri|data)?/i.exec(infoText);
    if (!m) return null;
    const parsed = Number(m[1].replace(/[.,]/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }

  function findRiwayatSection() {
    let jenisSelect = document.getElementById('kunjSakitRiwayat');
    let sehatOptionVal = null;
    if (jenisSelect) {
      const opts = [...(jenisSelect.options || [])];
      const match = opts.find((o) => /kunjungan\\s*sehat/i.test(o.text || o.textContent || ''));
      sehatOptionVal = match ? match.value : '0';
    } else {
      const selects = queryAllSafe(document, 'select');
      for (let i = 0; i < selects.length; i++) {
        const opts = [...(selects[i].options || [])];
        const match = opts.find((o) => /kunjungan\\s*sehat/i.test(o.text || o.textContent || ''));
        if (match) {
          jenisSelect = selects[i];
          sehatOptionVal = match.value;
          break;
        }
      }
    }
    if (!jenisSelect) return null;

    let container = jenisSelect.parentElement;
    while (container && container !== document.body && container !== document.documentElement) {
      const hasTable = !!(container.querySelector && container.querySelector('table'));
      const hasDate =
        !!document.getElementById('bulanRiwayat') || findRiwayatDateInput(container) !== null;
      if (hasTable && hasDate) break;
      container = container.parentElement;
    }
    if (!container || container === document.body || container === document.documentElement) {
      container =
        (jenisSelect.closest &&
          jenisSelect.closest('.panel, .box, .card, .portlet, .widget-box, form')) ||
        document;
    }

    const dateInput = document.getElementById('bulanRiwayat') || findRiwayatDateInput(container);
    const refreshBtn =
      document.getElementById('cariRiwayat') ||
      queryAllSafe(
        container,
        'button, input[type="button"], input[type="submit"], a.btn',
      ).find((el) =>
        /^refresh$/i.test(String(el.innerText || el.textContent || el.value || '').trim()),
      ) ||
      null;
    const table = pickRiwayatTable(container);
    const wrapper =
      document.getElementById('example_wrapper') ||
      (table && table.closest && table.closest('.dataTables_wrapper')) ||
      container;
    const infoEl =
      document.getElementById('example_info') ||
      (wrapper.querySelector && wrapper.querySelector('.dataTables_info')) ||
      (container.querySelector && container.querySelector('.dataTables_info')) ||
      null;
    return {
      container: container,
      wrapper: wrapper,
      dateInput: dateInput,
      jenisSelect: jenisSelect,
      sehatOptionVal: sehatOptionVal,
      refreshBtn: refreshBtn,
      table: table,
      infoEl: infoEl,
    };
  }

  function readRiwayatHeaders(sec) {
    const scope = sec.wrapper || sec.container;
    const tries = [
      queryAllSafe(scope, '.dataTables_scrollHead thead tr:last-child th, .dataTables_scrollHead thead tr:last-child td'),
      queryAllSafe(scope, '.dataTables_scrollHead thead th, .dataTables_scrollHead thead td'),
      queryAllSafe(sec.table, 'thead tr:last-child th, thead tr:last-child td'),
      queryAllSafe(sec.table, 'thead th, thead td'),
    ];
    for (let i = 0; i < tries.length; i++) {
      const labels = tries[i].map((th) => String(th.innerText || th.textContent || '').trim());
      if (labels.some(Boolean)) return labels;
    }
    return [];
  }

  function extractLatestKonselingNo(arr, noCol, poliCol) {
    let maxNo = 0;
    let count = 0;
    for (let i = 0; i < arr.length; i++) {
      const row = arr[i];
      if (!row) continue;
      let isK = false;
      let noVal = null;
      if (Array.isArray(row)) {
        const poliCell = poliCol >= 0 && row[poliCol] !== undefined ? row[poliCol] : row[5];
        const poliStr = String(poliCell !== undefined ? poliCell : row.join(' ')).replace(/<[^>]*>/g, '');
        isK = /\\bkonseling\\b/i.test(poliStr);
        if (isK) {
          const rawNo = String(row[noCol >= 0 ? noCol : 0] || '').replace(/<[^>]*>/g, '');
          const n = Number(rawNo.replace(/\\D/g, ''));
          if (Number.isFinite(n) && n > 0) noVal = n;
        }
      } else if (typeof row === 'object') {
        const poliCandidate =
          (row.poli && (row.poli.nmPoli || row.poli.nama)) ||
          row.nmPoli ||
          row.poliKegiatan ||
          row.kegiatan ||
          '';
        isK = poliCandidate
          ? /\\bkonseling\\b/i.test(String(poliCandidate))
          : /\\bkonseling\\b/i.test(JSON.stringify(row));
        if (isK) {
          const rawNo =
            row.noUrut !== undefined
              ? row.noUrut
              : row.no !== undefined
                ? row.no
                : row.nomor !== undefined
                  ? row.nomor
                  : row.noAntrian !== undefined
                    ? row.noAntrian
                    : row.urut;
          const n = Number(String(rawNo !== undefined ? rawNo : '').replace(/\\D/g, ''));
          if (Number.isFinite(n) && n > 0) noVal = n;
        }
      } else if (typeof row === 'string') {
        isK = /\\bkonseling\\b/i.test(row);
      }
      if (isK) {
        count += 1;
        if (noVal !== null && noVal > maxNo) maxNo = noVal;
      }
    }
    return maxNo > 0 ? maxNo : count;
  }

  function readRiwayatSummary() {
    const sec = findRiwayatSection();
    if (!sec) return null;
    const selectedOpt =
      sec.jenisSelect.options && sec.jenisSelect.selectedIndex >= 0
        ? sec.jenisSelect.options[sec.jenisSelect.selectedIndex]
        : null;
    const jenisText = selectedOpt ? String(selectedOpt.text || selectedOpt.textContent || '') : '';
    if (!/kunjungan\\s*sehat/i.test(jenisText)) return null;

    const dateIso = parsePcareDateToIso(sec.dateInput && sec.dateInput.value);
    if (!dateIso) return null;

    const infoText = sec.infoEl
      ? String(sec.infoEl.innerText || sec.infoEl.textContent || '').trim()
      : '';
    const infoTotal = parseInfoTotal(infoText);
    const headers = sec.table ? readRiwayatHeaders(sec) : [];
    const noCol = Math.max(0, headers.findIndex((h) => /^no\\.?$/i.test(h)));
    const poliCol = headers.findIndex((h) => /poli|kegiatan/i.test(h));

    let total = null;
    let konseling = null;
    const existingDt = getExistingDataTable(sec.table);
    if (existingDt) {
      try {
        if (existingDt.kind === 'v10') {
          const api = existingDt.api;
          if (api && api.page && typeof api.page.info === 'function') {
            const info = api.page.info();
            if (info && typeof info.recordsTotal === 'number') total = info.recordsTotal;
          }
          if (infoTotal !== null && (total === null || infoTotal > total)) {
            total = infoTotal;
          }
          if (api && typeof api.rows === 'function') {
            const allData = api.rows().data();
            const arr = allData && typeof allData.toArray === 'function' ? allData.toArray() : [];
            if (total === null) total = arr.length;
            if (total === 0 && !(infoTotal > 0)) {
              konseling = 0;
            } else if (total !== null && total > 0 && arr.length >= total) {
              konseling = extractLatestKonselingNo(arr, noCol, poliCol);
            }
          }
        } else if (existingDt.kind === 'v9') {
          const dt = existingDt.dt;
          const settings = dt && typeof dt.fnSettings === 'function' ? dt.fnSettings() : null;
          if (settings && typeof settings.fnRecordsTotal === 'function') {
            total = settings.fnRecordsTotal();
          }
          if (dt && typeof dt.fnGetData === 'function') {
            const arr = dt.fnGetData() || [];
            if (total === 0 && !(infoTotal > 0)) {
              konseling = 0;
            } else if (total !== null && total > 0 && arr.length >= total) {
              konseling = extractLatestKonselingNo(arr, noCol, poliCol);
            }
          }
        }
      } catch (e) {}
    }

    // Never let a stale/empty/partial DT object override a larger .dataTables_info total.
    if (infoTotal !== null && (total === null || infoTotal > total)) {
      total = infoTotal;
      if (total > 0) konseling = null;
    }

    if (total === null && sec.table) {
      const emptyCell =
        sec.table.querySelector && sec.table.querySelector('tbody td.dataTables_empty');
      if (emptyCell) {
        total = 0;
        konseling = 0;
      } else {
        const bodyRows = queryAllSafe(sec.table, 'tbody tr');
        const hasPaginate = !!(
          sec.wrapper.querySelector && sec.wrapper.querySelector('.dataTables_paginate')
        );
        if (bodyRows.length > 0 && !hasPaginate) {
          total = bodyRows.length;
        }
      }
    }

    // For server-side paginated tables, detect the latest Konseling No. when the
    // visible page shows the end of Konseling (followed by another Poli, or final entry).
    if (konseling === null && sec.table && total !== null && total > 0) {
      const visible = parseRiwayatVisibleRows(sec);
      const endRangeMatch = /(?:to|sampai)\\s+([\\d.,]+)\\s+(?:of|dari)\\s+([\\d.,]+)/i.exec(infoText);
      const showingLastOverall = !!(
        endRangeMatch &&
        Number(endRangeMatch[1].replace(/[.,]/g, '')) === total &&
        Number(endRangeMatch[2].replace(/[.,]/g, '')) === total
      );
      let maxKNo = 0;
      let sawEndOfKonseling = false;
      for (let i = 0; i < visible.length; i++) {
        if (visible[i].isKonseling && visible[i].no !== null) {
          if (visible[i].no > maxKNo) maxKNo = visible[i].no;
          const next = visible[i + 1];
          if ((next && !next.isKonseling) || (showingLastOverall && i === visible.length - 1)) {
            sawEndOfKonseling = true;
          }
        }
      }
      if (sawEndOfKonseling && maxKNo > 0) {
        konseling = maxKNo;
      }
    }

    if (total === null) return null;
    return { date: dateIso, total: total, konseling: konseling };
  }

  function reportCurrentRiwayat() {
    const summary = readRiwayatSummary();
    if (!summary) return null;
    const sig = summary.date + ':' + summary.total + ':' + summary.konseling;
    if (sig !== lastRiwayatSig) {
      lastRiwayatSig = sig;
      post({
        type: 'riwayatCount',
        date: summary.date,
        total: summary.total,
        konseling: summary.konseling,
      });
    }
    return summary;
  }

  function getRiwayatPageMeta(sec) {
    const infoText = sec.infoEl
      ? String(sec.infoEl.innerText || sec.infoEl.textContent || '').trim()
      : '';
    const infoTotal = parseInfoTotal(infoText);

    const existingDt = getExistingDataTable(sec.table);
    if (existingDt) {
      try {
        if (existingDt.kind === 'v10') {
          const api = existingDt.api;
          if (api && api.page && typeof api.page.info === 'function') {
            const info = api.page.info();
            if (info && typeof info.recordsTotal === 'number' && !(infoTotal !== null && infoTotal > info.recordsTotal)) {
              const len = info.length > 0 ? info.length : 15;
              const pages = info.pages > 0 ? info.pages : Math.ceil(info.recordsTotal / len);
              return {
                page: info.page || 0,
                pages: pages,
                start: info.start || 0,
                end: info.end || 0,
                length: len,
                total: info.recordsTotal,
              };
            }
          }
        } else if (existingDt.kind === 'v9') {
          const dt = existingDt.dt;
          const s = dt && typeof dt.fnSettings === 'function' ? dt.fnSettings() : null;
          if (s && typeof s.fnRecordsTotal === 'function') {
            const total = s.fnRecordsTotal();
            if (!(total === 0 && infoTotal > 0)) {
              const len = s._iDisplayLength > 0 ? s._iDisplayLength : 15;
              const start = s._iDisplayStart || 0;
              return {
                page: Math.floor(start / len),
                pages: Math.ceil(total / len),
                start: start,
                end: Math.min(total, start + len),
                length: len,
                total: total,
              };
            }
          }
        }
      } catch (e) {}
    }

    const full =
      /(?:showing|menampilkan)\\s+([\\d.,]+)\\s+(?:to|sampai)\\s+([\\d.,]+)\\s+(?:of|dari)\\s+([\\d.,]+)/i.exec(
        infoText,
      );
    if (full) {
      const first1 = Number(full[1].replace(/[.,]/g, ''));
      const last1 = Number(full[2].replace(/[.,]/g, ''));
      const total = Number(full[3].replace(/[.,]/g, ''));
      if (Number.isFinite(total)) {
        if (total === 0) return { page: 0, pages: 0, start: 0, end: 0, length: 15, total: 0 };
        const scope = sec.wrapper || sec.container;
        const activeBtn =
          scope.querySelector &&
          scope.querySelector('.dataTables_paginate .active, .dataTables_paginate .current');
        const activePageNum = activeBtn
          ? Number(String(activeBtn.innerText || activeBtn.textContent || '').replace(/\\D/g, ''))
          : 0;
        const start = Math.max(0, first1 - 1);
        const page = activePageNum > 0 ? activePageNum - 1 : 0;
        const len =
          page > 0
            ? Math.max(1, Math.round(start / page))
            : last1 < total
              ? Math.max(1, last1 - first1 + 1)
              : 15;
        return {
          page: page,
          pages: Math.ceil(total / len),
          start: start,
          end: last1,
          length: len,
          total: total,
        };
      }
    }
    return null;
  }

  function parseRiwayatVisibleRows(sec) {
    if (!sec.table) return [];
    const headers = readRiwayatHeaders(sec);
    let noCol = headers.findIndex((h) => /^no\\.?$/i.test(h));
    if (noCol < 0) noCol = 0;
    const poliCol = headers.findIndex((h) => /poli|kegiatan/i.test(h));

    const rows = queryAllSafe(sec.table, 'tbody tr');
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].querySelector && rows[i].querySelector('td.dataTables_empty')) continue;
      const cells = queryAllSafe(rows[i], 'td').map((c) =>
        String(c.innerText || c.textContent || '').trim(),
      );
      if (cells.length < 3) continue;
      const noNum = Number((cells[noCol] || '').replace(/\\D/g, ''));
      const poliText =
        poliCol >= 0 && cells[poliCol] !== undefined
          ? cells[poliCol]
          : cells.length > 5
            ? cells[5]
            : cells.join(' ');
      out.push({
        no: Number.isFinite(noNum) && noNum > 0 ? noNum : null,
        poli: poliText,
        isKonseling: /\\bkonseling\\b/i.test(poliText),
      });
    }
    return out;
  }

  async function waitRiwayatDraw(
    sec,
    prevInfo,
    startDraw,
    startSend,
    startComplete,
    baseAjax,
    shouldAbort,
  ) {
    const scope = sec.wrapper || sec.container;
    const dl = Date.now() + 7000;
    const idleLimit = Date.now() + 1400;
    let sawActivity = false;
    while (Date.now() < dl) {
      if (shouldAbort && shouldAbort()) return false;
      await sleep(80);
      if (shouldAbort && shouldAbort()) return false;
      if (riwayatDrawSeq > startDraw) {
        await sleep(50);
        return true;
      }
      const proc =
        scope.querySelector && scope.querySelector('.dataTables_processing');
      const processingVisible = !!(proc && isVisible(proc));
      const ajaxBusy = getAjaxActive() > baseAjax;
      const curInfo = sec.infoEl
        ? String(sec.infoEl.innerText || sec.infoEl.textContent || '').trim()
        : '';
      if (
        processingVisible ||
        ajaxBusy ||
        ajaxSendSeq > startSend ||
        ajaxCompleteSeq > startComplete ||
        (curInfo && curInfo !== prevInfo)
      ) {
        sawActivity = true;
      }
      if (
        sawActivity &&
        !processingVisible &&
        !ajaxBusy &&
        (ajaxCompleteSeq > startComplete || curInfo !== prevInfo || Date.now() >= idleLimit)
      ) {
        await sleep(120);
        return true;
      }
      if (!sawActivity && Date.now() >= idleLimit) {
        return true;
      }
    }
    return true;
  }

  async function goToRiwayatPage(sec, targetPage, shouldAbort) {
    const initial = getRiwayatPageMeta(sec);
    if (initial && initial.page === targetPage) return initial;

    const triggerPage = (pageIndex, curPage) => {
      const existingDt = getExistingDataTable(sec.table);
      if (existingDt) {
        try {
          if (existingDt.kind === 'v10' && existingDt.api && typeof existingDt.api.page === 'function') {
            existingDt.api.page(pageIndex).draw('page');
            return true;
          }
          if (existingDt.kind === 'v9' && existingDt.dt && typeof existingDt.dt.fnPageChange === 'function') {
            existingDt.dt.fnPageChange(pageIndex);
            return true;
          }
        } catch (e) {}
      }
      // Fallback: click exact or nearest page button inside .dataTables_paginate.
      const scope = sec.wrapper || sec.container;
      const buttons = queryAllSafe(
        scope,
        '.dataTables_paginate a, .dataTables_paginate button',
      );
      const wantLabel = String(pageIndex + 1);
      const exact = buttons.find(
        (b) => String(b.innerText || b.textContent || '').trim() === wantLabel,
      );
      if (exact && typeof exact.click === 'function') {
        exact.click();
        return true;
      }
      let bestBtn = null;
      let bestDist = Infinity;
      for (let i = 0; i < buttons.length; i++) {
        const txt = String(buttons[i].innerText || buttons[i].textContent || '').trim();
        if (!/^\\d+$/.test(txt)) continue;
        const idx = Number(txt) - 1;
        if (idx === curPage) continue;
        const dist = Math.abs(idx - pageIndex);
        if (dist < bestDist) {
          bestDist = dist;
          bestBtn = buttons[i];
        }
      }
      if (bestBtn && typeof bestBtn.click === 'function') {
        bestBtn.click();
        return true;
      }
      return false;
    };

    for (let hop = 0; hop < 8; hop++) {
      if (shouldAbort && shouldAbort()) return null;
      const before = getRiwayatPageMeta(sec);
      if (before && before.page === targetPage) return before;
      const prevInfo = sec.infoEl
        ? String(sec.infoEl.innerText || sec.infoEl.textContent || '').trim()
        : '';
      const baseAjax = getAjaxActive();
      const startDraw = riwayatDrawSeq;
      const startSend = ajaxSendSeq;
      const startComplete = ajaxCompleteSeq;
      if (!triggerPage(targetPage, before ? before.page : -1)) return getRiwayatPageMeta(sec);
      await waitRiwayatDraw(sec, prevInfo, startDraw, startSend, startComplete, baseAjax, shouldAbort);
      const after = getRiwayatPageMeta(sec);
      if (!after || after.page === targetPage) return after;
      if (before && after.page === before.page) return after;
    }
    return getRiwayatPageMeta(sec);
  }

  /**
   * Shared Konseling counter across both background fetch() and DOM fallback.
   * Jumps backward from the very last page over each non-Konseling Poli group
   * using its sequential per-Poli No, then binary-searches the final boundary.
   */
  async function findKonselingCount(meta0, page0Rows, fetchPage, shouldAbort) {
    if (!meta0) return null;
    if (meta0.total === 0) return 0;

    if (meta0.pages <= 1 || page0Rows.length >= meta0.total) {
      let lastNo = 0;
      let count = 0;
      for (let i = 0; i < page0Rows.length; i++) {
        if (page0Rows[i].isKonseling) {
          count += 1;
          if (page0Rows[i].no !== null && page0Rows[i].no > lastNo) {
            lastNo = page0Rows[i].no;
          }
        }
      }
      return lastNo || count;
    }

    // Fast path: if the already-loaded page ends Konseling before another Poli starts.
    if (page0Rows.length > 0) {
      let lastK0 = -1;
      let maxKNo0 = 0;
      for (let i = 0; i < page0Rows.length; i++) {
        if (page0Rows[i].isKonseling) {
          lastK0 = i;
          if (page0Rows[i].no !== null && page0Rows[i].no > maxKNo0) {
            maxKNo0 = page0Rows[i].no;
          }
        }
      }
      if (lastK0 >= 0 && lastK0 < page0Rows.length - 1) {
        return maxKNo0 > 0 ? maxKNo0 : meta0.start + lastK0 + 1;
      }
    }

    const totalPages = meta0.pages;
    const pageLen = meta0.length > 0 ? meta0.length : 15;
    const pageCache = {};
    pageCache[meta0.page] = { meta: meta0, rows: page0Rows };
    const loadPage = async (pageIdx) => {
      if (pageCache[pageIdx]) return pageCache[pageIdx];
      const res = await fetchPage(pageIdx);
      if (res && res.meta) pageCache[pageIdx] = res;
      return res;
    };

    const visited = {};
    let highestNoKonselingPage = totalPages;
    let bestKonselingPage = -1;
    let bestKonselingNo = null;
    let targetPage = totalPages - 1;

    // Phase 1: Jump backward from the very last page using per-Poli sequential No.
    let reachedStart = false;
    for (let step = 0; step < 12; step++) {
      if (shouldAbort && shouldAbort()) return null;
      if (targetPage < 0) {
        reachedStart = true;
        break;
      }
      if (targetPage >= totalPages || visited[targetPage]) break;
      visited[targetPage] = true;

      const loaded = await loadPage(targetPage);
      if (shouldAbort && shouldAbort()) return null;
      if (!loaded || !loaded.meta || loaded.meta.page !== targetPage) break;

      const meta = loaded.meta;
      const rows = loaded.rows || [];
      if (!rows.length) break;

      let lastKIdx = -1;
      let maxKNo = 0;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].isKonseling) {
          lastKIdx = i;
          if (rows[i].no !== null && rows[i].no > maxKNo) maxKNo = rows[i].no;
        }
      }

      if (lastKIdx >= 0) {
        bestKonselingPage = targetPage;
        bestKonselingNo = maxKNo > 0 ? maxKNo : meta.start + lastKIdx + 1;
        if (lastKIdx < rows.length - 1 || targetPage + 1 >= highestNoKonselingPage) {
          return bestKonselingNo;
        }
        break;
      }

      if (targetPage < highestNoKonselingPage) highestNoKonselingPage = targetPage;
      const firstNo = rows[0].no;
      const firstEntry1Based = meta.start + 1;
      if (firstNo !== null && firstNo > 0) {
        const prevGroupEnd = firstEntry1Based - firstNo;
        if (prevGroupEnd <= 0) {
          // Verify page 0 (already cached in bg mode) before returning 0 in case of deleted-row gaps.
          const cached0 = pageCache[0];
          if (cached0 && cached0.rows && cached0.rows.some((r) => r.isKonseling)) {
            targetPage = targetPage > 1 ? Math.floor(targetPage / 2) : 0;
            continue;
          }
          if (cached0 && cached0.rows && cached0.rows.length && cached0.rows[0].poli === rows[0].poli) {
            return 0;
          }
          return 0;
        }
        let nextPage = Math.floor((prevGroupEnd - 1) / pageLen);
        if (nextPage >= targetPage) nextPage = targetPage - 1;
        targetPage = nextPage;
      } else {
        targetPage -= 1;
      }
      if (targetPage < 0) {
        reachedStart = true;
        break;
      }
    }

    // Phase 2: Binary search forward in (bestKonselingPage .. highestNoKonselingPage - 1].
    if (bestKonselingPage >= 0) {
      let lo = bestKonselingPage;
      let hi = highestNoKonselingPage - 1;
      for (let guard = 0; guard < 8 && lo < hi; guard++) {
        if (shouldAbort && shouldAbort()) return null;
        const mid = hi - lo <= 2 ? lo + 1 : Math.floor((lo + hi + 1) / 2);
        const loaded = await loadPage(mid);
        if (shouldAbort && shouldAbort()) return null;
        if (!loaded || !loaded.meta || loaded.meta.page !== mid) break;
        const meta = loaded.meta;
        const rows = loaded.rows || [];
        let lastKIdx = -1;
        let maxKNo = 0;
        for (let i = 0; i < rows.length; i++) {
          if (rows[i].isKonseling) {
            lastKIdx = i;
            if (rows[i].no !== null && rows[i].no > maxKNo) maxKNo = rows[i].no;
          }
        }
        if (lastKIdx >= 0) {
          bestKonselingPage = mid;
          bestKonselingNo = maxKNo > 0 ? maxKNo : meta.start + lastKIdx + 1;
          if (lastKIdx < rows.length - 1) return bestKonselingNo;
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return bestKonselingNo;
    }

    return reachedStart ? 0 : null;
  }

  async function locateLastKonselingCount(sec, shouldAbort) {
    const meta0 = getRiwayatPageMeta(sec);
    if (!meta0) return null;
    const firstPageRows = parseRiwayatVisibleRows(sec);
    return findKonselingCount(
      meta0,
      firstPageRows,
      async (pageIdx) => {
        const meta = await goToRiwayatPage(sec, pageIdx, shouldAbort);
        if (!meta) return null;
        return { meta: meta, rows: parseRiwayatVisibleRows(sec) };
      },
      shouldAbort,
    );
  }

  // ---- Background (DOM-free) Riwayat fetch using native window.fetch() ----
  function decodeQueryPart(s) {
    try {
      return decodeURIComponent(String(s || '').replace(/\\+/g, ' '));
    } catch (e) {
      return String(s || '');
    }
  }

  function parseQueryPairs(qs) {
    const out = [];
    const raw = String(qs || '').replace(/^\\?/, '');
    if (!raw) return out;
    const parts = raw.split('&');
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      const eq = parts[i].indexOf('=');
      if (eq < 0) {
        out.push([decodeQueryPart(parts[i]), '']);
      } else {
        out.push([decodeQueryPart(parts[i].slice(0, eq)), decodeQueryPart(parts[i].slice(eq + 1))]);
      }
    }
    return out;
  }

  function flattenParams(val, prefix, out) {
    const pairs = out || [];
    if (val === null || val === undefined) return pairs;
    if (typeof val === 'string') {
      const parsed = parseQueryPairs(val);
      for (let i = 0; i < parsed.length; i++) pairs.push(parsed[i]);
      return pairs;
    }
    if (Array.isArray(val)) {
      // Handle jQuery serializeArray() [{name, value}] at root level.
      if (!prefix && val.length && val[0] && typeof val[0] === 'object' && 'name' in val[0]) {
        for (let i = 0; i < val.length; i++) {
          if (val[i] && val[i].name !== undefined) {
            pairs.push([String(val[i].name), val[i].value == null ? '' : String(val[i].value)]);
          }
        }
        return pairs;
      }
      for (let i = 0; i < val.length; i++) {
        const item = val[i];
        const key = prefix ? prefix + '[' + (typeof item === 'object' && item !== null ? i : '') + ']' : String(i);
        if (item !== null && typeof item === 'object') {
          flattenParams(item, key, pairs);
        } else {
          pairs.push([key, item == null ? '' : String(item)]);
        }
      }
      return pairs;
    }
    if (typeof val === 'object') {
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = val[k];
        if (typeof v === 'function') continue;
        const fullKey = prefix ? prefix + '[' + k + ']' : k;
        if (v !== null && typeof v === 'object') {
          flattenParams(v, fullKey, pairs);
        } else {
          pairs.push([fullKey, v == null ? '' : String(v)]);
        }
      }
    }
    return pairs;
  }

  function encodePairs(pairs) {
    const parts = [];
    for (let i = 0; i < pairs.length; i++) {
      parts.push(encodeURIComponent(pairs[i][0]) + '=' + encodeURIComponent(pairs[i][1]));
    }
    return parts.join('&');
  }

  function isDtBuiltinKey(key) {
    return /^(draw|start|length|_|columns\\[|order\\[|search\\[|iDisplayStart|iDisplayLength|sEcho|sSearch|iSortCol|sSortDir|bSearchable|bSortable|mDataProp|sColumns|iColumns|iSortingCols)/i.test(
      key,
    );
  }

  function extractParamKeyFromFn(fnSrc, elId) {
    if (!fnSrc || !elId) return null;
    const patterns = [
      new RegExp('\\\\.([A-Za-z0-9_$]+)\\\\s*=[^;\\\\n]*' + elId),
      new RegExp('\\\\[[\\x27"]([^\\x27"]+)[\\x27"]\\\\]\\\\s*=[^;\\\\n]*' + elId),
      new RegExp('[\\x27"]?([A-Za-z0-9_$-]+)[\\x27"]?\\\\s*:[^,\\\\n}]*' + elId),
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = patterns[i].exec(fnSrc);
      if (m && m[1] && !isDtBuiltinKey(m[1])) return m[1];
    }
    return null;
  }

  function loadCachedBgConfig() {
    try {
      if (typeof window.sessionStorage === 'undefined') return null;
      const raw = window.sessionStorage.getItem(BG_CFG_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.baseUrl || (!parsed.dateKey && !parsed.urlDateMode)) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function saveCachedBgConfig(cfg) {
    try {
      if (typeof window.sessionStorage !== 'undefined' && cfg) {
        window.sessionStorage.setItem(BG_CFG_STORAGE_KEY, JSON.stringify(cfg));
      }
    } catch (e) {}
  }

  function resolveUrlAbsolute(rawUrl) {
    if (!rawUrl) return '';
    try {
      if (typeof URL === 'function' && window.location && window.location.href) {
        return new URL(rawUrl, window.location.href).href;
      }
    } catch (e) {}
    return rawUrl;
  }

  function buildBgRiwayatConfig() {
    if (typeof window.fetch !== 'function') return null;
    const sec = findRiwayatSection();
    const existingDt = sec && sec.table ? getExistingDataTable(sec.table) : null;
    const api = existingDt && existingDt.kind === 'v10' ? existingDt.api : null;
    const settings = api && typeof api.settings === 'function' ? api.settings()[0] : null;
    const ajaxCfg = settings ? settings.ajax : null;
    const ajaxDataFnSrc = ajaxCfg && typeof ajaxCfg.data === 'function' ? String(ajaxCfg.data) : '';

    let rawUrl = '';
    if (capturedRiwayatAjax && capturedRiwayatAjax.url) {
      rawUrl = capturedRiwayatAjax.url;
    } else if (api && api.ajax && typeof api.ajax.url === 'function') {
      try {
        const u = api.ajax.url();
        if (typeof u === 'string' && u) rawUrl = u;
      } catch (e) {}
    }
    if (!rawUrl && typeof ajaxCfg === 'string') rawUrl = ajaxCfg;
    if (!rawUrl && ajaxCfg && typeof ajaxCfg.url === 'string') rawUrl = ajaxCfg.url;
    if (!rawUrl) return loadCachedBgConfig();

    const absUrl = resolveUrlAbsolute(rawUrl);
    const qIdx = absUrl.indexOf('?');
    const baseUrl = qIdx >= 0 ? absUrl.slice(0, qIdx) : absUrl;
    const urlQueryPairs = qIdx >= 0 ? parseQueryPairs(absUrl.slice(qIdx + 1)) : [];

    const method = String(
      (capturedRiwayatAjax && capturedRiwayatAjax.method) ||
        (ajaxCfg && (ajaxCfg.type || ajaxCfg.method)) ||
        (settings && settings.sServerMethod) ||
        'GET',
    ).toUpperCase();

    let basePairs = urlQueryPairs.slice();
    const capturedBase =
      capturedRiwayatAjax && capturedRiwayatAjax.url
        ? resolveUrlAbsolute(capturedRiwayatAjax.url).split('?')[0]
        : '';
    if (capturedRiwayatAjax && capturedBase === baseUrl && capturedRiwayatAjax.data) {
      const capPairs = flattenParams(capturedRiwayatAjax.data);
      for (let i = 0; i < capPairs.length; i++) basePairs.push(capPairs[i]);
    } else {
      let dtParams = null;
      if (api && api.ajax && typeof api.ajax.params === 'function') {
        try { dtParams = api.ajax.params(); } catch (e) {}
      }
      if (!dtParams && settings && settings.oAjaxData) {
        dtParams = settings.oAjaxData;
      }
      if (!dtParams && ajaxCfg && typeof ajaxCfg.data === 'function') {
        try {
          const cols = (settings && Array.isArray(settings.aoColumns) ? settings.aoColumns : []).map(
            (c, idx) => ({
              data: typeof c.mData === 'string' || typeof c.mData === 'number' ? c.mData : idx,
              name: c.sName || '',
              searchable: c.bSearchable !== false,
              orderable: c.bSortable !== false,
              search: { value: '', regex: false },
            }),
          );
          const seed = {
            draw: 1,
            columns: cols,
            order: [],
            start: 0,
            length: (settings && settings._iDisplayLength > 0) ? settings._iDisplayLength : 15,
            search: { value: '', regex: false },
          };
          const out = ajaxCfg.data(seed);
          dtParams = out && typeof out === 'object' ? out : seed;
        } catch (e) {}
      }
      if (dtParams) {
        const dtPairs = flattenParams(dtParams);
        for (let i = 0; i < dtPairs.length; i++) basePairs.push(dtPairs[i]);
      }
    }

    if (basePairs.length === 0) {
      const cached = loadCachedBgConfig();
      if (cached) return cached;
    }

    const domDate =
      (capturedRiwayatAjax && capturedRiwayatAjax.domDate) ||
      (sec && sec.dateInput && String(sec.dateInput.value || '').trim()) ||
      '';
    const domIso = parsePcareDateToIso(domDate);
    const domKunj =
      (capturedRiwayatAjax && capturedRiwayatAjax.domKunj) ||
      (sec && sec.jenisSelect && String(sec.jenisSelect.value || '').trim()) ||
      '';
    const sehatVal = (sec && sec.sehatOptionVal !== null && sec.sehatOptionVal !== undefined)
      ? String(sec.sehatOptionVal)
      : '0';

    const findPair = (key) => {
      for (let i = 0; i < basePairs.length; i++) {
        if (basePairs[i][0] === key) return basePairs[i];
      }
      return null;
    };

    // Detect dateKey and format ('dmy' vs 'iso').
    let dateKey = extractParamKeyFromFn(ajaxDataFnSrc, 'bulanRiwayat');
    let dateFmt = 'dmy';
    let urlDateMode = false;
    if (dateKey) {
      const p = findPair(dateKey);
      if (p && /^\\d{4}-\\d{2}-\\d{2}$/.test(p[1])) dateFmt = 'iso';
    }
    if (!dateKey) {
      for (let i = 0; i < basePairs.length; i++) {
        const k = basePairs[i][0];
        const v = String(basePairs[i][1] || '').trim();
        if (isDtBuiltinKey(k)) continue;
        if (domDate && v === domDate) {
          dateKey = k;
          dateFmt = /^\\d{4}-\\d{2}-\\d{2}$/.test(v) ? 'iso' : 'dmy';
          break;
        }
        if (domIso && v === domIso) {
          dateKey = k;
          dateFmt = 'iso';
          break;
        }
      }
    }
    if (!dateKey) {
      for (let i = 0; i < basePairs.length; i++) {
        const k = basePairs[i][0];
        const v = String(basePairs[i][1] || '').trim();
        if (isDtBuiltinKey(k)) continue;
        if (/^\\d{2}-\\d{2}-\\d{4}$/.test(v)) {
          dateKey = k;
          dateFmt = 'dmy';
          break;
        }
        if (/^\\d{4}-\\d{2}-\\d{2}$/.test(v)) {
          dateKey = k;
          dateFmt = 'iso';
          break;
        }
      }
    }
    if (!dateKey) {
      for (let i = 0; i < basePairs.length; i++) {
        const k = basePairs[i][0];
        if (!isDtBuiltinKey(k) && /tgl|tanggal|bulan|date/i.test(k)) {
          dateKey = k;
          dateFmt = /^\\d{4}-\\d{2}-\\d{2}$/.test(String(basePairs[i][1] || '')) ? 'iso' : 'dmy';
          break;
        }
      }
    }
    if (!dateKey) {
      if ((domDate && baseUrl.indexOf(domDate) >= 0) || /\\/\\d{2}-\\d{2}-\\d{4}(?:\\/|$)/.test(baseUrl)) {
        urlDateMode = true;
        dateFmt = 'dmy';
      } else if ((domIso && baseUrl.indexOf(domIso) >= 0) || /\\/\\d{4}-\\d{2}-\\d{2}(?:\\/|$)/.test(baseUrl)) {
        urlDateMode = true;
        dateFmt = 'iso';
      }
    }
    if (!dateKey && !urlDateMode) return loadCachedBgConfig();

    // Detect kunjKey (Kunjungan Sehat filter parameter).
    let kunjKey = extractParamKeyFromFn(ajaxDataFnSrc, 'kunjSakitRiwayat');
    if (!kunjKey) {
      for (let i = 0; i < basePairs.length; i++) {
        const k = basePairs[i][0];
        if (k === dateKey || isDtBuiltinKey(k)) continue;
        if (/kunj|sakit|sehat|jns|jenis/i.test(k)) {
          kunjKey = k;
          break;
        }
      }
    }
    if (!kunjKey && domKunj && /^(0|1|0,1|true|false)$/i.test(domKunj)) {
      for (let i = 0; i < basePairs.length; i++) {
        const k = basePairs[i][0];
        if (k === dateKey || isDtBuiltinKey(k)) continue;
        if (String(basePairs[i][1] || '').trim() === domKunj) {
          kunjKey = k;
          break;
        }
      }
    }
    if (!kunjKey && domKunj && domKunj !== sehatVal) {
      return loadCachedBgConfig();
    }

    const legacyDt = !!findPair('iDisplayStart');
    const startKey = legacyDt ? 'iDisplayStart' : 'start';
    const lengthKey = legacyDt ? 'iDisplayLength' : 'length';
    const drawKey = legacyDt ? 'sEcho' : 'draw';
    const lenPair = findPair(lengthKey);
    const parsedLen = lenPair ? Number(lenPair[1]) : 15;
    const pageLen = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : 15;

    const headers = sec ? readRiwayatHeaders(sec) : [];
    let noCol = headers.findIndex((h) => /^no\\.?$/i.test(h));
    if (noCol < 0) noCol = 0;
    let poliCol = headers.findIndex((h) => /poli|kegiatan/i.test(h));
    if (poliCol < 0) poliCol = 5;

    let noField = null;
    let poliField = null;
    if (settings && Array.isArray(settings.aoColumns)) {
      const cNo = settings.aoColumns[noCol];
      if (cNo && (typeof cNo.mData === 'string' || typeof cNo.mData === 'number')) {
        noField = cNo.mData;
      }
      const cPoli = settings.aoColumns[poliCol];
      if (cPoli && (typeof cPoli.mData === 'string' || typeof cPoli.mData === 'number')) {
        poliField = cPoli.mData;
      }
    }

    const reqHeaders = {};
    const jq = window.jQuery || window.$;
    const headerSources = [
      jq && jq.ajaxSettings && jq.ajaxSettings.headers,
      ajaxCfg && ajaxCfg.headers,
      capturedRiwayatAjax && capturedRiwayatAjax.headers,
    ];
    for (let sIdx = 0; sIdx < headerSources.length; sIdx++) {
      const src = headerSources[sIdx];
      if (!src || typeof src !== 'object') continue;
      const hk = Object.keys(src);
      for (let j = 0; j < hk.length; j++) {
        if (typeof src[hk[j]] === 'string') reqHeaders[hk[j]] = src[hk[j]];
      }
    }

    const cfg = {
      baseUrl: baseUrl,
      method: method,
      basePairs: basePairs,
      contentType: (capturedRiwayatAjax && capturedRiwayatAjax.contentType) || '',
      headers: reqHeaders,
      dateKey: dateKey || null,
      dateFmt: dateFmt,
      urlDateMode: urlDateMode,
      kunjKey: kunjKey || null,
      sehatVal: sehatVal,
      startKey: startKey,
      lengthKey: lengthKey,
      drawKey: drawKey,
      pageLen: pageLen,
      dataSrc: ajaxCfg && typeof ajaxCfg.dataSrc === 'string' ? ajaxCfg.dataSrc : '',
      noCol: noCol,
      poliCol: poliCol,
      noField: noField,
      poliField: poliField,
    };
    saveCachedBgConfig(cfg);
    return cfg;
  }

  function readRowProp(row, path) {
    if (row === null || row === undefined || path === null || path === undefined) return undefined;
    if (typeof path === 'number') return row[path];
    if (typeof path === 'string' && path) {
      if (path in row) return row[path];
      const parts = path.split('.');
      let cur = row;
      for (let i = 0; i < parts.length; i++) {
        if (cur === null || cur === undefined) return undefined;
        cur = cur[parts[i]];
      }
      return cur;
    }
    return undefined;
  }

  function resolveDataSrc(json, dataSrc) {
    if (Array.isArray(json)) return json;
    if (!json || typeof json !== 'object') return null;
    if (dataSrc) {
      const resolved = readRowProp(json, dataSrc);
      if (Array.isArray(resolved)) return resolved;
    }
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.aaData)) return json.aaData;
    return null;
  }

  function parseJsonRiwayatRows(rawRows, cfg) {
    const out = [];
    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      if (!row) continue;
      let rawNo;
      let rawPoli;
      if (Array.isArray(row)) {
        rawNo = row[typeof cfg.noField === 'number' ? cfg.noField : cfg.noCol];
        rawPoli = row[typeof cfg.poliField === 'number' ? cfg.poliField : cfg.poliCol];
        if (rawPoli === undefined) rawPoli = row.join(' ');
      } else if (typeof row === 'object') {
        rawNo = readRowProp(row, cfg.noField);
        if (rawNo === undefined) {
          rawNo =
            row.noUrut !== undefined
              ? row.noUrut
              : row.no !== undefined
                ? row.no
                : row.nomor !== undefined
                  ? row.nomor
                  : row.noAntrian !== undefined
                    ? row.noAntrian
                    : row.urut;
        }
        rawPoli = readRowProp(row, cfg.poliField);
        if (rawPoli === undefined) {
          rawPoli =
            (row.poli && (row.poli.nmPoli || row.poli.nama)) ||
            row.nmPoli ||
            row.poliKegiatan ||
            row.kegiatan ||
            JSON.stringify(row);
        }
      } else {
        rawPoli = String(row);
      }
      const noClean = String(rawNo !== undefined && rawNo !== null ? rawNo : '').replace(/<[^>]*>/g, '');
      const noNum = Number(noClean.replace(/\\D/g, ''));
      const poliText = String(rawPoli !== undefined && rawPoli !== null ? rawPoli : '')
        .replace(/<[^>]*>/g, '')
        .trim();
      out.push({
        no: Number.isFinite(noNum) && noNum > 0 ? noNum : null,
        poli: poliText,
        isKonseling: /\\bkonseling\\b/i.test(poliText),
      });
    }
    return out;
  }

  async function fetchBgRiwayatPage(cfg, isoDate, pageIndex, drawNum) {
    const start = pageIndex * cfg.pageLen;
    const dateVal = cfg.dateFmt === 'iso' ? isoDate : formatTanggal(isoDate);
    const pairs = [];
    const seen = {};
    const setOrPush = (k, v) => {
      if (!k) return;
      seen[k] = true;
      for (let i = 0; i < pairs.length; i++) {
        if (pairs[i][0] === k) {
          pairs[i][1] = String(v);
          return;
        }
      }
      pairs.push([k, String(v)]);
    };

    for (let i = 0; i < cfg.basePairs.length; i++) {
      const k = cfg.basePairs[i][0];
      let v = cfg.basePairs[i][1];
      if (k === 'search[value]' || k === 'sSearch' || /^columns\\[\\d+\\]\\[search\\]\\[value\\]$/.test(k)) {
        v = '';
      } else if (k === '_') {
        v = String(Date.now());
      }
      pairs.push([k, v]);
    }
    if (cfg.dateKey) setOrPush(cfg.dateKey, dateVal);
    if (cfg.kunjKey) setOrPush(cfg.kunjKey, cfg.sehatVal);
    setOrPush(cfg.startKey, start);
    setOrPush(cfg.lengthKey, cfg.pageLen);
    setOrPush(cfg.drawKey, drawNum);
    void seen;

    let targetUrl = cfg.baseUrl;
    if (cfg.urlDateMode) {
      targetUrl = targetUrl.replace(
        cfg.dateFmt === 'iso' ? /\\d{4}-\\d{2}-\\d{2}/ : /\\d{2}-\\d{2}-\\d{4}/,
        dateVal,
      );
    }

    const headers = Object.assign(
      {
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
      },
      cfg.headers || {},
    );
    const init = {
      method: cfg.method,
      credentials: 'include',
      cache: 'no-store',
      headers: headers,
    };
    const encoded = encodePairs(pairs);
    if (cfg.method === 'GET') {
      if (encoded) targetUrl = targetUrl + (targetUrl.indexOf('?') >= 0 ? '&' : '?') + encoded;
    } else {
      headers['Content-Type'] =
        cfg.contentType || 'application/x-www-form-urlencoded; charset=UTF-8';
      init.body = encoded;
    }

    let timer = null;
    let ctrl = null;
    if (typeof AbortController === 'function') {
      ctrl = new AbortController();
      init.signal = ctrl.signal;
      timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 12000);
    }
    try {
      const resp = await window.fetch(targetUrl, init);
      if (!resp) return { ok: false };
      if (resp.status === 401 || resp.status === 403) return { ok: false, authError: true };
      if (!resp.ok) return { ok: false, status: resp.status };
      const text = await resp.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (e) {
        return { ok: false, authError: /<html|login|masuk/i.test(text) };
      }
      const rawRows = resolveDataSrc(json, cfg.dataSrc);
      if (!Array.isArray(rawRows)) return { ok: false };
      const totalCandidates = [
        json && json.recordsFiltered,
        json && json.recordsTotal,
        json && json.iTotalDisplayRecords,
        json && json.iTotalRecords,
      ];
      let total = null;
      for (let i = 0; i < totalCandidates.length; i++) {
        const n = Number(totalCandidates[i]);
        if (totalCandidates[i] !== undefined && totalCandidates[i] !== null && Number.isFinite(n) && n >= 0) {
          total = n;
          break;
        }
      }
      if (total === null) total = rawRows.length;
      const rows = parseJsonRiwayatRows(rawRows, cfg);
      const meta = {
        page: pageIndex,
        pages: total > 0 ? Math.ceil(total / cfg.pageLen) : 0,
        start: start,
        end: Math.min(total, start + rawRows.length),
        length: cfg.pageLen,
        total: total,
      };
      return { ok: true, meta: meta, rows: rows, rawLen: rawRows.length };
    } catch (e) {
      return { ok: false };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchBgRiwayatForDate(cfg, isoDate, shouldAbort) {
    const p0 = await fetchBgRiwayatPage(cfg, isoDate, 0, ++bgDrawSeq);
    if (shouldAbort && shouldAbort()) return { ok: false, cancelled: true };
    if (!p0 || !p0.ok) return p0 || { ok: false };
    let authError = false;
    const konseling = await findKonselingCount(
      p0.meta,
      p0.rows,
      async (pageIdx) => {
        const res = await fetchBgRiwayatPage(cfg, isoDate, pageIdx, ++bgDrawSeq);
        if (res && res.authError) authError = true;
        return res && res.ok ? { meta: res.meta, rows: res.rows } : null;
      },
      shouldAbort,
    );
    if (authError) return { ok: false, authError: true };
    if (shouldAbort && shouldAbort()) return { ok: false, cancelled: true };
    return {
      ok: true,
      summary: {
        date: isoDate,
        total: p0.meta.total,
        konseling: konseling,
      },
    };
  }

  async function fetchSingleRiwayat(sec, isoDate, shouldAbort, resolveKonseling) {
    const jq = window.jQuery || window.$;
    if (isoDate && sec.dateInput) {
      const formatted = formatTanggal(isoDate);
      sec.dateInput.value = formatted;
      if (jq && typeof jq === 'function') {
        try {
          const $inp = jq(sec.dateInput);
          if (typeof $inp.datepicker === 'function') $inp.datepicker('update', formatted);
          $inp.trigger('change');
        } catch (e) {
          sec.dateInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else {
        sec.dateInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    if (sec.sehatOptionVal !== null && sec.jenisSelect.value !== sec.sehatOptionVal) {
      sec.jenisSelect.value = sec.sehatOptionVal;
      if (jq && typeof jq === 'function') {
        try { jq(sec.jenisSelect).trigger('change'); } catch (e) {}
      } else {
        sec.jenisSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    const prevInfo = sec.infoEl
      ? String(sec.infoEl.innerText || sec.infoEl.textContent || '').trim()
      : '';
    const baseAjax = getAjaxActive();
    const startDraw = riwayatDrawSeq;
    const startSend = ajaxSendSeq;
    const startComplete = ajaxCompleteSeq;
    if (sec.refreshBtn && !isButtonDisabled(sec.refreshBtn)) {
      sec.refreshBtn.click();
    }

    await waitRiwayatDraw(sec, prevInfo, startDraw, startSend, startComplete, baseAjax, shouldAbort);
    if (shouldAbort && shouldAbort()) return null;

    const freshSec = findRiwayatSection() || sec;
    const summary = readRiwayatSummary();
    if (!summary) return null;
    if (resolveKonseling !== false && summary.konseling === null && summary.total > 0) {
      const exactKonseling = await locateLastKonselingCount(freshSec, shouldAbort);
      if (shouldAbort && shouldAbort()) return null;
      if (exactKonseling !== null) {
        summary.konseling = exactKonseling;
      }
    }
    return summary;
  }

  async function checkRiwayatForDate(reqId, isoDate) {
    try {
      const bgCfg = buildBgRiwayatConfig();
      if (bgCfg && isoDate) {
        const bgRes = await fetchBgRiwayatForDate(bgCfg, isoDate, null);
        if (bgRes && bgRes.ok && bgRes.summary) {
          post({
            type: 'riwayatCount',
            date: bgRes.summary.date,
            total: bgRes.summary.total,
            konseling: bgRes.summary.konseling,
          });
          post({
            type: 'riwayatResult',
            id: reqId,
            ok: true,
            date: bgRes.summary.date,
            total: bgRes.summary.total,
            konseling: bgRes.summary.konseling,
          });
          return;
        }
      }
      const sec = findRiwayatSection();
      if (!sec) {
        post({
          type: 'riwayatResult',
          id: reqId,
          ok: false,
          error: 'Open Pendaftaran Pasien page first.',
        });
        return;
      }
      const summary = await fetchSingleRiwayat(sec, isoDate, null);
      if (!summary) {
        post({
          type: 'riwayatResult',
          id: reqId,
          ok: false,
          error: 'Could not read Riwayat count. Scroll down to Riwayat Pendaftaran Peserta and tap Refresh.',
        });
        return;
      }
      lastRiwayatSig = summary.date + ':' + summary.total + ':' + summary.konseling;
      post({
        type: 'riwayatCount',
        date: summary.date,
        total: summary.total,
        konseling: summary.konseling,
      });
      post({
        type: 'riwayatResult',
        id: reqId,
        ok: true,
        date: summary.date,
        total: summary.total,
        konseling: summary.konseling,
      });
    } catch (e) {
      post({
        type: 'riwayatResult',
        id: reqId,
        ok: false,
        error: String((e && e.message) || e || 'Failed to read Riwayat'),
      });
    }
  }

  async function scanRiwayatDates(reqId, isoDates) {
    if (riwayatScanActive) {
      post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: 0, error: 'Scan already running.' });
      return;
    }
    const list = Array.isArray(isoDates) ? isoDates.filter((d) => typeof d === 'string') : [];
    riwayatScanActive = true;
    riwayatScanCancelled = false;
    let scanned = 0;

    try {
      // Prefer pure background fetch() using the DataTable's AJAX template (never touches visible DOM).
      let bgCfg = buildBgRiwayatConfig();
      if (!bgCfg && typeof window.fetch === 'function' && findRiwayatSection()) {
        const waitEnd = Date.now() + 1800;
        while (!bgCfg && Date.now() < waitEnd && !riwayatScanCancelled) {
          await sleep(150);
          bgCfg = buildBgRiwayatConfig();
        }
      }

      if (bgCfg) {
        riwayatScanMode = 'bg';
        for (let i = 0; i < list.length; i++) {
          if (riwayatScanCancelled) {
            post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: scanned, cancelled: true });
            return;
          }
          const iso = list[i];
          post({ type: 'riwayatScanProgress', id: reqId, done: i + 1, total: list.length, date: iso });
          const res = await fetchBgRiwayatForDate(bgCfg, iso, () => riwayatScanCancelled);
          if (riwayatScanCancelled) {
            post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: scanned, cancelled: true });
            return;
          }
          if (res && res.authError) {
            post({
              type: 'riwayatScanDone',
              id: reqId,
              ok: false,
              scanned: scanned,
              error: 'PCARE session expired — sign in again to sync.',
            });
            return;
          }
          if (res && res.ok && res.summary) {
            scanned += 1;
            post({
              type: 'riwayatCount',
              date: res.summary.date,
              total: res.summary.total,
              konseling: res.summary.konseling,
            });
          }
          if (i + 1 < list.length) {
            await sleep(120);
          }
        }
        post({ type: 'riwayatScanDone', id: reqId, ok: scanned > 0 || list.length === 0, scanned: scanned });
        return;
      }

      // Fallback when page has no AJAX DataTable config (only allowed while paused).
      const sec = findRiwayatSection();
      if (!sec || !sec.dateInput || !sec.refreshBtn) {
        post({
          type: 'riwayatScanDone',
          id: reqId,
          ok: false,
          scanned: 0,
          noSection: true,
          error: 'Open Pendaftaran Pasien once to enable background sync.',
        });
        return;
      }
      if (running) {
        post({
          type: 'riwayatScanDone',
          id: reqId,
          ok: false,
          scanned: 0,
          error: 'Background sync not ready yet — wait a moment or pause automation.',
        });
        return;
      }

      riwayatScanMode = 'dom';
      const origDateValue = String(sec.dateInput.value || '').trim();
      for (let i = 0; i < list.length; i++) {
        if (riwayatScanCancelled || running) {
          post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: scanned, cancelled: true });
          return;
        }
        const curSec = findRiwayatSection();
        if (!curSec || !curSec.dateInput) {
          post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: scanned, noSection: true });
          return;
        }
        const iso = list[i];
        post({ type: 'riwayatScanProgress', id: reqId, done: i + 1, total: list.length, date: iso });
        const summary = await fetchSingleRiwayat(curSec, iso, () => riwayatScanCancelled || running);
        if (riwayatScanCancelled || running) {
          post({ type: 'riwayatScanDone', id: reqId, ok: false, scanned: scanned, cancelled: true });
          return;
        }
        if (summary) {
          scanned += 1;
          lastRiwayatSig = summary.date + ':' + summary.total + ':' + summary.konseling;
          post({
            type: 'riwayatCount',
            date: summary.date,
            total: summary.total,
            konseling: summary.konseling,
          });
        }
        if (i + 1 < list.length) {
          await sleep(180);
        }
      }
      // Restore the originally shown Riwayat date after finishing the DOM batch scan.
      const endSec = findRiwayatSection();
      if (endSec && endSec.dateInput && origDateValue && endSec.dateInput.value !== origDateValue) {
        const origIso = parsePcareDateToIso(origDateValue);
        if (origIso && !riwayatScanCancelled && !running) {
          await fetchSingleRiwayat(endSec, origIso, () => riwayatScanCancelled || running, false);
        }
      }
      post({ type: 'riwayatScanDone', id: reqId, ok: true, scanned: scanned });
    } catch (e) {
      post({
        type: 'riwayatScanDone',
        id: reqId,
        ok: false,
        scanned: scanned,
        error: String((e && e.message) || e || 'Riwayat scan failed'),
      });
    } finally {
      riwayatScanActive = false;
      riwayatScanMode = null;
    }
  }

  // ---- form writes ----
  function findVisibleById(id) {
    const matches = queryAllSafe(document, '[id="' + id + '"]');
    const vis = matches.find(isVisible);
    return vis || matches[0] || document.getElementById(id);
  }

  function setField(id, val) {
    const matches = queryAllSafe(document, '[id="' + id + '"]');
    const targets = matches.length ? matches : [document.getElementById(id)].filter(Boolean);
    targets.forEach((el) => {
      el.value = val;
      try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  function visibleAlerts() {
    return queryAllSafe(
      document,
      '.alert, .notify, .toast, .noty_text, .ui-pnotify-text, .ajs-message, .gritter-item, .iziToast-message, .swal-modal, [role="alert"]',
    )
      .filter(isVisible)
      .map((el) => (el.innerText || el.textContent || '').trim())
      .filter(Boolean);
  }

  const CAPTCHA_TEXT_RE = /CAPTCHA|TURNSTILE|CLOUDFLARE|RECAPTCHA|HUMAN|ROBOT|BUKAN ROBOT|VERIFIKASI KEAMANAN|VERIFIKASI PENGUNJUNG|VERIFY YOU ARE HUMAN|CHALLENGE/i;
  const CAPTCHA_FAIL_RE = /TIDAK|GAGAL|ERROR|INVALID|EXPIRED|KADALUARSA|BELUM|KOSONG|REQUIRED|MISSING|FAILED/i;
  const CAPTCHA_OK_RE = /BERHASIL|SUKSES|SUCCESS|TERVERIFIKASI|VERIFIED/i;
  const REFRESH_TEXT_RE = /REFRESH|MUAT ULANG|RELOAD|SESI HABIS|SESSION EXPIRED|HALAMAN.*KADALUARSA|KADALUARSA.*HALAMAN/i;
  const BLOCKED_ALERT_RE = /TIDAK|ERROR|GAGAL|NOT FOUND|DUPLIKAT|SUDAH TERDAFTAR|SUDAH DILAYANI/;
  const BLOCKED_MODAL_RE = /TIDAK TERDAFTAR|TIDAK AKTIF|NON[\\s-]*AKTIF|TIDAK DITEMUKAN|TIDAK DIKENAL|SUDAH TERDAFTAR|SUDAH DILAYANI|DUPLIKAT|PHK|DIBERHENTIKAN|MENINGGAL|TUNGGAKAN|BUKAN PESERTA|FASKES LAIN|PPK LAIN|TIDAK VALID|TIDAK SESUAI/i;
  const NOTICE_POPUP_RE = /PAKTA INTEGRITAS|APLIKASI HFIS|MASA BERLAKU SIP|PEMBAYARAN KAPITASI|SEGERA PERBARUI DATA SIP|BELUM ENTRI PELAYANAN|BELUM DILAKUKAN ENTRI DATA PELAYANAN|PENGENTRIAN DATA PELAYANAN PASIEN/i;
  const INFO_BANNER_RE = /SKRINING RIWAYAT KESEHATAN|TINDAK LANJUT SKRINING|PAKTA INTEGRITAS|APLIKASI HFIS|MASA BERLAKU SIP|PEMBAYARAN KAPITASI|SEGERA PERBARUI DATA SIP|BELUM ENTRI PELAYANAN|BELUM DILAKUKAN ENTRI DATA PELAYANAN|PENGENTRIAN DATA PELAYANAN PASIEN/i;
  const CAPTCHA_MODAL_SEL = '.modal.in, .modal.show, .bootbox, .swal2-container, .sweet-alert, .ui-dialog, [role="dialog"]';
  const TURNSTILE_WIDGET_SEL = '.cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"]';
  const RECAPTCHA_WIDGET_SEL = '.g-recaptcha, iframe[src*="recaptcha"]';
  const TEXT_CAPTCHA_SEL = '.BDC_CaptchaDiv, iframe[src*="captcha"], iframe[src*="Captcha"], img[src*="BotDetect"], img[src*="captcha"], img[src*="Captcha"], input:not([type="hidden"])[id*="captcha"], input:not([type="hidden"])[id*="Captcha"], input:not([type="hidden"])[name*="captcha"], input:not([type="hidden"])[name*="Captcha"]';

  function isActiveTextCaptcha(el) {
    if (!isVisible(el)) return false;
    const idOrName = (el.id || '') + ' ' + (el.name || '');
    return !/\\bcaptcha(mode|provider)\\b/i.test(idOrName);
  }

  function queryAllSafe(root, sel) {
    try {
      return [...(root || document).querySelectorAll(sel)];
    } catch (e) {
      return [];
    }
  }

  function isVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return false;
    if (typeof window.getComputedStyle === 'function') {
      try {
        const cs = window.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) return false;
      } catch (e) {}
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && r.width === 0 && r.height === 0) return false;
    }
    return true;
  }

  function isContainerVisible(el) {
    if (!el) return false;
    let node = el.type === 'hidden' ? el.parentElement : el;
    while (node && node !== document.body && node !== document.documentElement) {
      if (!isVisible(node)) return false;
      node = node.parentElement;
    }
    return true;
  }

  function isCaptchaContainer(el) {
    if (!el) return false;
    const meta = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
    if (/captcha|turnstile|recaptcha/i.test(meta)) return true;
    if (
      el.querySelector &&
      (el.querySelector('input[name="cf-turnstile-response"], textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]') ||
        el.querySelector(TURNSTILE_WIDGET_SEL) ||
        el.querySelector(RECAPTCHA_WIDGET_SEL) ||
        el.querySelector(TEXT_CAPTCHA_SEL))
    ) {
      return true;
    }
    return CAPTCHA_TEXT_RE.test(el.innerText || el.textContent || '');
  }

  function findCaptchaModal() {
    return queryAllSafe(document, CAPTCHA_MODAL_SEL)
      .find((m) => isVisible(m) && isCaptchaContainer(m)) || null;
  }

  function readTokenFromInputs(inputs, allowTurnstileGlobal) {
    for (let i = inputs.length - 1; i >= 0; i--) {
      const v = String(inputs[i].value || '').trim();
      if (v) return v;
    }
    if (allowTurnstileGlobal && window.turnstile && typeof window.turnstile.getResponse === 'function') {
      try {
        const res = window.turnstile.getResponse();
        if (res) return String(res).trim();
      } catch (e) {}
    }
    return '';
  }

  function getCaptchaState(rejectedToken) {
    const modal = findCaptchaModal();
    if (modal) {
      const modalInputs = queryAllSafe(
        modal,
        'input[name="cf-turnstile-response"], textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]',
      );
      return {
        pending: true,
        modal: modal,
        hasWidget: true,
        token: readTokenFromInputs(modalInputs, false),
      };
    }

    const tsInputs = queryAllSafe(document, 'input[name="cf-turnstile-response"]').filter(isContainerVisible);
    if (!tsInputs.length && document.querySelector) {
      const single = document.querySelector('input[name="cf-turnstile-response"]');
      if (single && isContainerVisible(single)) tsInputs.push(single);
    }
    const hasVisibleTs = queryAllSafe(document, TURNSTILE_WIDGET_SEL).some(isVisible);
    if (tsInputs.length || hasVisibleTs) {
      const token = readTokenFromInputs(tsInputs, true);
      const pending = !token || (rejectedToken !== null && token === rejectedToken);
      return { pending: pending, modal: null, hasWidget: true, token: token };
    }

    const rcInputs = queryAllSafe(
      document,
      'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"]',
    ).filter(isContainerVisible);
    const hasVisibleRc = queryAllSafe(document, RECAPTCHA_WIDGET_SEL).some(isVisible);
    if (rcInputs.length || hasVisibleRc) {
      const token = readTokenFromInputs(rcInputs, false);
      const pending = !token || (rejectedToken !== null && token === rejectedToken);
      return { pending: pending, modal: null, hasWidget: true, token: token };
    }

    if (queryAllSafe(document, TEXT_CAPTCHA_SEL).some(isActiveTextCaptcha)) {
      return { pending: true, modal: null, hasWidget: true, token: '' };
    }

    return { pending: false, modal: null, hasWidget: false, token: '' };
  }

  function findBlockedModal() {
    return queryAllSafe(document, '.modal.in, .modal.show, .bootbox, .swal2-container, .sweet-alert, [role="dialog"]')
      .find((m) => {
        if (!isVisible(m) || isCaptchaContainer(m)) return false;
        const txt = String(m.innerText || m.textContent || '');
        if (!txt || REFRESH_TEXT_RE.test(txt) || CAPTCHA_TEXT_RE.test(txt) || NOTICE_POPUP_RE.test(txt)) {
          return false;
        }
        return BLOCKED_MODAL_RE.test(txt.toUpperCase());
      }) || null;
  }

  function dismissBlockedModal(modal) {
    if (!modal) return;
    const okBtn =
      modal.querySelector &&
      modal.querySelector(
        'button[data-bb-handler="ok"], .bootbox-accept, .btn-primary, .btn-default, .swal2-confirm, .close',
      );
    if (okBtn && typeof okBtn.click === 'function') {
      try { okBtn.click(); } catch (e) {}
    }
    try { modal.remove(); } catch (e) {}
    [...document.querySelectorAll('.modal-backdrop')].forEach((b) => {
      try { b.remove(); } catch (e) {}
    });
    document.body.classList.remove('modal-open');
  }

  function readForbiddenXhr(xhr) {
    if (!xhr || xhr.readyState !== 4 || xhr.status !== 403) return '';
    const j = xhr.responseJSON;
    const metaMsg = j && j.metaData && j.metaData.message ? String(j.metaData.message).trim() : '';
    if (metaMsg) return metaMsg;
    const body = String(xhr.responseText || '').replace(/\\s+/g, ' ').trim();
    return body && !/^</.test(body) ? body : 'HTTP 403 Forbidden';
  }

  // ---- search waiter (CAPTCHA + blocked-number detection) ----
  async function waitSearch(num, prevCard, initialBaseAjax) {
    // #btnCariPeserta was just clicked; cap retries & CAPTCHA cycles so mobile never loops forever.
    let nextClickAt = Date.now() + 10000;
    let searchBaseAjax = typeof initialBaseAjax === 'number' ? initialBaseAjax : getAjaxActive();
    let searchRetries = 0;
    let captchaCycles = 0;
    let wasCaptchaPending = false;
    let sawCaptchaWidget = false;
    let rejectedToken = null;
    let idleTicks = 0;

    while (true) {
      if (abortReason) return abortReason;
      if (!findVisibleById('txtnokartu') || !findVisibleById('btnCariPeserta')) {
        return 'navigated';
      }

      // PCARE's SharedJS errorHandler crashes on plain-text HTTP 403 ("Akses username diblokir"),
      // preventing ajaxComplete and hiding the error on screen; inspect the XHR directly.
      const blocked403 = readForbiddenXhr(lastSearchXhr);
      if (blocked403) {
        forbiddenMessage = blocked403;
        lastSearchXhr = null;
        return 'forbidden';
      }

      // Check alerts and blocked-participant modals BEFORE accepting found.ok:
      // PCARE populates participant labels even for inactive (PHK/DIBERHENTIKAN) cards.
      const alertEls = [...document.querySelectorAll('.alert, .notify')].filter(isVisible);
      let sawNewCaptchaAlert = false;
      let sawRefreshAlert = false;
      let sawCaptchaRefreshAlert = false;
      const nonCaptchaTexts = [];
      alertEls.forEach((el) => {
        const text = (el.innerText || '').trim();
        if (!text || INFO_BANNER_RE.test(text)) return;
        if (REFRESH_TEXT_RE.test(text)) {
          if (CAPTCHA_TEXT_RE.test(text)) sawCaptchaRefreshAlert = true;
          else sawRefreshAlert = true;
          return;
        }
        if (CAPTCHA_TEXT_RE.test(text)) {
          const isFailureOrPrompt = CAPTCHA_FAIL_RE.test(text) || !CAPTCHA_OK_RE.test(text);
          if (isFailureOrPrompt && !el.__pcareSeenCaptcha) {
            el.__pcareSeenCaptcha = true;
            sawNewCaptchaAlert = true;
          }
          return;
        }
        nonCaptchaTexts.push(text);
      });
      if (sawCaptchaRefreshAlert) return 'refresh-manual';
      if (sawRefreshAlert) return 'refresh';

      const joined = nonCaptchaTexts.join(' | ').toUpperCase();
      if (BLOCKED_ALERT_RE.test(joined)) {
        alertEls.forEach((el) => {
          if (!INFO_BANNER_RE.test(el.innerText || '')) el.remove();
        });
        return 'blocked';
      }

      const openSearchModals = queryAllSafe(document, '.modal.in, .modal.show, .bootbox, .swal2-container, .sweet-alert')
        .filter((m) => isVisible(m) && !isCaptchaContainer(m));
      if (openSearchModals.some((m) => NOTICE_POPUP_RE.test(m.innerText || m.textContent || ''))) {
        dismissNoticePopups();
      }
      if (openSearchModals.some((m) => REFRESH_TEXT_RE.test(m.innerText || m.textContent || ''))) {
        return 'refresh';
      }

      const blocking = findBlockedModal();
      if (blocking) {
        dismissBlockedModal(blocking);
        return 'blocked';
      }

      const captcha = getCaptchaState(rejectedToken);

      if (!captcha.modal) {
        const found = isParticipantFound(num, prevCard);
        if (found.ok) return 'ok';
      }

      // PCareTurnstile consumes a pooled token and calls turnstile.reset() while getPeserta
      // is already in flight; don't mistake that background refill for a blocking human check.
      const searchInFlight = !!(
        lastSearchXhr &&
        lastSearchXhr.readyState > 0 &&
        lastSearchXhr.readyState < 4 &&
        Date.now() - lastSearchSentAt < 15000
      );
      if (searchInFlight && !captcha.modal && !sawNewCaptchaAlert) {
        status('Searching…');
        await sleep(250);
        continue;
      }

      if (captcha.pending || sawNewCaptchaAlert) {
        wasCaptchaPending = true;
        idleTicks = 0;
        if (captcha.hasWidget) {
          sawCaptchaWidget = true;
          if (sawNewCaptchaAlert) rejectedToken = captcha.token;
        } else if (sawNewCaptchaAlert) {
          nextClickAt = Date.now() + 10000;
        }
        status('Solve the human check…');
        await sleep(250);
        continue;
      }

      if (wasCaptchaPending && sawCaptchaWidget) {
        // CAPTCHA just succeeded; give PCARE's callback 2s to load the participant before clicking Search once.
        wasCaptchaPending = false;
        sawCaptchaWidget = false;
        rejectedToken = null;
        captchaCycles += 1;
        if (captchaCycles >= 3) {
          logSearchTimeout('captchaCycles', searchRetries, captchaCycles, idleTicks);
          return 'timeout';
        }
        idleTicks = 0;
        status('Searching…');
        searchBaseAjax = getAjaxActive();
        nextClickAt = Date.now() + 2000;
      } else if (!uiHeld && Date.now() >= nextClickAt) {
        // Don't double-click Search while the previous search AJAX is still in flight on slow mobile.
        if (getAjaxActive() > searchBaseAjax && Date.now() < nextClickAt + 5000) {
          idleTicks += 1;
          await sleep(250);
          continue;
        }
        if (searchRetries >= 2) {
          logSearchTimeout('searchRetries', searchRetries, captchaCycles, idleTicks);
          return 'timeout';
        }
        searchRetries += 1;
        status('Searching…');
        lastSearchXhr = null;
        lastSearchSentAt = 0;
        searchBaseAjax = getAjaxActive();
        const searchBtn = findVisibleById('btnCariPeserta');
        if (searchBtn && !searchBtn.disabled) searchBtn.click();
        nextClickAt = Date.now() + 10000;
      }

      if (!uiHeld) idleTicks += 1;
      if (idleTicks >= 100) {
        logSearchTimeout('idleTicks', searchRetries, captchaCycles, idleTicks);
        return 'timeout';
      }
      await sleep(250);
    }
  }

  function logSearchTimeout(why, retries, cycles, ticks) {
    try {
      const cEl = findVisibleById('lblnokartu');
      const nEl = findVisibleById('lblnmpst');
      const btn = findVisibleById('btnCariPeserta');
      const radios = queryAllSafe(document, 'input[name="kunjSakitF"]');
      const rEn = radios.some((r) => !r.disabled);
      const cap = getCaptchaState(null);
      const al = visibleAlerts().map((t) => t.slice(0, 60)).join(' | ');
      const md = queryAllSafe(document, '.modal.in, .modal.show, .bootbox, [role="dialog"]')
        .filter(isVisible)
        .map((m) => String(m.innerText || m.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80))
        .join(' | ');
      log(
        'Search timeout(' + why + ') r=' + retries + ' c=' + cycles + ' t=' + ticks +
        ' ajax=' + getAjaxActive() + ' last=' + (lastAjaxInfo || '-') +
        ' btnDis=' + isButtonDisabled(btn) + ' rEn=' + rEn +
        ' cardLen=' + String((cEl && (cEl.innerText || cEl.textContent || cEl.value)) || '').trim().length +
        ' nameLen=' + String((nEl && (nEl.innerText || nEl.textContent || nEl.value)) || '').trim().length +
        ' cap=' + cap.pending + '/' + cap.hasWidget + '/' + (cap.token ? cap.token.length : 0) +
        (al ? ' alerts=[' + al + ']' : '') +
        (md ? ' modals=[' + md + ']' : ''),
      );
    } catch (e) {}
  }

  // ---- participant verification ----
  function isParticipantFound(num, prevCard) {
    const cardEl = findVisibleById('lblnokartu');
    const nameEl = findVisibleById('lblnmpst');
    const card = cardEl ? (cardEl.innerText || cardEl.textContent || cardEl.value || '') : '';
    const name = nameEl ? (nameEl.innerText || nameEl.textContent || nameEl.value || '') : '';
    const radios = queryAllSafe(document, 'input[name="kunjSakitF"]');
    const radioEnabled = radios.length
      ? radios.some((r) => !r.disabled)
      : !!(document.querySelector('input[name="kunjSakitF"]') && !document.querySelector('input[name="kunjSakitF"]').disabled);
    const cardDigits = card.replace(/\\D/g, '');
    const numDigits = String(num).replace(/\\D/g, '');
    const cardTrim = cardDigits.replace(/^0+/, '');
    const numTrim = numDigits.replace(/^0+/, '');
    const cardMatches =
      !!numDigits &&
      (cardDigits === numDigits ||
        cardDigits.indexOf(numDigits) === 0 ||
        (!!numTrim && cardTrim === numTrim));
    const cardChanged =
      prevCard !== undefined && !!cardDigits && cardDigits !== String(prevCard).replace(/\\D/g, '');
    const nameOk = name.trim().length > 1 && name.trim() !== '-';
    return {
      ok: radioEnabled && (cardMatches || cardChanged) && nameOk,
      card: card.trim(),
      name: name.trim(),
    };
  }

  async function verifyParticipant(num, prevCard) {
    for (let i = 0; i < 25; i++) {
      const s = isParticipantFound(num, prevCard);
      if (s.ok) return s;
      await sleep(8);
    }
    return isParticipantFound(num, prevCard);
  }

  // ---- options (Sehat + Promotif Preventif tkp50 + Poli 021) ----
  const PROMO_RE = /promotif[\\s&\\/-]*(?:dan\\s*)?preventif|preventif[\\s&\\/-]*(?:dan\\s*)?promotif/i;
  const escapeCss = (s) => (window.CSS && typeof window.CSS.escape === 'function'
    ? window.CSS.escape(s)
    : String(s).replace(/([^\\w-])/g, '\\\\$1'));

  function findPromotifRadio() {
    let disabledFallback = null;
    for (const r of document.querySelectorAll('input[type="radio"]')) {
      let text = '';
      if (r.id) {
        const l = document.querySelector('label[for="' + escapeCss(r.id) + '"]');
        if (l) text += ' ' + (l.innerText || '');
      }
      const row = r.closest('label');
      if (row) text += ' ' + (row.innerText || '');
      else if (r.parentElement) text += ' ' + (r.parentElement.innerText || '').slice(0, 200);
      if (PROMO_RE.test(text) || /promotif|preventif/i.test(r.value || '')) {
        if (!r.disabled) return r;
        if (!disabledFallback) disabledFallback = r;
      }
    }
    return disabledFallback;
  }

  function forceCheck(r) {
    if (!r) return false;
    if (r.checked && !r.disabled) return true;
    if (r.disabled) {
      r.disabled = false;
      r.removeAttribute('disabled');
    }
    r.click();
    if (!r.checked) {
      const row = r.closest('label') ||
        (r.id ? document.querySelector('label[for="' + escapeCss(r.id) + '"]') : null);
      if (row) row.click();
    }
    if (!r.checked) {
      r.checked = true;
      r.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return !!r.checked;
  }

  async function fastOptions() {
    const out = { sehat: false, promotif: false, poli: false };

    const sehatDl = Date.now() + 3000;
    while (Date.now() < sehatDl) {
      if (abortReason) return out;
      const s = document.querySelector('input[name="kunjSakitF"][value="false"]');
      if (s && !s.disabled) {
        if (!s.checked) s.click();
        out.sehat = !!s.checked;
        if (out.sehat) break;
      }
      await sleep(50);
    }

    const promoDl = Date.now() + 4000;
    while (Date.now() < promoDl) {
      if (abortReason) return out;
      if (forceCheck(document.getElementById('tkp50') || findPromotifRadio())) {
        out.promotif = true;
        break;
      }
      await sleep(50);
    }

    await sleep(150); // let the page's own scripts settle, then re-verify
    const sFinal = document.querySelector('input[name="kunjSakitF"][value="false"]');
    if (sFinal && !sFinal.disabled && !sFinal.checked) forceCheck(sFinal);
    const pFinal = document.getElementById('tkp50') || findPromotifRadio();
    if (pFinal && !pFinal.checked) forceCheck(pFinal);

    const poliDl = Date.now() + 6000;
    while (Date.now() < poliDl) {
      if (abortReason) return out;
      const sel = document.getElementById('poli');
      if (sel && !sel.disabled && sel.querySelector("option[value='021']")) {
        if (sel.value === '021') {
          out.poli = true;
          return out;
        }
        sel.value = '021';
        if (window.jQuery) {
          try { window.jQuery(sel).trigger('change'); } catch (e) {}
        } else {
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await sleep(20);
        if (sel.value === '021') {
          out.poli = true;
          return out;
        }
      }
      await sleep(50);
    }
    const selFinal = document.getElementById('poli');
    out.poli = !!(selFinal && selFinal.value === '021');
    return out;
  }

  function isOutsideModal(el) {
    return !(el && el.closest && el.closest('.modal, .bootbox, .swal2-container'));
  }

  function findSimpanButton() {
    // Prefer a visible form button outside modals when responsive templates duplicate IDs.
    const primary = queryAllSafe(document, '[id="btnSimpanPendaftaran"]')
      .find((el) => isVisible(el) && isOutsideModal(el));
    if (primary) return primary;
    const secondary = queryAllSafe(document, '[id="btnSimpan"]')
      .find((el) => isVisible(el) && isOutsideModal(el));
    if (secondary) return secondary;
    const direct = document.getElementById('btnSimpanPendaftaran');
    if (direct && isVisible(direct) && isOutsideModal(direct)) return direct;
    const txtnokartu = document.getElementById('txtnokartu');
    const scope =
      document.getElementById('insertPendaftaran') ||
      (txtnokartu && txtnokartu.closest ? txtnokartu.closest('form') : null) ||
      document;
    const visibleByText = queryAllSafe(scope, 'button, input[type="submit"], input[type="button"], a.btn')
      .find((el) => {
        if (!isVisible(el) || !isOutsideModal(el)) return false;
        const label = String(el.innerText || el.textContent || el.value || '').trim();
        return /^simpan\\b/i.test(label);
      });
    return visibleByText || direct || null;
  }

  function isButtonDisabled(btn) {
    if (!btn) return true;
    if (btn.disabled) return true;
    if (btn.getAttribute && btn.getAttribute('aria-disabled') === 'true') return true;
    if (btn.classList && btn.classList.contains('disabled')) return true;
    return false;
  }

  function getAjaxActive() {
    const jq = window.jQuery || window.$;
    return jq && typeof jq.active === 'number' && jq.active > 0 ? jq.active : 0;
  }

  /** Waits (bounded) only for AJAX calls started above baseline, never blocking on stuck background polls. */
  async function waitAjaxDelta(baseline, timeoutMs) {
    const dl = Date.now() + (timeoutMs || 2500);
    while (Date.now() < dl) {
      if (abortReason) return;
      if (getAjaxActive() <= baseline) return;
      await sleep(50);
    }
  }

  async function waitSimpanButton(timeoutMs) {
    const dl = Date.now() + (timeoutMs || 3000);
    while (Date.now() < dl) {
      if (abortReason) return null;
      const btn = findSimpanButton();
      if (btn && !isButtonDisabled(btn)) return btn;
      await sleep(50);
    }
    return findSimpanButton();
  }

  function isNikModalOpen(modal) {
    if (!modal) return false;
    if (modal.classList && (modal.classList.contains('in') || modal.classList.contains('show'))) {
      return true;
    }
    if (modal.classList && modal.classList.contains('modal')) return false;
    return isVisible(modal);
  }

  function dismissNoticePopups() {
    const candidates = queryAllSafe(
      document,
      '.alert, .notify, .toast, .ui-pnotify, .gritter-item, .iziToast, .modal, .modal.in, .modal.show, .bootbox, .swal2-container, .sweet-alert, .ui-dialog, [role="alert"], [role="dialog"]',
    );
    // Also inspect any container holding a visible .close / data-dismiss button (for custom banners).
    const closeBtns = queryAllSafe(
      document,
      'button.close, a.close, .close, [data-dismiss="alert"], [data-dismiss="modal"], .btn-close',
    );
    for (let i = 0; i < closeBtns.length; i++) {
      const box =
        (closeBtns[i].closest &&
          (closeBtns[i].closest(
            '.modal, .bootbox, .swal2-container, .sweet-alert, .ui-dialog, .alert, .notify, .panel, .box, .card',
          ) ||
            closeBtns[i].parentElement)) ||
        closeBtns[i].parentElement;
      if (box && candidates.indexOf(box) === -1) candidates.push(box);
    }

    let dismissed = false;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el || !isVisible(el)) continue;
      if (isCaptchaContainer(el)) continue;
      if (el.querySelector && el.querySelector('#txtnokartu')) continue;
      const text = String(el.innerText || el.textContent || '').trim();
      if (!text || !NOTICE_POPUP_RE.test(text)) continue;

      const okBtn = queryAllSafe(el, 'button, a.btn, input[type="button"]').find((b) =>
        /^(ok|oke|tutup|close)$/i.test(String(b.innerText || b.textContent || b.value || '').trim()),
      );
      const closeEl =
        okBtn ||
        (el.querySelector &&
          el.querySelector(
            'button.close, a.close, .close, [data-dismiss="alert"], [data-dismiss="modal"], .btn-close',
          ));
      if (closeEl && typeof closeEl.click === 'function') {
        try { closeEl.click(); } catch (e) {}
      }
      if (isVisible(el) && typeof el.remove === 'function') {
        try { el.remove(); } catch (e) {}
      }
      dismissed = true;
    }

    if (dismissed) {
      const anyModalOpen = queryAllSafe(document, '.modal, .modal.in, .modal.show, .bootbox').some(isVisible);
      if (!anyModalOpen) {
        queryAllSafe(document, '.modal-backdrop').forEach((b) => {
          try { b.remove(); } catch (e) {}
        });
        if (document.body && document.body.classList) {
          document.body.classList.remove('modal-open');
        }
      }
    }
    return dismissed;
  }

  function clean() {
    let hit = dismissNoticePopups();
    const modals = [...document.querySelectorAll('.modal.in, .modal.show, .bootbox')];
    let keptCaptcha = false;
    modals.forEach((el) => {
      if (isVisible(el) && isCaptchaContainer(el)) {
        keptCaptcha = true;
        return;
      }
      el.remove();
      hit = true;
    });
    if (!keptCaptcha) {
      [...document.querySelectorAll('.modal-backdrop')].forEach((b) => { b.remove(); hit = true; });
      if (hit) document.body.classList.remove('modal-open');
    }
    return hit;
  }

  const SAVE_OK_RE = /Berhasil|Sukses|Tersimpan/i;
  const SAVE_FAIL_RE = /GAGAL|ERROR|TIDAK|DUPLIKAT|SUDAH TERDAFTAR|SUDAH DILAYANI|HARUS|WAJIB|BELUM|INVALID|PERINGATAN/i;

  function isSaveSuccessText(text) {
    return SAVE_OK_RE.test(text) && !/TIDAK|GAGAL|ERROR/i.test(text);
  }

  /** Waits if Turnstile/CAPTCHA reset after search so Simpan isn't sent with an empty token. */
  async function waitCaptchaBeforeSave() {
    const preBlocked = findBlockedModal();
    if (preBlocked) {
      dismissBlockedModal(preBlocked);
      return 'blocked';
    }
    if (!getCaptchaState(null).pending) return 'ok';
    const startedAt = Date.now();
    status('Verifying check…');
    while (true) {
      if (abortReason) return abortReason;
      const lateBlocked = findBlockedModal();
      if (lateBlocked) {
        dismissBlockedModal(lateBlocked);
        return 'blocked';
      }
      if (!getCaptchaState(null).pending) {
        // Brief settle for Turnstile's callback to update page state.
        await sleep(350);
        return 'ok';
      }
      if (Date.now() - startedAt >= 4000) {
        status('Solve the human check…');
      }
      await sleep(200);
    }
  }

  // ---- success waiter (handles NIK modal + Antrean confirm + alerts/modals concurrently) ----
  async function waitSuccess(btn, preSaveAjax) {
    const dl = Date.now() + 15000;
    let lastNikClick = 0;
    let lastAntreanClick = 0;
    let lastOpenModalText = '';

    while (Date.now() < dl) {
      if (abortReason) return { ok: false, aborted: true, reason: abortReason };

      const saveBlocked403 = readForbiddenXhr(lastSaveXhr);
      if (saveBlocked403) {
        lastSaveXhr = null;
        return { ok: false, forbidden: saveBlocked403 };
      }

      const texts = visibleAlerts().filter((t) => !INFO_BANNER_RE.test(t));
      if (texts.length) {
        if (texts.some(isSaveSuccessText)) return { ok: true };
        if (texts.some((t) => REFRESH_TEXT_RE.test(t))) return { ok: false, refresh: true };
        const errText = texts.find((t) => !CAPTCHA_TEXT_RE.test(t) && SAVE_FAIL_RE.test(t));
        if (errText) return { ok: false, reason: 'Alert: ' + errText };
      }

      const nikModal = document.getElementById('updateNIK_modal');
      const nikBtn = document.getElementById('batalNIKSubmit_btn');
      if (nikModal && nikBtn && isNikModalOpen(nikModal)) {
        if (Date.now() - lastNikClick > 800) {
          nikBtn.click();
          lastNikClick = Date.now();
        }
        await sleep(50);
        continue;
      }

      const antrean = queryAllSafe(document, '.bootbox')
        .find((m) => isVisible(m) && /antrean online/i.test(m.innerText || m.textContent || ''));
      if (antrean) {
        if (Date.now() - lastAntreanClick > 800) {
          const confirmBtn = antrean.querySelector('.btn-warning');
          if (confirmBtn) confirmBtn.click();
          lastAntreanClick = Date.now();
        }
        await sleep(50);
        continue;
      }

      const openModals = queryAllSafe(document, '.modal.in, .modal.show, .bootbox, .swal2-container, .sweet-alert')
        .filter((m) => isVisible(m) && m.id !== 'updateNIK_modal' && !isCaptchaContainer(m));
      lastOpenModalText = '';
      for (let i = 0; i < openModals.length; i++) {
        const mText = String(openModals[i].innerText || openModals[i].textContent || '').trim();
        if (!mText || /antrean online/i.test(mText)) continue;
        if (NOTICE_POPUP_RE.test(mText)) {
          dismissNoticePopups();
          continue;
        }
        lastOpenModalText = mText;
        if (isSaveSuccessText(mText)) return { ok: true };
        if (REFRESH_TEXT_RE.test(mText)) return { ok: false, refresh: true };
        if (/GAGAL|ERROR|TIDAK DAPAT|TIDAK VALID|SUDAH TERDAFTAR|SUDAH DILAYANI|DUPLIKAT/i.test(mText)) {
          return { ok: false, reason: 'Modal: ' + mText };
        }
      }

      const validation = queryAllSafe(
        document,
        '#insertPendaftaran div.error, #insertPendaftaran label.error, #insertPendaftaran span.error',
      )
        .filter(isVisible)
        .map((el) => (el.innerText || el.textContent || '').trim())
        .filter(Boolean);
      if (validation.length) {
        return { ok: false, reason: 'Validation: ' + validation[0] };
      }

      await sleep(50);
    }
    if (lastOpenModalText) {
      return { ok: false, reason: 'Modal: ' + lastOpenModalText };
    }
    const poliVal = ((document.getElementById('poli') || {}).value || '').trim() || '-';
    const aFlag = (preSaveAjax || 0) + '>' + getAjaxActive();
    const xhrTag = lastAjaxInfo ? ' ' + lastAjaxInfo : '';
    return { ok: false, reason: 'No alert p:' + poliVal + ' a:' + aFlag + xhrTag };
  }

  function clearStaleAlerts() {
    queryAllSafe(document, '.alert, .notify')
      .filter((el) => {
        if (!isVisible(el)) return false;
        const t = (el.innerText || el.textContent || '').trim();
        return !INFO_BANNER_RE.test(t) && !CAPTCHA_TEXT_RE.test(t);
      })
      .forEach((el) => {
        try { el.remove(); } catch (e) {}
      });
  }

  async function recordSkippedNumber(num) {
    if (!num) return;
    try {
      const latest = await getState();
      const latestSkipped = latest.skipped || [];
      if (latestSkipped.indexOf(num) === -1) {
        await set('skipped', JSON.stringify([...latestSkipped, num]));
      }
    } catch (e) {}
  }

  async function waitForRefresh(reason, allowAutoReload) {
    if (allowAutoReload !== false) {
      post({ type: 'reload', reason: reason || 'PCARE requested refresh' });
    }
    status('Refresh page required');
    while (!abortReason) {
      await sleep(250);
    }
    return abortReason;
  }

  // ---- main loop ----
  async function run(initialDelayMs) {
    if (running) return;
    running = true;
    try {
      installAjaxProbe();
      clean();

      const settleMs = typeof initialDelayMs === 'number' && initialDelayMs > 0 ? initialDelayMs : 0;
      if (settleMs > 0) {
        await waitDelay(settleMs, 'Waiting for page…');
        if (abortReason === 'paused') {
          abortReason = null;
          status('PAUSED');
          return;
        }
        clean();
      }

      while (running) {
        let delay = 200;
        try {
          if (abortReason === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (abortReason === 'skipped') abortReason = null;

          const db = await getState();
          const tanggal = db.tanggal || [];
          const dateGoals = db.dateGoals || {};
          const initialGoals = db.initialGoals || {};
          delay = Number.isFinite(+db.delayMs) && +db.delayMs > 0 ? +db.delayMs : 200;

          if (abortReason === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (!tanggal.length) {
            abortReason = null;
            if (db.paused === false) await set('paused', 'true');
            status('ALL DONE');
            return;
          }
          if (db.paused !== false) {
            abortReason = null;
            status('PAUSED');
            return;
          }

          const date = tanggal[0];
          const remaining = dateGoals[date] || 0;
          if (remaining <= 0) {
            tanggal.shift();
            delete dateGoals[date];
            delete initialGoals[date];
            await set('tanggal', JSON.stringify(tanggal));
            await saveMap('dateGoals', dateGoals);
            await saveMap('initialGoals', initialGoals);
            continue;
          }
          if (!initialGoals[date] || initialGoals[date] < remaining) {
            initialGoals[date] = remaining;
            await saveMap('initialGoals', initialGoals);
          }

          if (await waitWhileHeld()) {
            continue;
          }

          if (!findVisibleById('txtnokartu') || !findVisibleById('btnCariPeserta')) {
            status('Open Pendaftaran page…');
            await sleep(500);
            continue;
          }

          status('Fetching…');
          const num = pendingNumber || (await getNum());
          if (pendingNumber !== num || lastLoadedDate !== date) reusedLoaded = false;
          pendingNumber = num;
          status('Running ' + num);

          const prevCardEl = findVisibleById('lblnokartu');
          const prevCard = ((prevCardEl && (prevCardEl.innerText || prevCardEl.textContent || prevCardEl.value)) || '').replace(/\\D/g, '');
          setField('txttanggal', formatTanggal(date));
          setField('txtnokartu', num);
          const alreadyLoaded =
            !reusedLoaded &&
            lastLoadedDate === date &&
            !findCaptchaModal() &&
            isParticipantFound(num).ok;
          let searchResult = 'ok';
          if (alreadyLoaded) {
            // Avoid a redundant #btnCariPeserta reload racing against fastOptions/Simpan on retry.
            reusedLoaded = true;
          } else {
            reusedLoaded = false;
            lastSearchXhr = null;
            lastSearchSentAt = 0;
            forbiddenMessage = '';
            const preSearchAjax = getAjaxActive();
            if (!findCaptchaModal()) {
              const wasLoadedSameCard = isParticipantFound(num).ok;
              const searchBtn = findVisibleById('btnCariPeserta');
              if (searchBtn) searchBtn.click();
              if (wasLoadedSameCard) await sleep(250);
            }
            searchResult = await waitSearch(num, prevCard, preSearchAjax);
          }
          if (searchResult === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (searchResult === 'skipped' || searchResult === 'navigated') {
            abortReason = null;
            continue;
          }
          if (searchResult === 'forbidden') {
            const msg = forbiddenMessage || 'HTTP 403 Forbidden';
            log('Blocked (403): ' + msg);
            await set('paused', 'true');
            abortReason = null;
            status('Blocked: ' + msg.slice(0, 36));
            return;
          }
          if (searchResult === 'refresh' || searchResult === 'refresh-manual') {
            const action = await waitForRefresh(
              'PCARE requested refresh',
              searchResult === 'refresh',
            );
            if (action === 'paused') {
              abortReason = null;
              status('PAUSED');
              return;
            }
            abortReason = null;
            continue;
          }
          if (searchResult === 'blocked') {
            await recordSkippedNumber(num);
            pendingNumber = null;
            cardAttempts = 0;
            reusedLoaded = false;
            lastLoadedDate = null;
            consecutiveFails = 0;
            status('Skipped blocked ' + num);
            await waitDelay(delay, 'Skipped');
            continue;
          }
          if (searchResult !== 'ok') throw new Error('Search did not complete: ' + searchResult);

          const found = await verifyParticipant(num, prevCard);
          if (!found.ok) throw new Error('Participant not confirmed after search');
          lastLoadedDate = date;
          status('Found ✓');

          clean();
          const baseAjax = getAjaxActive();
          const opts = await fastOptions();
          if (abortReason === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (abortReason === 'skipped') {
            abortReason = null;
            continue;
          }
          if (!opts.promotif) throw new Error('Promotif not selected');
          if (!opts.poli) throw new Error('Poli 021 not selected');
          status('Options ✓');

          // Wait only for AJAX started by fastOptions (never blocked by persistent background polls).
          await waitAjaxDelta(baseAjax, 2500);
          // Only clear visible alerts so hidden static alert containers remain in the DOM.
          [...document.querySelectorAll('.alert, .notify')].filter(isVisible).forEach((el) => el.remove());
          const btn = await waitSimpanButton(3000);
          if (abortReason === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (abortReason === 'skipped') {
            abortReason = null;
            continue;
          }
          if (!btn || isButtonDisabled(btn)) throw new Error('Simpan button unavailable');
          // Re-confirm Poli 021 in case an async handler reset it right before Simpan.
          const poliCheck = document.getElementById('poli');
          if (poliCheck && !poliCheck.disabled && poliCheck.value !== '021' && poliCheck.querySelector("option[value='021']")) {
            poliCheck.value = '021';
            if (window.jQuery) {
              try { window.jQuery(poliCheck).trigger('change'); } catch (e) {}
            } else {
              poliCheck.dispatchEvent(new Event('change', { bubbles: true }));
            }
            await waitAjaxDelta(baseAjax, 1500);
          }
          // Wait if Turnstile reset after search so Simpan always sends a valid token.
          const preSaveCaptcha = await waitCaptchaBeforeSave();
          if (preSaveCaptcha === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          if (preSaveCaptcha === 'skipped') {
            abortReason = null;
            continue;
          }
          if (preSaveCaptcha === 'blocked') {
            await recordSkippedNumber(num);
            pendingNumber = null;
            cardAttempts = 0;
            reusedLoaded = false;
            lastLoadedDate = null;
            consecutiveFails = 0;
            status('Skipped blocked ' + num);
            await waitDelay(delay, 'Skipped');
            continue;
          }
          // Let form change handlers settle before pressing Simpan.
          await sleep(300);
          lastAjaxInfo = '';
          lastSaveXhr = null;
          const preSaveAjax = getAjaxActive();
          status('Saving…');
          if (
            !uiHeld &&
            typeof btn.focus === 'function' &&
            (!document.hasFocus || document.hasFocus())
          ) {
            try { btn.focus(); } catch (e) {}
          }
          if (typeof window.MouseEvent === 'function' && typeof btn.dispatchEvent === 'function') {
            try {
              btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
            } catch (e) {}
          }
          btn.click();

          const saveOutcome = await waitSuccess(btn, preSaveAjax);
          if (saveOutcome.aborted) {
            if (abortReason === 'paused') {
              abortReason = null;
              status('PAUSED');
              return;
            }
            abortReason = null;
            continue;
          }
          if (saveOutcome.forbidden) {
            log('Blocked on save (403): ' + saveOutcome.forbidden);
            await set('paused', 'true');
            abortReason = null;
            status('Blocked: ' + saveOutcome.forbidden.slice(0, 36));
            return;
          }
          if (saveOutcome.refresh) {
            const action = await waitForRefresh('PCARE requested refresh on save');
            if (action === 'paused') {
              abortReason = null;
              status('PAUSED');
              return;
            }
            abortReason = null;
            continue;
          }
          if (!saveOutcome.ok) throw new Error(saveOutcome.reason || 'No success alert');
          clean();

          // Re-read fresh state so dates added/removed while running aren't wiped.
          const latest = await getState();
          const latestTanggal = latest.tanggal || [];
          const latestGoals = latest.dateGoals || {};
          if (latestTanggal.indexOf(date) !== -1) {
            const currentRemaining = Number.isFinite(+latestGoals[date]) ? +latestGoals[date] : remaining;
            latestGoals[date] = Math.max(0, currentRemaining - 1);
            await saveMap('dateGoals', latestGoals);
          }
          pendingNumber = null;
          cardAttempts = 0;
          reusedLoaded = false;
          lastLoadedDate = null;
          consecutiveFails = 0;
          post({ type: 'recordSaved', date: date });
          status('Saved!');
          await waitDelay(delay, 'Saved');
        } catch (e) {
          if (abortReason === 'paused') {
            abortReason = null;
            status('PAUSED');
            return;
          }
          consecutiveFails += 1;
          const reason = String((e && e.message) || e || 'Retry').replace(/\\s+/g, ' ').trim();
          const shortReason = reason.length > 48 ? reason.slice(0, 47) + '…' : reason;
          console.error('Bot Error:', e);
          log('Engine error: ' + reason);
          if (pendingNumber) {
            cardAttempts += 1;
          }
          if (consecutiveFails >= 3 && !getCaptchaState(null).pending) {
            if (pendingNumber && cardAttempts >= 2) {
              await recordSkippedNumber(pendingNumber);
              pendingNumber = null;
              cardAttempts = 0;
              reusedLoaded = false;
              lastLoadedDate = null;
            }
            consecutiveFails = 0;
            status('Auto-reloading…');
            post({ type: 'reload', reason: 'Repeated failures: ' + shortReason });
            await sleep(4000);
            continue;
          }
          if (pendingNumber && cardAttempts >= 2) {
            const failedNum = pendingNumber;
            await recordSkippedNumber(failedNum);
            pendingNumber = null;
            cardAttempts = 0;
            reusedLoaded = false;
            lastLoadedDate = null;
            status('Skipped failed ' + failedNum);
            clean();
            clearStaleAlerts();
            await waitDelay(delay, 'Skipped');
            continue;
          }
          status('Failed: ' + shortReason);
          clean();
          clearStaleAlerts();
          await waitDelay(delay, 'Failed: ' + shortReason);
        }
      }
    } finally {
      running = false;
    }
  }

  window.PCareCore = {
    start: (initialDelayMs) => {
      if (riwayatScanMode === 'dom') riwayatScanCancelled = true;
      abortReason = null;
      lastStatus = null;
      cardAttempts = 0;
      consecutiveFails = 0;
      set('paused', 'false')
        .then(() => { if (abortReason !== 'paused') run(initialDelayMs); })
        .catch((e) => console.error('Start failed:', e));
    },
    pause: () => {
      abortReason = 'paused';
      lastStatus = null;
      cardAttempts = 0;
      consecutiveFails = 0;
      set('paused', 'true').catch((e) => console.error('Pause failed:', e));
      status('PAUSED');
    },
    __announce: () => { signalReady(); },
    checkRiwayat: (reqId, isoDate) => {
      void checkRiwayatForDate(reqId, isoDate);
    },
    scanRiwayatDates: (reqId, isoDates) => {
      void scanRiwayatDates(reqId, isoDates);
    },
    cancelRiwayatScan: () => {
      riwayatScanCancelled = true;
    },
    setHold: (flag) => {
      uiHeld = !!flag;
      if (!uiHeld && lastStatus === 'Waiting (editing)…') lastStatus = null;
    },
    skip: async (alreadyRotated) => {
      try {
        lastStatus = null;
        cardAttempts = 0;
        reusedLoaded = false;
        lastLoadedDate = null;
        consecutiveFails = 0;
        if (!alreadyRotated) {
          const db = await getState();
          const dates = db.tanggal || [];
          if (dates.length < 2) return;
          const first = dates.shift();
          dates.push(first);
          await set('tanggal', JSON.stringify(dates));
        }
        if (running) {
          abortReason = 'skipped';
        } else {
          const db = await getState();
          if (db.paused === false) {
            abortReason = null;
            run();
          }
        }
      } catch (e) {
        console.error('Skip failed:', e);
      }
    },
  };

  installAjaxProbe();
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('click', (ev) => {
      const t = ev && ev.target;
      if (t && t.closest && t.closest('.dataTables_paginate')) {
        scheduleRiwayatSync(250);
      }
    }, true);
  }
  signalReady();
  dismissNoticePopups();
  [350, 1000, 2200, 4000, 6000].forEach((ms) => setTimeout(dismissNoticePopups, ms));
  scheduleRiwayatSync(1200);
  if (document.readyState === 'loading') {
    const announceWhenReady = () => {
      signalReady();
      dismissNoticePopups();
    };
    document.addEventListener('DOMContentLoaded', announceWhenReady);
    window.addEventListener('load', announceWhenReady);
  }
})();`;

export const ENGINE_INJECTION = `${ENGINE_SOURCE}\ntrue;`;
