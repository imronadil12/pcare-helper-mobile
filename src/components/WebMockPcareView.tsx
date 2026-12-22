import { createElement, useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

export const MOCK_PCARE_URL =
  'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Pendaftaran';

type Props = {
  onMessage: (rawJson: string) => void;
  onReady: (injectFn: (javascript: string) => void, url: string) => void;
};

type MockWindow = Window & {
  ReactNativeWebView?: {
    __noScheme: true;
    postMessage: (data: string) => void;
  };
};

// shortcut: dev-only mock PCARE page for exercising the real compiled engine on
// web without calling live BPJS or the production card-number API.
const MOCK_PCARE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>PCARE Dev Mock</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    background: #f8f5ee;
    color: #111827;
    font-size: 13px;
  }
  .banner {
    background: #111827;
    color: #fef3c7;
    padding: 8px 14px;
    font-size: 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .banner strong { color: #5eead4; }
  .controls {
    background: #efe7d6;
    border-bottom: 1.5px solid #d6cbb5;
    padding: 8px 14px;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
  }
  .controls label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    user-select: none;
    font-size: 12px;
  }
  .page {
    padding: 14px;
    display: grid;
    gap: 12px;
    max-width: 760px;
  }
  .card {
    background: #ffffff;
    border: 1.5px solid #d6cbb5;
    border-radius: 10px;
    padding: 12px 14px;
  }
  .card h3 {
    margin: 0 0 10px;
    font-size: 14px;
    color: #0e7c6b;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-bottom: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1;
    min-width: 150px;
  }
  .field > span { font-size: 11px; color: #57534e; }
  input[type="text"], select {
    height: 34px;
    padding: 0 10px;
    border: 1.5px solid #9ca3af;
    border-radius: 6px;
    font: inherit;
    background: #fff;
  }
  input[type="text"]:disabled, select:disabled {
    background: #f3f4f6;
    color: #6b7280;
  }
  button {
    height: 34px;
    padding: 0 14px;
    border-radius: 6px;
    border: 1.5px solid #111827;
    background: #0e7c6b;
    color: #fff;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .participant {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    background: #f4ede0;
    border-radius: 6px;
    padding: 8px 10px;
    margin-bottom: 10px;
  }
  .radios {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-bottom: 10px;
  }
  .radios label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .turnstile-box {
    display: none;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border: 2px dashed #d97706;
    background: #fef3c7;
    border-radius: 8px;
    margin-bottom: 10px;
  }
  .turnstile-box.visible { display: flex; }
  .alert {
    padding: 8px 12px;
    border-radius: 6px;
    margin-bottom: 8px;
    font-weight: 600;
  }
  .alert-success { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
  .alert-danger { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
  div.error {
    padding: 8px 12px;
    border-radius: 6px;
    margin-bottom: 8px;
    background: #fee2e2;
    color: #991b1b;
    border: 1px solid #fca5a5;
  }
  .modal, .bootbox {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(17, 24, 39, 0.45);
    align-items: center;
    justify-content: center;
    z-index: 50;
  }
  .modal.in, .bootbox.in { display: flex; }
  .dialog {
    background: #fff;
    border: 2px solid #111827;
    border-radius: 10px;
    padding: 16px;
    width: min(320px, 90vw);
  }
  .dialog h4 { margin: 0 0 8px; }
  .dialog p { margin: 0 0 12px; color: #57534e; }
  .btn-warning { background: #d97706; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th, td {
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1px solid #e7e0d0;
  }
  th { color: #57534e; font-weight: 600; }
  .empty-row { color: #78716c; text-align: center; padding: 12px; }
</style>
</head>
<body>
  <div class="banner">
    <span><strong>DEV MOCK PCARE</strong> · Local simulator — no live BPJS or number API calls</span>
    <span id="mockCount">0 saved</span>
  </div>
  <div class="controls">
    <strong style="font-size:11px;color:#57534e;">SIMULATE:</strong>
    <label><input type="checkbox" id="simTurnstile" /> Turnstile check</label>
    <label><input type="checkbox" id="simNik" /> NIK modal</label>
    <label><input type="checkbox" id="simAntrean" /> Antrean popup</label>
    <label><input type="checkbox" id="simBlock" /> Block next</label>
    <label><input type="checkbox" id="simFail" /> Fail next save</label>
  </div>

  <div class="page">
    <form id="insertPendaftaran" class="card" onsubmit="return false;">
      <h3>Pendaftaran Pasien (Mock DOM)</h3>
      <div id="alertHost"></div>

      <div class="row">
        <div class="field">
          <span>Tanggal (#txttanggal)</span>
          <input type="text" id="txttanggal" placeholder="DD-MM-YYYY" />
        </div>
        <div class="field">
          <span>No. Kartu (#txtnokartu)</span>
          <input type="text" id="txtnokartu" placeholder="13-digit card number" />
        </div>
        <div style="align-self:flex-end;">
          <button type="button" id="btnCariPeserta">Cari</button>
        </div>
      </div>

      <input type="hidden" name="cf-turnstile-response" id="cfToken" value="dev-mock-token" />
      <div id="turnstileBox" class="turnstile-box">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600;">
          <input type="checkbox" id="turnstileCheckbox" />
          Verify you are human (dev mock)
        </label>
      </div>

      <div class="participant">
        <span>No. Kartu: <strong id="lblnokartu">-</strong></span>
        <span>Nama: <strong id="lblnmpst">-</strong></span>
      </div>

      <div class="radios">
        <label><input type="radio" name="kunjSakitF" value="true" disabled /> Kunjungan Sakit</label>
        <label><input type="radio" name="kunjSakitF" value="false" disabled /> Kunjungan Sehat</label>
        <label for="tkp50"><input type="radio" id="tkp50" name="tkp" value="50" disabled /> Promotif Preventif</label>
      </div>

      <div class="row">
        <div class="field">
          <span>Poli (#poli)</span>
          <select id="poli" disabled>
            <option value="">-- Pilih Poli --</option>
          </select>
        </div>
        <div style="align-self:flex-end;">
          <button type="button" id="btnSimpanPendaftaran" disabled>Simpan</button>
        </div>
      </div>
    </form>

    <div class="card">
      <h3>Saved in this dev session</h3>
      <table>
        <thead>
          <tr><th>#</th><th>Tanggal</th><th>No. Kartu</th><th>Nama</th><th>Poli</th><th>Time</th></tr>
        </thead>
        <tbody id="savedBody">
          <tr><td colspan="6" class="empty-row">Add a date in the Queue panel and press Start.</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <div id="updateNIK_modal" class="modal">
    <div class="dialog">
      <h4>Update NIK (Mock)</h4>
      <p>Simulates the PCARE NIK prompt the engine dismisses automatically.</p>
      <button type="button" id="batalNIKSubmit_btn">Batal</button>
    </div>
  </div>

  <script>
    (function () {
      var NAMES = [
        'BUDI SANTOSO',
        'SITI AMINAH',
        'AGUS PRATAMA',
        'DEWI LESTARI',
        'HENDRA WIJAYA',
        'RINA KUSUMA',
      ];
      var searching = false;
      var saving = false;
      var savedCount = 0;
      var solvedForCard = '';

      var el = function (id) { return document.getElementById(id); };
      var alertHost = el('alertHost');
      var txtTanggal = el('txttanggal');
      var txtNoKartu = el('txtnokartu');
      var btnCari = el('btnCariPeserta');
      var btnSimpan = el('btnSimpanPendaftaran');
      var lblKartu = el('lblnokartu');
      var lblNama = el('lblnmpst');
      var cfToken = el('cfToken');
      var turnstileBox = el('turnstileBox');
      var turnstileCheckbox = el('turnstileCheckbox');
      var tkp50 = el('tkp50');
      var poli = el('poli');
      var savedBody = el('savedBody');
      var mockCount = el('mockCount');
      var nikModal = el('updateNIK_modal');
      var batalNik = el('batalNIKSubmit_btn');
      var simTurnstile = el('simTurnstile');
      var simNik = el('simNik');
      var simAntrean = el('simAntrean');
      var simBlock = el('simBlock');
      var simFail = el('simFail');

      function setFormDisabled(disabled) {
        var radios = document.querySelectorAll('input[name="kunjSakitF"]');
        for (var i = 0; i < radios.length; i++) {
          radios[i].disabled = disabled;
          if (disabled) radios[i].checked = false;
        }
        tkp50.disabled = true;
        if (disabled) tkp50.checked = false;
        poli.disabled = disabled;
        if (disabled) {
          poli.innerHTML = '<option value="">-- Pilih Poli --</option>';
          poli.value = '';
          lblKartu.innerText = '-';
          lblNama.innerText = '-';
        }
        btnSimpan.disabled = disabled;
      }

      function showAlert(text, kind) {
        alertHost.innerHTML = '';
        var div = document.createElement('div');
        div.className = kind === 'error' ? 'error' : ('alert ' + kind);
        div.innerText = text;
        alertHost.appendChild(div);
      }

      turnstileCheckbox.addEventListener('change', function () {
        if (turnstileCheckbox.checked) {
          cfToken.value = 'dev-mock-token-' + Date.now();
          solvedForCard = txtNoKartu.value.trim();
          turnstileBox.classList.remove('visible');
        }
      });

      btnCari.addEventListener('click', function () {
        if (searching) return;
        var card = txtNoKartu.value.trim();
        if (!card) return;

        if (simTurnstile.checked && solvedForCard !== card) {
          cfToken.value = '';
          turnstileCheckbox.checked = false;
          turnstileBox.classList.add('visible');
          return;
        }

        searching = true;
        alertHost.innerHTML = '';
        setFormDisabled(true);

        setTimeout(function () {
          searching = false;
          if (simBlock.checked) {
            simBlock.checked = false;
            showAlert('Peserta ' + card + ' TIDAK AKTIF / SUDAH TERDAFTAR', 'alert-danger');
            return;
          }

          var name = NAMES[savedCount % NAMES.length] + ' (DEV)';
          lblKartu.innerText = card;
          lblNama.innerText = name;
          poli.innerHTML =
            '<option value="">-- Pilih Poli --</option>' +
            '<option value="021">021 - Promotif Preventif</option>';
          setFormDisabled(false);
          // Keep tkp50 disabled until the engine force-enables it (matches live PCARE).
          tkp50.disabled = true;
        }, 260);
      });

      function finishSave() {
        if (simFail.checked) {
          simFail.checked = false;
          showAlert('Simulasi gagal simpan — engine harus retry dengan nomor yang sama.', 'error');
          saving = false;
          return;
        }

        setTimeout(function () {
          var card = lblKartu.innerText;
          var name = lblNama.innerText;
          var tanggal = txtTanggal.value;
          var selectedPoli = poli.value || '-';
          savedCount += 1;
          mockCount.innerText = savedCount + ' saved';
          if (savedCount === 1) savedBody.innerHTML = '';

          var tr = document.createElement('tr');
          var cells = [
            String(savedCount),
            tanggal,
            card,
            name,
            selectedPoli,
            new Date().toLocaleTimeString(),
          ];
          for (var i = 0; i < cells.length; i++) {
            var td = document.createElement('td');
            td.innerText = cells[i];
            tr.appendChild(td);
          }
          savedBody.insertBefore(tr, savedBody.firstChild);

          solvedForCard = '';
          setFormDisabled(true);
          showAlert('Data Berhasil disimpan! (' + card + ')', 'alert-success');
          saving = false;
        }, 160);
      }

      function maybeAntreanThenFinish() {
        if (!simAntrean.checked) {
          finishSave();
          return;
        }
        var box = document.createElement('div');
        box.className = 'bootbox in';
        box.innerHTML =
          '<div class="dialog">' +
            '<h4>Antrean Online (Mock)</h4>' +
            '<p>Konfirmasi antrean online untuk peserta ini?</p>' +
            '<button type="button" class="btn-warning">Lanjutkan</button>' +
          '</div>';
        box.querySelector('.btn-warning').addEventListener('click', function () {
          box.remove();
          finishSave();
        });
        document.body.appendChild(box);
      }

      batalNik.addEventListener('click', function () {
        nikModal.classList.remove('in');
        maybeAntreanThenFinish();
      });

      btnSimpan.addEventListener('click', function () {
        if (saving || btnSimpan.disabled) return;
        saving = true;
        if (simNik.checked) {
          nikModal.classList.add('in');
          return;
        }
        maybeAntreanThenFinish();
      });
    })();
  </script>
</body>
</html>`;

export function WebMockPcareView({ onMessage, onReady }: Props) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onMessageRef = useRef(onMessage);
  const onReadyRef = useRef(onReady);
  const attachedWindowRef = useRef<Window | null>(null);

  onMessageRef.current = onMessage;
  onReadyRef.current = onReady;

  const attachBridge = useCallback(() => {
    const iframe = iframeRef.current;
    const win = iframe?.contentWindow as MockWindow | null;
    const doc = iframe?.contentDocument;
    if (!win || !doc || doc.readyState === 'loading') return;
    if (attachedWindowRef.current === win) return;
    attachedWindowRef.current = win;

    win.ReactNativeWebView = {
      __noScheme: true,
      postMessage: (data: string) => onMessageRef.current(String(data)),
    };

    const injectIntoIframe = (javascript: string) => {
      const targetDoc = iframeRef.current?.contentDocument;
      if (!targetDoc?.head) return;
      const script = targetDoc.createElement('script');
      script.textContent = javascript;
      targetDoc.head.appendChild(script);
      script.remove();
    };

    onReadyRef.current(injectIntoIframe, MOCK_PCARE_URL);
  }, []);

  useEffect(() => {
    attachBridge();
    return () => {
      attachedWindowRef.current = null;
    };
  }, [attachBridge]);

  return (
    <View style={styles.container}>
      {createElement('iframe', {
        ref: iframeRef,
        title: 'PCARE dev mock',
        srcDoc: MOCK_PCARE_HTML,
        onLoad: attachBridge,
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#f8f5ee',
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
