import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

globalThis.__secureStoreAvailable = true;
// Seed legacy single-account payload to verify zero-data-loss migration.
globalThis.__secureStoreData = new Map([
  [
    'pcare-helper.credentials.v1',
    JSON.stringify({ username: 'legacy_user', password: 'legacy_pass' }),
  ],
]);

// Allow Node to load extensionless TS imports and stub RN storage modules.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@react-native-async-storage/async-storage') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export default { async getItem() { return null; }, async setItem() {} };',
      };
    }
    if (specifier === 'expo-secure-store') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(`
          export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
          export async function isAvailableAsync() { return globalThis.__secureStoreAvailable; }
          export async function getItemAsync(k) { return globalThis.__secureStoreData.get(k) ?? null; }
          export async function setItemAsync(k, v) { globalThis.__secureStoreData.set(k, v); }
          export async function deleteItemAsync(k) { globalThis.__secureStoreData.delete(k); }
        `),
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && context.parentURL) {
        const candidate = new URL(`${specifier}.ts`, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) {
          return { shortCircuit: true, url: pathToFileURL(fileURLToPath(candidate)).href };
        }
      }
      throw err;
    }
  },
});

const { createAutoLoginInjection, isPcareAppUrl, isPcareLoginUrl } = await import(
  '../src/autoLogin.ts'
);
const { credentialStore } = await import('../src/credentials.ts');
const { ENGINE_INJECTION } = await import('../src/engine.ts');
const { formatDelaySeconds, store } = await import(
  '../src/store.ts'
);
const { buildMonthGrid, expandDateRange, getPastDateKeys, selectCalendarDate } = await import(
  '../src/utils/date.ts'
);
const { normalizeUrl } = await import('../src/utils/url.ts');

// ---- 1. URL normalization & PCARE URL guards ----
assert.equal(normalizeUrl(''), null);
assert.equal(normalizeUrl('   '), null);
assert.equal(normalizeUrl('https://'), null);
assert.equal(normalizeUrl('hello world'), null);
assert.equal(normalizeUrl('javascript:alert(1)'), null);
assert.equal(normalizeUrl('ftp://example.com'), null);
assert.equal(
  normalizeUrl('pcarejkn.bpjs-kesehatan.go.id/eclaim/Login'),
  'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login',
);
assert.equal(
  normalizeUrl('https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Home'),
  'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Home',
);

assert.equal(isPcareLoginUrl('https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login'), true);
assert.equal(isPcareAppUrl('https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Login'), false);
assert.equal(isPcareAppUrl('https://sso.bpjs-kesehatan.go.id/auth'), false);
assert.equal(isPcareAppUrl('https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Home'), true);

// ---- 2. Store removeDate(date) & skipDate(expectedFirst) ----
await store.ready;
assert.equal(store.addDate('2026-08-16', 2), null);
assert.equal(store.addDate('2026-08-17', 3), null);
assert.equal(store.addDate('2026-08-18', 4), null);
// Stale skip for a date that isn't first must be ignored
assert.equal(store.skipDate('2026-08-17'), false);
assert.deepEqual(store.get().tanggal, ['2026-08-16', '2026-08-17', '2026-08-18']);
// Remove by date key (not shifting index)
store.removeDate('2026-08-17');
assert.deepEqual(store.get().tanggal, ['2026-08-16', '2026-08-18']);
assert.equal(store.get().dateGoals['2026-08-17'], undefined);
// Skip rotates active date to the back of the queue without clearing its progress
assert.equal(store.skipDate('2026-08-16'), true);
assert.deepEqual(store.get().tanggal, ['2026-08-18', '2026-08-16']);
assert.equal(store.get().dateGoals['2026-08-16'], 2);
assert.equal(store.get().initialGoals['2026-08-16'], 2);
assert.equal(store.get().paused, true, 'Skip while paused must keep paused state');
// Remove one -> only 1 date left, so skip returns false (nothing else to jump to)
store.removeDate('2026-08-16');
assert.equal(store.skipDate('2026-08-18'), false);
assert.deepEqual(store.get().tanggal, ['2026-08-18']);
store.removeDate('2026-08-18');
assert.deepEqual(store.get().tanggal, []);

// Auto-login toggle defaults ON and toggles cleanly
assert.equal(store.get().autoLoginEnabled, true);
store.setAutoLoginEnabled(false);
assert.equal(store.get().autoLoginEnabled, false);
store.setAutoLoginEnabled(true);
assert.equal(store.get().autoLoginEnabled, true);

// Calendar month grid (leap Feb 2028 starts Tue = index 2, 29 days, padded to 35 cells)
const feb2028 = buildMonthGrid(2028, 1);
assert.equal(feb2028.length, 35);
assert.equal(feb2028[0], null);
assert.equal(feb2028[1], null);
assert.equal(feb2028[2], '2028-02-01');
assert.equal(feb2028[30], '2028-02-29');
assert.equal(feb2028[31], null);

// Calendar range tap reducer: first tap, forward second tap, backward swap, reset on 3rd tap
assert.deepEqual(selectCalendarDate(null, null, '2026-08-20'), {
  start: '2026-08-20',
  end: null,
});
assert.deepEqual(selectCalendarDate('2026-08-20', null, '2026-08-24'), {
  start: '2026-08-20',
  end: '2026-08-24',
});
assert.deepEqual(selectCalendarDate('2026-08-20', null, '2026-08-18'), {
  start: '2026-08-18',
  end: '2026-08-20',
});
assert.deepEqual(selectCalendarDate('2026-08-20', '2026-08-24', '2026-08-28'), {
  start: '2026-08-28',
  end: null,
});

// Date range expansion (inclusive, leap-year boundary, reversed & max cap)
assert.deepEqual(expandDateRange('2028-02-28', '2028-03-01'), [
  '2028-02-28',
  '2028-02-29',
  '2028-03-01',
]);
assert.deepEqual(expandDateRange('2026-08-20', '2026-08-20'), ['2026-08-20']);
assert.equal(expandDateRange('2026-08-22', '2026-08-20'), null);
assert.equal(expandDateRange('2026-01-01', '2026-06-01'), null);

// Atomic store.addDateRange: fresh range, partial overlap, full overlap
const r1 = store.addDateRange('2026-08-20', '2026-08-22', 1000);
assert.deepEqual(r1, { added: 3, skipped: 0, error: null });
assert.deepEqual(store.get().tanggal, ['2026-08-20', '2026-08-21', '2026-08-22']);
assert.equal(store.get().dateGoals['2026-08-21'], 1000);
const r2 = store.addDateRange('2026-08-21', '2026-08-23', 500);
assert.deepEqual(r2, { added: 1, skipped: 2, error: null });
assert.deepEqual(store.get().tanggal, [
  '2026-08-20',
  '2026-08-21',
  '2026-08-22',
  '2026-08-23',
]);
assert.equal(store.get().dateGoals['2026-08-21'], 1000);
assert.equal(store.get().dateGoals['2026-08-23'], 500);
const r3 = store.addDateRange('2026-08-20', '2026-08-22', 1000);
assert.ok(r3.error && r3.added === 0 && r3.skipped === 3);
// Clean up queue for subsequent checks
['2026-08-20', '2026-08-21', '2026-08-22', '2026-08-23'].forEach((d) =>
  store.removeDate(d),
);

// Default delay is 8 s (8000 ms)
assert.equal(store.get().delayMs, 8000);
assert.equal(formatDelaySeconds(store.get().delayMs), '8');
assert.equal(formatDelaySeconds(300), '0.3');
assert.equal(formatDelaySeconds(1000), '1');
assert.equal(formatDelaySeconds(1500), '1.5');
store.setDelay(100);
assert.equal(store.get().delayMs, 200);
store.setDelay(1500);
assert.equal(store.get().delayMs, 1500);

// ---- 2b. Credential library: migration, add, dedup, select, edit, remove ----
await credentialStore.ready;
{
  const initial = credentialStore.getSnapshot();
  assert.equal(initial.accounts.length, 1);
  assert.equal(initial.username, 'legacy_user');
  assert.equal(initial.password, 'legacy_pass');
  assert.equal(initial.activeId, 'legacy');

  // Add second account -> becomes active and bumps revision
  const prevRev = initial.revision;
  const klinik = await credentialStore.save({
    label: 'Klinik Utama',
    username: 'dr_siti',
    password: 'pw2',
  });
  let snap = credentialStore.getSnapshot();
  assert.equal(snap.accounts.length, 2);
  assert.equal(snap.activeId, klinik.id);
  assert.equal(snap.username, 'dr_siti');
  assert.equal(snap.password, 'pw2');
  assert.ok(snap.revision > prevRev);

  // Duplicate username rejected when adding new
  await assert.rejects(
    () => credentialStore.save({ username: 'dr_siti', password: 'other' }),
    /already saved/i,
  );

  // Switch active account back to legacy
  const revBeforeSelect = snap.revision;
  await credentialStore.select('legacy');
  snap = credentialStore.getSnapshot();
  assert.equal(snap.activeId, 'legacy');
  assert.equal(snap.username, 'legacy_user');
  assert.ok(snap.revision > revBeforeSelect);

  // Edit existing account in place
  await credentialStore.save({
    id: klinik.id,
    label: 'Klinik 2',
    username: 'dr_siti',
    password: 'pw2-updated',
  });
  snap = credentialStore.getSnapshot();
  assert.equal(snap.accounts.length, 2);
  assert.equal(snap.activeId, klinik.id);
  assert.equal(snap.password, 'pw2-updated');
  assert.equal(snap.accounts.find((a) => a.id === klinik.id)?.label, 'Klinik 2');

  // Remove active account -> falls back to remaining account
  await credentialStore.remove(klinik.id);
  snap = credentialStore.getSnapshot();
  assert.equal(snap.accounts.length, 1);
  assert.equal(snap.activeId, 'legacy');
  assert.equal(snap.username, 'legacy_user');

  // Remove last account -> clears SecureStore key and resets active username/password
  await credentialStore.remove('legacy');
  snap = credentialStore.getSnapshot();
  assert.equal(snap.accounts.length, 0);
  assert.equal(snap.activeId, null);
  assert.equal(snap.username, '');
  assert.equal(snap.password, '');
  assert.equal(globalThis.__secureStoreData.has('pcare-helper.credentials.v1'), false);
}

// ---- 2c. Web sessionStorage fallback when SecureStore is unavailable ----
{
  const sessionMap = new Map();
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.__secureStoreAvailable = false;
  globalThis.document = {};
  globalThis.window = {
    sessionStorage: {
      getItem: (k) => sessionMap.get(k) ?? null,
      setItem: (k, v) => { sessionMap.set(k, String(v)); },
      removeItem: (k) => { sessionMap.delete(k); },
    },
  };
  try {
    const { credentialStore: webStore } = await import('../src/credentials.ts?web-shim-test');
    await webStore.ready;
    assert.equal(webStore.getSnapshot().error, null);
    const saved = await webStore.save({ label: 'Web Clinic', username: 'web_user', password: 'pw' });
    assert.equal(webStore.getSnapshot().accounts.length, 1);
    assert.equal(sessionMap.has('pcare-helper.credentials.v1'), true);
    await webStore.remove(saved.id);
    assert.equal(webStore.getSnapshot().accounts.length, 0);
    assert.equal(sessionMap.has('pcare-helper.credentials.v1'), false);
  } finally {
    globalThis.__secureStoreAvailable = true;
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
}

// ---- 3. Auto-login script (randomized name attr + BotDetect + input metadata) ----
function runAutoLoginTest({
  captchaMode,
  captchaProvider,
  useInputMeta,
  turnstileValue = '',
}) {
  const posted = [];
  let clicks = 0;

  const makeInput = (props) => ({
    ...props,
    value: props.value ?? '',
    removeAttribute() {},
    dispatchEvent() {},
  });
  const usernameEl = makeInput({ id: 'txtUser', name: 'username_abc123' });
  const passwordEl = makeInput({ id: 'txtPass', name: 'password_xyz789' });
  const turnstileEl = { value: turnstileValue };
  const buttonEl = { click() { clicks += 1; } };
  const metaEl = (val) => (useInputMeta ? { value: val, textContent: '' } : { textContent: val });

  const sandbox = {
    location: {
      hostname: 'pcarejkn.bpjs-kesehatan.go.id',
      pathname: '/eclaim/Login',
    },
    ReactNativeWebView: { postMessage: (m) => posted.push(JSON.parse(m)) },
    document: {
      createEvent: () => ({ initEvent() {} }),
      querySelector(sel) {
        if (sel.includes('username_')) return usernameEl;
        if (sel.includes('password_')) return passwordEl;
        if (sel.includes('cf-turnstile-response')) return turnstileEl;
        return null;
      },
      getElementById(id) {
        if (id === 'btnLogin') return buttonEl;
        if (id === 'CaptchaMode') return metaEl(captchaMode);
        if (id === 'CaptchaProvider') return metaEl(captchaProvider);
        return null;
      },
    },
    setInterval: () => 1,
    clearInterval: () => {},
  };
  sandbox.window = sandbox;

  const script = createAutoLoginInjection({
    username: 'dr_budi',
    password: 'secret',
    revision: 1,
  });
  vm.runInNewContext(script, sandbox);
  return {
    usernameEl,
    passwordEl,
    turnstileEl,
    getClicks: () => clicks,
    posted,
    state: sandbox.__pcareAutoLogin,
  };
}

const botdetect = runAutoLoginTest({
  captchaMode: '1',
  captchaProvider: 'botdetect',
  useInputMeta: true,
});
assert.equal(botdetect.usernameEl.value, 'dr_budi');
assert.equal(botdetect.passwordEl.value, 'secret');
assert.equal(botdetect.getClicks(), 0, 'BotDetect must not auto-submit while user types');
assert.equal(botdetect.state.stopped, true);
assert.ok(botdetect.posted.some((m) => m.text.includes('Solve the human check')));

const turnstilePending = runAutoLoginTest({
  captchaMode: '1',
  captchaProvider: 'turnstile',
  useInputMeta: false,
  turnstileValue: '',
});
assert.equal(turnstilePending.usernameEl.value, '', 'Must not fill inputs while Turnstile is verifying');
assert.equal(turnstilePending.passwordEl.value, '', 'Must not fill password while Turnstile is verifying');
assert.equal(turnstilePending.getClicks(), 0);
assert.ok(turnstilePending.posted.some((m) => m.text === 'Solve the human check to sign in…'));
// Once the human check resolves with a token, the next tick fills and submits once
turnstilePending.turnstileEl.value = 'valid-token-123';
turnstilePending.state.kick();
assert.equal(turnstilePending.usernameEl.value, 'dr_budi');
assert.equal(turnstilePending.passwordEl.value, 'secret');
assert.equal(turnstilePending.getClicks(), 1);

const noCaptcha = runAutoLoginTest({
  captchaMode: '0',
  captchaProvider: 'turnstile',
  useInputMeta: false,
});
assert.equal(noCaptcha.getClicks(), 1, 'No-captcha login should submit once');

// ---- 4. Compiled engine sandbox tests ----
function createEngineHarness(
  initialState,
  {
    hasForm = true,
    failGetStateCount = 0,
    fastTimeout = false,
    initialToken = '',
    preserveCardOnFetch = false,
    initialSimpanDisabled = false,
    onPoliChange,
    onSaveClick,
    onSearchClick,
    onMessage,
  } = {},
) {
  const state = structuredClone(initialState);
  const messages = [];
  const statuses = [];
  let fetchCalls = 0;
  let searchClicks = 0;
  let saveClicks = 0;
  let remainingFailures = failGetStateCount;

  const elements = {};
  const alerts = [];
  const modals = [];
  const validationErrors = [];
  const turnstileInput = { value: initialToken };
  const radio = {
    name: 'kunjSakitF',
    value: 'false',
    disabled: true,
    checked: false,
    click() { this.checked = true; },
    dispatchEvent() {},
    closest: () => null,
  };
  const tkp50 = {
    id: 'tkp50',
    disabled: true,
    checked: false,
    removeAttribute() { this.disabled = false; },
    click() { this.checked = true; },
    dispatchEvent() {},
    closest: () => null,
  };
  const poli = {
    id: 'poli',
    disabled: false,
    value: '',
    querySelector: (s) => (s.includes('021') ? {} : null),
    dispatchEvent() {
      if (onPoliChange) {
        onPoliChange({ poli, saveBtn, elements, alerts, modals });
      }
    },
  };
  const saveBtn = {
    id: 'btnSimpanPendaftaran',
    disabled: initialSimpanDisabled,
    click() {
      saveClicks += 1;
      if (onSaveClick) {
        onSaveClick({ saveClicks, alerts, modals, elements, radio });
        return;
      }
      alerts.push({
        innerText: 'Berhasil disimpan',
        remove() { alerts.length = 0; },
      });
    },
  };

  if (hasForm) {
    elements.txttanggal = { value: '', dispatchEvent() {} };
    elements.txtnokartu = { value: '', dispatchEvent() {} };
    elements.btnCariPeserta = {
      disabled: false,
      click() {
        searchClicks += 1;
        if (onSearchClick) {
          onSearchClick({
            searchClicks,
            alerts,
            modals,
            turnstileInput,
            radio,
            elements,
            state,
          });
        }
      },
    };
    elements.lblnokartu = { innerText: '' };
    elements.lblnmpst = { innerText: 'Budi Santoso' };
    elements.tkp50 = tkp50;
    elements.poli = poli;
    elements.btnSimpanPendaftaran = saveBtn;
  }

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout: fastTimeout ? (fn, ms) => setTimeout(fn, Math.min(ms, 30)) : setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Object,
    Array,
    Error,
    Date,
    Number,
    String,
    RegExp,
    Math,
    encodeURIComponent,
    Event: class Event { constructor(type) { this.type = type; } },
    location: { href: 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Pendaftaran' },
    document: {
      readyState: 'complete',
      body: { classList: { remove() {} } },
      addEventListener() {},
      getElementById: (id) => elements[id] ?? null,
      querySelector(sel) {
        if (sel.includes('kunjSakitF')) return hasForm ? radio : null;
        if (sel.includes('cf-turnstile-response')) return turnstileInput;
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('.alert') && sel.includes('.modal')) return [...alerts, ...modals];
        if (sel.includes('.alert')) return [...alerts];
        if (sel.includes('#insertPendaftaran')) return [...validationErrors];
        if (sel.includes('.modal.in')) return [...modals];
        if (sel.includes('cf-turnstile-response')) return [turnstileInput];
        return [];
      },
    },
    ReactNativeWebView: {
      postMessage(raw) {
        const msg = JSON.parse(raw);
        messages.push(msg);
        if (msg.type === 'status') statuses.push(msg.text);
        if (onMessage) onMessage(msg, { state, radio, elements, sandbox });
        if (msg.type === 'getState') {
          if (remainingFailures > 0) {
            remainingFailures -= 1;
            return; // simulate bridge timeout
          }
          sandbox.__pcareResolve(msg.id, JSON.stringify(state));
        } else if (msg.type === 'setState') {
          if (msg.key === 'paused') state.paused = msg.value !== 'false';
          else if (msg.key === 'delayMs') state.delayMs = Number(msg.value);
          else state[msg.key] = JSON.parse(msg.value);
          sandbox.__pcareResolve(msg.id, JSON.stringify({ ok: true }), msg.ctx);
        } else if (msg.type === 'completeDate') {
          state.tanggal = (state.tanggal || []).filter((d) => d !== msg.date);
          delete state.dateGoals[msg.date];
          delete state.initialGoals[msg.date];
          sandbox.__pcareResolve(msg.id, JSON.stringify({ ok: true }), msg.ctx);
        } else if (msg.type === 'fetchNumber') {
          fetchCalls += 1;
          const num = '000123456789' + fetchCalls;
          if (elements.lblnokartu && !preserveCardOnFetch) elements.lblnokartu.innerText = num;
          sandbox.__pcareResolve(msg.id, JSON.stringify({ ok: true, numbers: num }), msg.ctx);
        }
      },
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(ENGINE_INJECTION, sandbox);

  return {
    sandbox,
    state,
    messages,
    statuses,
    elements,
    alerts,
    modals,
    validationErrors,
    turnstileInput,
    radio,
    getFetchCalls: () => fetchCalls,
    getSearchClicks: () => searchClicks,
    getSaveClicks: () => saveClicks,
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 4a. Engine messages carry ctx + seq; ALL DONE sets paused=true; repeat Start re-emits ALL DONE
{
  const h = createEngineHarness({
    tanggal: [],
    dateGoals: {},
    initialGoals: {},
    paused: true,
    delayMs: 20,
    skipped: [],
  });
  assert.ok(h.messages[0].ctx && h.messages[0].seq === 1);
  h.sandbox.PCareCore.start();
  await wait(40);
  assert.equal(h.state.paused, true, 'Empty queue must reset paused back to true');
  assert.equal(h.statuses.at(-1), 'ALL DONE');

  const beforeCount = h.statuses.filter((s) => s === 'ALL DONE').length;
  h.sandbox.PCareCore.start();
  await wait(40);
  assert.equal(h.statuses.filter((s) => s === 'ALL DONE').length, beforeCount + 1);
}

// 4b. Non-form PCARE page (/Home) must not burn API card numbers and pauses cleanly
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    { hasForm: false },
  );
  h.sandbox.PCareCore.start();
  await wait(60);
  assert.equal(h.getFetchCalls(), 0, 'Must not call fetchNumber when form is absent');
  assert.ok(h.statuses.includes('Open Pendaftaran page…'));
  h.sandbox.PCareCore.pause();
  await wait(60);
  assert.equal(h.state.paused, true);
}

// 4c. Pause interrupts waitSearch immediately without submitting
{
  const h = createEngineHarness({
    tanggal: ['2026-08-16'],
    dateGoals: { '2026-08-16': 2 },
    initialGoals: { '2026-08-16': 2 },
    paused: true,
    delayMs: 20,
    skipped: [],
  });
  h.sandbox.PCareCore.start();
  await wait(60);
  assert.ok(h.statuses.includes('Solve the human check…'));
  h.sandbox.PCareCore.pause();
  await wait(320);
  assert.equal(h.statuses.at(-1), 'PAUSED', 'waitSearch must not overwrite PAUSED');
  assert.equal(h.getSaveClicks(), 0);
}

// 4d. Concurrent UI add during waitSearch is preserved when active date saves
{
  let injectedSecondDate = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      onMessage(msg, { state, radio }) {
        if (!injectedSecondDate && msg.type === 'status' && msg.text === 'Solve the human check…') {
          injectedSecondDate = true;
          state.tanggal.push('2026-08-17');
          state.dateGoals['2026-08-17'] = 5;
          state.initialGoals['2026-08-17'] = 5;
          h.turnstileInput.value = 'solved-tok-4d';
          radio.disabled = false;
        }
        if (msg.type === 'status' && msg.text === 'Saved!') {
          setTimeout(() => h.sandbox.PCareCore.pause(), 0);
        }
      },
    },
  );
  h.sandbox.PCareCore.start();
  const d4Deadline = Date.now() + 2000;
  while (Date.now() < d4Deadline && h.getSaveClicks() < 1) {
    await wait(50);
  }
  await wait(80);
  assert.equal(h.getSaveClicks(), 1);
  assert.equal(
    h.state.dateGoals['2026-08-17'],
    5,
    'Concurrently added date goal must NOT be wiped by stale dateGoals write',
  );
}

// 4e. Skip(true) interrupts waitSearch without submitting skipped date and ends cleanly on empty
{
  const h = createEngineHarness({
    tanggal: ['2026-08-16'],
    dateGoals: { '2026-08-16': 2 },
    initialGoals: { '2026-08-16': 2 },
    paused: true,
    delayMs: 20,
    skipped: [],
  });
  h.sandbox.PCareCore.start();
  await wait(60);
  h.state.tanggal = [];
  h.state.dateGoals = {};
  h.state.initialGoals = {};
  h.state.paused = true;
  h.sandbox.PCareCore.skip(true);
  await wait(320);
  assert.equal(h.getSaveClicks(), 0);
  assert.equal(h.statuses.at(-1), 'ALL DONE');
}

// 4f. Bridge getState timeout recovers instead of permanently wedging `running = true`
{
  const h = createEngineHarness(
    {
      tanggal: [],
      dateGoals: {},
      initialGoals: {},
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    { failGetStateCount: 1, fastTimeout: true },
  );
  h.sandbox.PCareCore.start();
  await wait(150);
  assert.ok(
    h.statuses.some((s) => s.startsWith('Failed:')),
    `Expected failure status with reason, got: ${JSON.stringify(h.statuses)}`,
  );
  assert.equal(h.statuses.at(-1), 'ALL DONE', 'Loop must recover after getState timeout');
  assert.equal(h.state.paused, true);
}

// 4g. Multi-second delay emits live 1s countdown statuses and interrupts cleanly on pause
{
  let countdownSeen = false;
  let paused = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 2 },
      initialGoals: { '2026-08-16': 2 },
      paused: true,
      delayMs: 2200,
      skipped: [],
    },
    {
      onMessage(msg, { radio }) {
        if (msg.type === 'status' && msg.text === 'Solve the human check…') {
          h.turnstileInput.value = 'solved-tok-4g';
          radio.disabled = false;
        }
        if (
          msg.type === 'status' &&
          (msg.text === 'Saved (3s)' || msg.text === 'Saved (2s)')
        ) {
          countdownSeen = true;
          if (!paused) {
            paused = true;
            setTimeout(() => h.sandbox.PCareCore.pause(), 10);
          }
        }
      },
    },
  );
  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && (!countdownSeen || h.statuses.at(-1) !== 'PAUSED')) {
    await wait(50);
  }
  assert.equal(
    countdownSeen,
    true,
    `Expected live delay countdown status, got: ${JSON.stringify(h.statuses)}`,
  );
  assert.equal(h.statuses.at(-1), 'PAUSED');
  assert.equal(h.getSaveClicks(), 1);
}

// 4h. Post-search CAPTCHA alert is NOT misclassified as blocked; waits until CAPTCHA succeeds
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      onSearchClick({ alerts }) {
        alerts.push({
          innerText: 'Verifikasi captcha gagal — Captcha tidak valid',
          remove() { alerts.length = 0; },
        });
      },
    },
  );
  h.sandbox.PCareCore.start();
  await wait(350);
  assert.equal(h.state.skipped.length, 0, 'CAPTCHA alert must not mark participant blocked');
  assert.equal(h.getSearchClicks(), 1, 'Must not spam Search while CAPTCHA is pending');
  assert.equal(h.statuses.at(-1), 'Solve the human check…');

  // Human completes Turnstile and PCARE callback unlocks the participant form.
  h.turnstileInput.value = 'valid-token-after-solve';
  h.radio.disabled = false;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.getSaveClicks() < 1) {
    await wait(50);
  }
  assert.equal(h.getSaveClicks(), 1, 'Engine must continue and save once CAPTCHA succeeds');
  assert.equal(h.state.skipped.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4i. Post-search CAPTCHA modal waits until closed even when stale participant is enabled underneath
{
  let modalRemoved = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'stale-prev-token',
      preserveCardOnFetch: true,
      onSearchClick({ modals }) {
        modals.push({
          id: 'modalCaptcha',
          className: 'modal in',
          innerText: 'Verifikasi Keamanan Captcha',
          querySelector: () => null,
          querySelectorAll: () => [],
          remove() { modalRemoved = true; modals.length = 0; },
        });
      },
    },
  );
  // Simulate a stale participant still loaded in the form before searching the next card.
  h.elements.lblnokartu.innerText = '9999999999999';
  h.radio.disabled = false;

  h.sandbox.PCareCore.start();
  await wait(350);
  assert.equal(modalRemoved, false, 'Engine must never delete an active CAPTCHA modal');
  assert.equal(h.getSearchClicks(), 1, 'Must not double-click Search while CAPTCHA modal is open');
  assert.equal(h.getSaveClicks(), 0);
  assert.equal(h.statuses.at(-1), 'Solve the human check…');

  // User solves the CAPTCHA modal -> modal closes and PCARE loads the searched card.
  h.modals.length = 0;
  h.elements.lblnokartu.innerText = h.elements.txtnokartu.value;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.getSaveClicks() < 1) {
    await wait(50);
  }
  assert.equal(h.getSaveClicks(), 1, 'Engine must proceed once CAPTCHA modal succeeds & closes');
  h.sandbox.PCareCore.pause();
}

// 4j. Stale Turnstile token rejected by server alert waits for a NEW token without double-clicking
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'expired-tok-1',
      onSearchClick({ searchClicks, alerts, turnstileInput, radio }) {
        if (searchClicks === 1) {
          alerts.push({
            innerText: 'Captcha tidak valid',
            remove() { alerts.length = 0; },
          });
        } else if (turnstileInput.value === 'fresh-tok-2') {
          alerts.length = 0;
          radio.disabled = false;
        }
      },
    },
  );
  h.sandbox.PCareCore.start();
  await wait(350);
  assert.equal(h.getSearchClicks(), 1, 'Initial search must not immediately double-click Search');
  assert.equal(h.state.skipped.length, 0);
  assert.equal(h.statuses.at(-1), 'Solve the human check…');

  // Fresh token arrives -> engine gives PCARE callback grace, then re-clicks Search once and saves.
  h.turnstileInput.value = 'fresh-tok-2';
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && h.getSaveClicks() < 1) {
    await wait(50);
  }
  assert.equal(h.getSearchClicks(), 2, 'Engine should click Search once after fresh CAPTCHA token if page did not auto-submit');
  assert.equal(h.getSaveClicks(), 1);
  assert.equal(h.state.skipped.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4k. Delayed Simpan enable + hidden validation error + late NIK modal (>200ms) all succeed
{
  let nikDismissed = false;
  const nikClasses = new Set(['modal']);
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      initialSimpanDisabled: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
      onPoliChange({ poli, saveBtn }) {
        if (poli.value === '021') {
          setTimeout(() => { saveBtn.disabled = false; }, 120);
        }
      },
      onSaveClick({ alerts }) {
        // Pop NIK modal 280ms later (past the old 200ms handleNikModal window).
        setTimeout(() => {
          nikClasses.add('in');
        }, 280);
        h.elements.batalNIKSubmit_btn = {
          click() {
            nikDismissed = true;
            nikClasses.delete('in');
            alerts.push({
              innerText: 'Data Berhasil disimpan',
              remove() { alerts.length = 0; },
            });
          },
        };
      },
    },
  );
  h.elements.updateNIK_modal = {
    id: 'updateNIK_modal',
    classList: { contains: (c) => nikClasses.has(c) },
  };
  // Hidden jQuery Validate error label must NOT cause waitSuccess to fail.
  h.validationErrors.push({
    innerText: 'Wajib diisi',
    style: { display: 'none' },
  });

  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(h.getSaveClicks(), 1, 'Should wait for Simpan button to enable and click it');
  assert.equal(nikDismissed, true, 'Late NIK modal must be dismissed instead of wiped by clean()');
  assert.equal(h.state.tanggal.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4l. Unavailable Simpan button surfaces exact failure reason in status
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      initialSimpanDisabled: true,
      fastTimeout: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
    },
  );
  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 4500;
  while (
    Date.now() < deadline &&
    !h.statuses.some((s) => s.includes('Simpan button unavailable'))
  ) {
    await wait(50);
  }
  assert.ok(
    h.statuses.some((s) => s.includes('Failed: Simpan button unavailable')),
    `Expected exact Simpan failure reason, got: ${JSON.stringify(h.statuses)}`,
  );
  h.sandbox.PCareCore.pause();
}

// 4m. Hung/background jQuery.active > 0 must NOT block search/options/Simpan,
//     and Simpan skips hidden responsive duplicates and focuses the visible button.
{
  let focused = false;
  let hiddenClicked = false;
  let visibleClicked = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
    },
  );
  // Simulate a persistent background jQuery AJAX counter (= 1) PLUS a fastOptions AJAX (= 2).
  let poliChangeCount = 0;
  const jq = (el) => ({
    trigger(ev) {
      if (el === h.elements.poli && ev === 'change') {
        poliChangeCount += 1;
        jq.active = 2;
        setTimeout(() => { jq.active = 1; }, 120);
      }
    },
  });
  jq.active = 1;
  h.sandbox.jQuery = jq;
  const hiddenBtn = {
    id: 'btnSimpanPendaftaran',
    disabled: false,
    style: { display: 'none' },
    click() { hiddenClicked = true; },
  };
  const visibleBtn = {
    id: 'btnSimpanPendaftaran',
    disabled: false,
    focus() { focused = true; },
    click() {
      assert.equal(jq.active, 1, 'Must wait for fastOptions AJAX delta (2->1) without blocking on baseline 1');
      assert.equal(poliChangeCount, 1, 'Must fire #poli change only once');
      visibleClicked = true;
      h.alerts.push({ innerText: 'Berhasil disimpan', remove() { h.alerts.length = 0; } });
    },
  };
  h.elements.btnSimpanPendaftaran = hiddenBtn;
  const origQsa = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel.includes('btnSimpanPendaftaran')) return [hiddenBtn, visibleBtn];
    return origQsa(sel);
  };

  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(hiddenClicked, false, 'Must skip hidden responsive duplicate Simpan button');
  assert.equal(visibleClicked, true, 'Must complete even when background jQuery.active > 0');
  assert.equal(focused, true, 'Must focus Simpan button before click');
  assert.equal(h.state.tanggal.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4n. Missing Poli 021 fails cleanly instead of clicking Simpan with empty Poli,
//     and retry reuses the already-loaded participant without racing a second Search click.
{
  let poliReady = false;
  let saveAttempts = 0;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      fastTimeout: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
      onSaveClick({ alerts }) {
        saveAttempts += 1;
        alerts.push({ innerText: 'Berhasil disimpan', remove() { alerts.length = 0; } });
      },
    },
  );
  // First attempt: Poli 021 never loads -> fails with Poli 021 error (never clicks Simpan).
  // Once that failure fires, enable Poli 021 so retry saves without re-searching.
  h.elements.poli.querySelector = (s) => (poliReady && s.includes('021') ? {} : null);
  const origPost = h.sandbox.ReactNativeWebView.postMessage;
  h.sandbox.ReactNativeWebView.postMessage = (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'status' && msg.text.includes('Poli 021 not selected')) {
      poliReady = true;
    }
    origPost(raw);
  };

  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.ok(
    h.statuses.some((s) => s.includes('Failed: Poli 021 not selected')),
    `Expected Poli 021 failure before retry, got: ${JSON.stringify(h.statuses)}`,
  );
  assert.equal(h.getSearchClicks(), 1, 'Retry of already-loaded participant must not fire a racing second Search');
  assert.equal(saveAttempts, 1, 'Should save once Poli 021 loads on retry');
  assert.equal(h.state.tanggal.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4o. Refresh-required alert must NOT mark participant as blocked and holds cleanly until paused
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      onSearchClick({ alerts }) {
        alerts.push({
          innerText: 'Error! Token tidak valid, silakan refresh halaman',
          remove() { alerts.length = 0; },
        });
      },
    },
  );
  h.sandbox.PCareCore.start();
  await wait(300);
  assert.equal(h.state.skipped.length, 0, 'Refresh alert must not mark participant blocked');
  assert.ok(
    h.messages.some((m) => m.type === 'reload'),
    'Refresh alert should request safe WebView reload',
  );
  assert.equal(h.statuses.at(-1), 'Refresh page required');
  assert.equal(h.getSearchClicks(), 1, 'Must not keep clicking Search after a refresh alert');
  h.sandbox.PCareCore.pause();
  await wait(300);
  assert.equal(h.statuses.at(-1), 'PAUSED');
}

// 4p. If Turnstile resets after search completes, wait for new token before clicking Simpan
{
  let tokenAtSave = '';
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-1',
      onSearchClick({ radio, turnstileInput }) {
        // Search succeeds and immediately resets Turnstile (empty token while re-verifying).
        radio.disabled = false;
        turnstileInput.value = '';
        setTimeout(() => { turnstileInput.value = 'tok-2-fresh'; }, 450);
      },
      onSaveClick({ alerts }) {
        tokenAtSave = h.turnstileInput.value;
        alerts.push({ innerText: 'Data Pendaftaran Berhasil disimpan.', remove() { alerts.length = 0; } });
      },
    },
  );
  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(tokenAtSave, 'tok-2-fresh', 'Must wait for post-search Turnstile reset to finish before clicking Simpan');
  assert.equal(h.getSaveClicks(), 1);
  assert.equal(h.state.tanggal.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4q. Three consecutive non-CAPTCHA failures request auto-reload
{
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'valid-tok',
      initialSimpanDisabled: true,
      fastTimeout: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
    },
  );
  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline && !h.messages.some((m) => m.type === 'reload')) {
    await wait(50);
  }
  assert.ok(
    h.messages.some((m) => m.type === 'reload'),
    `Expected auto-reload request after 3 consecutive failures, got statuses: ${JSON.stringify(h.statuses)}`,
  );
  assert.ok(h.statuses.includes('Auto-reloading…'));
  h.sandbox.PCareCore.pause();
}

// 4r. Inactive-participant Bootbox ("Peserta ini tidak aktif") dismisses via OK and skips card
//     even when participant labels/radio populated and Turnstile reset to empty underneath.
{
  let okClicked = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      onSearchClick({ searchClicks, radio, modals, turnstileInput }) {
        if (searchClicks === 1) {
          // Exact live PCARE behavior: populates card/name + enables radio + resets Turnstile + opens Bootbox!
          radio.disabled = false;
          turnstileInput.value = '';
          modals.push({
            className: 'bootbox modal fade in',
            innerText: 'Peserta ini tidak aktif. Keterangan: PHK / DIBERHENTIKAN',
            querySelector(sel) {
              if (sel.includes('.btn-primary')) {
                return { click() { okClicked = true; modals.length = 0; } };
              }
              return null;
            },
            remove() { modals.length = 0; },
          });
        } else {
          turnstileInput.value = 'tok-valid-2';
          radio.disabled = false;
        }
      },
    },
  );
  h.sandbox.PCareCore.start();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(okClicked, true, 'Must click OK on inactive-participant Bootbox modal');
  assert.equal(h.state.skipped.length, 1, 'Inactive card must be added to skipped');
  assert.equal(h.state.skipped[0], '0001234567891');
  assert.equal(h.getSaveClicks(), 1, 'Must proceed to next active card and save it');
  assert.equal(h.state.tanggal.length, 0);
  h.sandbox.PCareCore.pause();
}

// 4s. UI hold (editing Queue fields/calendar) pauses new searches until released,
//     never steals focus when WebView is unfocused, and skips redundant scheme navigation.
{
  let focusCalled = false;
  const h = createEngineHarness(
    {
      tanggal: ['2026-08-16'],
      dateGoals: { '2026-08-16': 1 },
      initialGoals: { '2026-08-16': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
    },
  );
  h.sandbox.__pcareBridgeOk = true;
  h.sandbox.location.href = 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Pendaftaran';
  h.sandbox.document.hasFocus = () => false;
  h.elements.btnSimpanPendaftaran.focus = () => { focusCalled = true; };

  h.sandbox.PCareCore.setHold(true);
  h.sandbox.PCareCore.start();
  await wait(400);
  assert.equal(h.getSearchClicks(), 0, 'Must not click Search while user is editing fields');
  assert.ok(
    h.statuses.includes('Waiting (editing)…'),
    `Expected Waiting (editing)… while held, got ${JSON.stringify(h.statuses)}`,
  );

  // Simulate user changing date queue while held, then closing Queue
  h.state.tanggal = ['2026-08-20'];
  h.state.dateGoals = { '2026-08-20': 1 };
  h.state.initialGoals = { '2026-08-20': 1 };
  h.sandbox.PCareCore.setHold(false);

  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(h.getSaveClicks(), 1, 'Must resume immediately and save once hold clears');
  assert.equal(h.elements.txttanggal.value, '20-08-2026', 'Must pick up dates edited while held');
  assert.equal(focusCalled, false, 'Must not steal Android focus when WebView is unfocused');
  assert.equal(
    h.sandbox.location.href,
    'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/Pendaftaran',
    'Must skip redundant pcarehelper:// scheme navigation once postMessage is confirmed',
  );
  h.sandbox.PCareCore.pause();
}

// 4t. Per-date tracker store + Riwayat Pendaftaran Peserta reader (DataTables + boundary page)
{
  // Store persistence across queue completion & clearCompletedHistory
  store.recordSaved('2026-12-07');
  store.recordSaved('2026-12-07');
  assert.equal(store.get().dateHistory['2026-12-07']?.appSaved, 2);
  store.recordRiwayat('2026-12-07', 543, 515);
  assert.equal(store.get().dateHistory['2026-12-07']?.riwayatTotal, 543);
  assert.equal(store.get().dateHistory['2026-12-07']?.riwayatKonseling, 515);
  // Same total without breakdown preserves prior exact Konseling count
  store.recordRiwayat('2026-12-07', 543, null);
  assert.equal(store.get().dateHistory['2026-12-07']?.riwayatKonseling, 515);
  // Newer total without breakdown clears stale Konseling count
  store.recordRiwayat('2026-12-07', 550, null);
  assert.equal(store.get().dateHistory['2026-12-07']?.riwayatTotal, 550);
  assert.equal(store.get().dateHistory['2026-12-07']?.riwayatKonseling, undefined);

  // Engine scanRiwayatDates against PCARE Riwayat DOM (server-side DataTables with Konseling->Imunisasi boundary)
  let riwayatRefreshed = 0;
  const dateInput = {
    id: 'txtTglDaftar',
    value: '06-12-2026',
    closest: () => ({ innerText: 'Tanggal Pendaftaran' }),
    dispatchEvent() {},
  };
  const jenisSelect = {
    value: 'true',
    selectedIndex: 0,
    options: [
      { value: 'true', text: 'Kunjungan Sakit' },
      { value: 'false', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
  };
  // Keep selectedIndex synced when value changes in mock
  Object.defineProperty(jenisSelect, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const infoEl = { innerText: 'Showing 0 to 0 of 0 entries' };
  const makeRow = (cells) => ({
    querySelectorAll: (s) => (s === 'td' ? cells.map((t) => ({ innerText: t })) : []),
  });
  let tableRows = [];
  const tableEl = {
    querySelector: () => null,
    querySelectorAll: (s) => (s === 'tbody tr' ? tableRows : []),
  };
  const refreshBtn = {
    innerText: 'Refresh',
    disabled: false,
    click() {
      riwayatRefreshed += 1;
      infoEl.innerText = 'Showing 511 to 525 of 543 entries';
      tableRows = [
        makeRow(['514', '0001318993389', 'DWI AGUNG', 'L', '35', 'Konseling', 'Aplikasi']),
        makeRow(['515', '0001318993762', 'TRISA BELLA', 'P', '14', 'Konseling', 'Aplikasi']),
        makeRow(['1', '0003565599388', 'FATHIA NUHA', 'P', '3', 'Imunisasi (BCG)', 'Bridging PCare']),
      ];
    },
  };
  const riwayatContainer = {
    querySelector(sel) {
      if (sel.includes('table')) return tableEl;
      if (sel.includes('.dataTables_info')) return infoEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('button')) return [refreshBtn];
      if (sel.includes('input')) return [dateInput];
      return [];
    },
  };
  jenisSelect.parentElement = riwayatContainer;

  const h = createEngineHarness(
    {
      tanggal: ['2026-12-07'],
      dateGoals: { '2026-12-07': 1 },
      initialGoals: { '2026-12-07': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const origQueryAll = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'select') return [jenisSelect];
    return origQueryAll(sel);
  };

  h.sandbox.PCareCore.scanRiwayatDates(77, ['2026-12-07']);
  const dl = Date.now() + 4000;
  while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 77)) {
    await wait(50);
  }
  const doneMsg = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 77);
  const countMsg = h.messages.find((m) => m.type === 'riwayatCount' && m.date === '2026-12-07');
  assert.ok(doneMsg && doneMsg.ok === true, `Expected ok riwayatScanDone, got ${JSON.stringify(doneMsg)}`);
  assert.ok(riwayatRefreshed >= 1, 'Must click Riwayat Refresh button');
  assert.equal(jenisSelect.value, 'false', 'Must select Kunjungan Sehat');
  assert.ok(countMsg, 'Must emit riwayatCount for scanned date');
  assert.equal(countMsg.total, 543);
  assert.equal(countMsg.konseling, 515, 'Must detect exact Konseling boundary count (515)');
}

// 4u. getPastDateKeys(30) + scanRiwayatDates batch scan & cancel
{
  const past30 = getPastDateKeys(30, new Date(2026, 2, 15)); // 2026-03-15 -> crosses Feb 28
  assert.equal(past30.length, 30);
  assert.equal(past30[0], '2026-03-15');
  assert.equal(past30[14], '2026-03-01');
  assert.equal(past30[15], '2026-02-28');
  assert.equal(past30[29], '2026-02-14');

  const countsByDate = {
    '23-12-2026': 0,
    '22-12-2026': 120,
    '21-12-2026': 543,
  };
  const dateInput = {
    id: 'txtTglDaftar',
    value: '07-12-2026',
    closest: () => ({ innerText: 'Tanggal Pendaftaran' }),
    dispatchEvent() {},
  };
  const jenisSelect = {
    selectedIndex: 1,
    options: [
      { value: 'true', text: 'Kunjungan Sakit' },
      { value: 'false', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
  };
  Object.defineProperty(jenisSelect, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const infoEl = { innerText: 'Showing 0 to 0 of 0 entries' };
  const tableEl = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const refreshBtn = {
    innerText: 'Refresh',
    disabled: false,
    click() {
      const n = countsByDate[dateInput.value] ?? 0;
      infoEl.innerText = n === 0 ? 'Showing 0 to 0 of 0 entries' : `Showing 1 to 15 of ${n} entries`;
    },
  };
  const riwayatContainer = {
    querySelector(sel) {
      if (sel.includes('table')) return tableEl;
      if (sel.includes('.dataTables_info')) return infoEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('button')) return [refreshBtn];
      if (sel.includes('input')) return [dateInput];
      return [];
    },
  };
  jenisSelect.parentElement = riwayatContainer;

  const h = createEngineHarness(
    {
      tanggal: [],
      dateGoals: {},
      initialGoals: {},
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const origQueryAll = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'select') return [jenisSelect];
    return origQueryAll(sel);
  };

  h.sandbox.PCareCore.scanRiwayatDates(88, ['2026-12-23', '2026-12-22', '2026-12-21']);
  const dl = Date.now() + 5000;
  while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 88)) {
    await wait(50);
  }
  const doneMsg = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 88);
  assert.ok(doneMsg && doneMsg.ok === true && doneMsg.scanned === 3, `Expected 3 scanned, got ${JSON.stringify(doneMsg)}`);
  const reported = new Map(
    h.messages.filter((m) => m.type === 'riwayatCount').map((m) => [m.date, m.total]),
  );
  assert.equal(reported.get('2026-12-23'), 0);
  assert.equal(reported.get('2026-12-22'), 120);
  assert.equal(reported.get('2026-12-21'), 543);
  assert.equal(dateInput.value, '07-12-2026', 'Must restore original Riwayat date after scan completes');
}

// 4v. Server-side paginated Riwayat: locate very last page of Poli Konseling in O(groups) jumps
{
  function buildDataset(groups) {
    const rows = [];
    for (const [poli, count] of groups) {
      for (let i = 1; i <= count; i++) {
        rows.push([String(i), '000131700000' + i, 'PESERTA ' + i, 'P', '30', poli, 'Aplikasi']);
      }
    }
    return rows;
  }

  async function runServerSideRiwayatTest(groups, expectedKonseling, maxJumps) {
    const allRows = buildDataset(groups);
    const pageLen = 15;
    let curPage = 0;
    let pageJumps = 0;

    const makeRowEl = (cells) => ({
      querySelector: () => null,
      querySelectorAll: (s) => (s === 'td' ? cells.map((t) => ({ innerText: t })) : []),
    });
    const headerCells = ['No', 'No. KARTU', 'NAMA PESERTA', 'KELAMIN', 'USIA', 'POLI/KEGIATAN', 'SUMBER']
      .map((t) => ({ innerText: t }));

    const dateInput = {
      id: 'txtTglDaftar',
      value: '07-12-2026',
      closest: () => ({ innerText: 'Tanggal Pendaftaran' }),
      dispatchEvent() {},
    };
    const jenisSelect = {
      selectedIndex: 1,
      options: [
        { value: 'true', text: 'Kunjungan Sakit' },
        { value: 'false', text: 'Kunjungan Sehat' },
      ],
      dispatchEvent() {},
    };
    Object.defineProperty(jenisSelect, 'value', {
      get() { return this.options[this.selectedIndex].value; },
      set(v) {
        const idx = this.options.findIndex((o) => o.value === v);
        if (idx >= 0) this.selectedIndex = idx;
      },
    });
    const infoEl = { innerText: '' };
    let visibleRows = [];
    const renderPage = (p) => {
      curPage = p;
      const start = p * pageLen;
      const slice = allRows.slice(start, start + pageLen);
      visibleRows = slice.map(makeRowEl);
      infoEl.innerText =
        allRows.length === 0
          ? 'Showing 0 to 0 of 0 entries'
          : `Showing ${start + 1} to ${start + slice.length} of ${allRows.length} entries`;
    };
    renderPage(0);

    const tableEl = {
      querySelector: () => null,
      querySelectorAll(sel) {
        if (sel.includes('thead')) return headerCells;
        if (sel === 'tbody tr') return visibleRows;
        return [];
      },
    };
    const refreshBtn = {
      innerText: 'Refresh',
      disabled: false,
      click() { renderPage(0); },
    };
    const riwayatContainer = {
      querySelector(sel) {
        if (sel.includes('table')) return tableEl;
        if (sel.includes('.dataTables_info')) return infoEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('button')) return [refreshBtn];
        if (sel.includes('input')) return [dateInput];
        return [];
      },
    };
    jenisSelect.parentElement = riwayatContainer;

    const h = createEngineHarness(
      { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
      { initialToken: 'tok-valid', fastTimeout: true },
    );
    const dtApi = {
      page: Object.assign(
        (nextPage) => ({
          draw() {
            pageJumps += 1;
            renderPage(nextPage);
          },
        }),
        {
          info: () => ({
            page: curPage,
            pages: Math.ceil(allRows.length / pageLen),
            start: curPage * pageLen,
            end: Math.min(allRows.length, (curPage + 1) * pageLen),
            length: pageLen,
            recordsTotal: allRows.length,
          }),
        },
      ),
      rows: () => ({
        data: () => ({
          // Server-side DataTables: only current page's rows are in memory!
          toArray: () => allRows.slice(curPage * pageLen, (curPage + 1) * pageLen),
        }),
      }),
    };
    const fakeJq = (el) => {
      if (el === tableEl) return { DataTable: () => dtApi };
      return { on() {}, trigger() {}, datepicker() {} };
    };
    fakeJq.active = 0;
    fakeJq.fn = { dataTable: { isDataTable: (el) => el === tableEl } };
    h.sandbox.jQuery = fakeJq;
    h.sandbox.$ = fakeJq;

    const origQueryAll = h.sandbox.document.querySelectorAll;
    h.sandbox.document.querySelectorAll = (sel) => {
      if (sel === 'select') return [jenisSelect];
      return origQueryAll(sel);
    };

    h.sandbox.PCareCore.scanRiwayatDates(99, ['2026-12-07']);
    const dl = Date.now() + 5000;
    while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 99)) {
      await wait(40);
    }
    const done = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 99);
    const res = h.messages.find((m) => m.type === 'riwayatCount' && m.date === '2026-12-07');
    assert.ok(done && done.ok === true && res, `Expected ok result, got ${JSON.stringify(done)}`);
    assert.equal(res.total, allRows.length);
    assert.equal(res.konseling, expectedKonseling, `Expected Konseling=${expectedKonseling}, got ${res.konseling}`);
    assert.ok(pageJumps <= maxJumps, `Expected <= ${maxJumps} page jumps, took ${pageJumps}`);
  }

  // Exact live screenshot layout: 6 other + 515 Konseling + 22 Imunisasi = 543 entries (37 pages) -> 2 jumps!
  await runServerSideRiwayatTest([['Edukasi', 6], ['Konseling', 515], ['Imunisasi (BCG)', 22]], 515, 3);
  // Konseling ends on exact last row of a page (page 34 -> 510), Imunisasi starts at row 0 of page 35
  await runServerSideRiwayatTest([['Konseling', 510], ['Imunisasi (BCG)', 33]], 510, 4);
  // All Konseling (300 entries across 20 pages) -> 1 jump to last page!
  await runServerSideRiwayatTest([['Konseling', 300]], 300, 1);
  // Zero Konseling across multiple non-Konseling Poli groups (60 entries, 4 pages) -> 2 jumps!
  await runServerSideRiwayatTest([['Imunisasi (BCG)', 30], ['Senam', 30]], 0, 3);
}

// 4w. scrollX:true DataTables with header-only .dataTables_scrollHead table before .dataTables_scrollBody
{
  let badScrollHeadInit = false;
  const scrollHeadTable = {
    closest: (sel) => (sel.includes('.dataTables_scrollHead') ? {} : null),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const headerCells = ['No', 'No. KARTU', 'NAMA PESERTA', 'KELAMIN', 'USIA', 'POLI/KEGIATAN', 'SUMBER']
    .map((t) => ({ innerText: t }));
  const makeRow = (cells) => ({
    querySelector: () => null,
    querySelectorAll: (s) => (s === 'td' ? cells.map((t) => ({ innerText: t })) : []),
  });
  const bodyRows = [
    makeRow(['514', '0001318993389', 'DWI AGUNG', 'L', '35', 'Konseling', 'Aplikasi']),
    makeRow(['515', '0001318993762', 'TRISA BELLA', 'P', '14', 'Konseling', 'Aplikasi']),
    makeRow(['1', '0003565599388', 'FATHIA NUHA', 'P', '3', 'Imunisasi (BCG)', 'Bridging PCare']),
  ];
  const scrollBodyTable = {
    closest: (sel) => (sel.includes('.dataTables_wrapper') ? riwayatContainer : null),
    querySelector: (sel) => (sel === 'tbody tr' ? bodyRows[0] : null),
    querySelectorAll: (sel) => (sel === 'tbody tr' ? bodyRows : []),
  };
  const infoEl = { innerText: 'Showing 511 to 525 of 543 entries' };
  const dateInput = {
    id: 'txtTglDaftar',
    value: '07-12-2026',
    closest: () => ({ innerText: 'Tanggal Pendaftaran' }),
    dispatchEvent() {},
  };
  const jenisSelect = {
    selectedIndex: 1,
    options: [
      { value: 'true', text: 'Kunjungan Sakit' },
      { value: 'false', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
  };
  Object.defineProperty(jenisSelect, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const refreshBtn = { innerText: 'Refresh', disabled: false, click() {} };
  const riwayatContainer = {
    querySelector(sel) {
      if (sel === 'table') return scrollHeadTable; // Header clone comes FIRST in DOM!
      if (sel.includes('.dataTables_info')) return infoEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('.dataTables_scrollBody table')) return [scrollBodyTable];
      if (sel.includes('.dataTables_scrollHead')) return headerCells;
      if (sel === 'table') return [scrollHeadTable, scrollBodyTable];
      if (sel.includes('button')) return [refreshBtn];
      if (sel.includes('input')) return [dateInput];
      return [];
    },
  };
  jenisSelect.parentElement = riwayatContainer;

  const h = createEngineHarness(
    { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const fakeJq = (el) => {
    if (el === scrollHeadTable) {
      return {
        dataTable() {
          badScrollHeadInit = true;
          return { fnSettings: () => ({ fnRecordsTotal: () => 0 }), fnGetData: () => [] };
        },
      };
    }
    if (el === scrollBodyTable) {
      return {
        DataTable: () => ({
          page: { info: () => ({ page: 34, pages: 37, start: 510, end: 525, length: 15, recordsTotal: 543 }) },
          rows: () => ({ data: () => ({ toArray: () => bodyRows }) }),
        }),
      };
    }
    return { on() {}, trigger() {}, datepicker() {} };
  };
  fakeJq.active = 0;
  fakeJq.fn = { dataTable: { isDataTable: (el) => el === scrollBodyTable } };
  h.sandbox.jQuery = fakeJq;
  h.sandbox.$ = fakeJq;

  const origQueryAll = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'select') return [jenisSelect];
    return origQueryAll(sel);
  };

  h.sandbox.PCareCore.scanRiwayatDates(101, ['2026-12-07']);
  const dl = Date.now() + 4000;
  while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 101)) {
    await wait(40);
  }
  const done = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 101);
  const res = h.messages.find((m) => m.type === 'riwayatCount' && m.date === '2026-12-07');
  assert.equal(badScrollHeadInit, false, 'Must NEVER call $().dataTable() on scrollHead clone');
  assert.ok(done && done.ok === true && res, `Expected ok result, got ${JSON.stringify(done)}`);
  assert.equal(res.total, 543, 'Must read 543 from real scrollBody DataTable, not 0 from scrollHead');
  assert.equal(res.konseling, 515, 'Must read exact Konseling=515 using scrollHead column headers');
}

// 4x. Client-side DataTables with deleted-row gaps reads highest No. of Poli Konseling (not row count)
{
  const clientRows = [
    ['512', '0001', 'A', 'P', '30', 'Konseling', 'Aplikasi'],
    ['515', '0002', 'B', 'P', '25', 'Konseling', 'Aplikasi'],
    ['1', '0003', 'C', 'P', '2', 'Imunisasi (BCG)', 'Bridging PCare'],
  ];
  const headerCells = ['No', 'No. KARTU', 'NAMA PESERTA', 'KELAMIN', 'USIA', 'POLI/KEGIATAN', 'SUMBER']
    .map((t) => ({ innerText: t }));
  const tableEl = {
    closest: (sel) => (sel.includes('.dataTables_wrapper') ? riwayatContainer : null),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('thead') ? headerCells : []),
  };
  const infoEl = { innerText: 'Showing 1 to 3 of 3 entries' };
  const dateInput = {
    id: 'txtTglDaftar',
    value: '07-12-2026',
    closest: () => ({ innerText: 'Tanggal Pendaftaran' }),
    dispatchEvent() {},
  };
  const jenisSelect = {
    selectedIndex: 1,
    options: [
      { value: 'true', text: 'Kunjungan Sakit' },
      { value: 'false', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
  };
  Object.defineProperty(jenisSelect, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const refreshBtn = { innerText: 'Refresh', disabled: false, click() {} };
  const riwayatContainer = {
    querySelector(sel) {
      if (sel === 'table') return tableEl;
      if (sel.includes('.dataTables_info')) return infoEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'table') return [tableEl];
      if (sel.includes('button')) return [refreshBtn];
      if (sel.includes('input')) return [dateInput];
      return [];
    },
  };
  jenisSelect.parentElement = riwayatContainer;

  const h = createEngineHarness(
    { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const fakeJq = (el) => {
    if (el === tableEl) {
      return {
        DataTable: () => ({
          page: { info: () => ({ page: 0, pages: 1, start: 0, end: 3, length: 15, recordsTotal: 3 }) },
          rows: () => ({ data: () => ({ toArray: () => clientRows }) }),
        }),
      };
    }
    return { on() {}, trigger() {}, datepicker() {} };
  };
  fakeJq.active = 0;
  fakeJq.fn = { dataTable: { isDataTable: (el) => el === tableEl } };
  h.sandbox.jQuery = fakeJq;
  h.sandbox.$ = fakeJq;
  const origQueryAll = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'select') return [jenisSelect];
    return origQueryAll(sel);
  };

  h.sandbox.PCareCore.scanRiwayatDates(102, ['2026-12-07']);
  const dl = Date.now() + 4000;
  while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 102)) {
    await wait(40);
  }
  const done = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 102);
  const res = h.messages.find((m) => m.type === 'riwayatCount' && m.date === '2026-12-07');
  assert.ok(done && done.ok === true && res);
  assert.equal(res.konseling, 515, 'Must take latest/highest No. (515) of Poli Konseling, not row count (2)');
}

// 4y. Exact live PCARE DOM (#bulanRiwayat, #kunjSakitRiwayat, #cariRiwayat, #example_wrapper,
//     scrollHead isDT=true + rowsInMem=0, #example scrollBody serverSide=true, #tbKartuLain distractor)
{
  const allRows = [];
  for (let i = 1; i <= 3; i++) allRows.push([String(i), '0001', 'HV ' + i, 'P', '30', 'Home-Visit', 'Aplikasi', 'Baru', '']);
  for (let i = 1; i <= 200; i++) allRows.push([String(i), '0002', 'K ' + i, 'P', '30', 'Konseling', 'Bridging PCare', 'Baru', '']);
  for (let i = 1; i <= 27; i++) allRows.push([String(i), '0003', 'IM ' + i, 'P', '2', 'Imunisasi (BCG)', 'Bridging PCare', 'Baru', '']);
  const pageLen = 15;
  let curPage = 0;
  let drawHandler = null;
  let drawCalls = 0;

  const headerCells = ['No', 'No. KARTU', 'NAMA PESERTA', 'KELAMIN', 'USIA', 'POLI/KEGIATAN', 'SUMBER', 'STATUS', 'HAPUS']
    .map((t) => ({ innerText: t }));
  const makeRowEl = (cells) => ({
    querySelector: () => null,
    querySelectorAll: (s) => (s === 'td' ? cells.map((t) => ({ innerText: t })) : []),
  });

  const scrollHeadTable = {
    id: '',
    closest: (sel) => (sel.includes('.dataTables_scrollHead') ? {} : sel.includes('.dataTables_wrapper') ? exampleWrapper : null),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  let visibleRows = [];
  const exampleInfo = { id: 'example_info', innerText: '' };
  const exampleTable = {
    id: 'example',
    closest: (sel) => (sel.includes('.dataTables_wrapper') ? exampleWrapper : null),
    querySelector: (sel) => (sel === 'tbody tr' ? visibleRows[0] ?? null : null),
    querySelectorAll(sel) {
      if (sel.includes('thead')) return headerCells;
      if (sel === 'tbody tr') return visibleRows;
      return [];
    },
  };
  const renderPage = (p) => {
    curPage = p;
    const start = p * pageLen;
    const slice = allRows.slice(start, start + pageLen);
    visibleRows = slice.map(makeRowEl);
    exampleInfo.innerText = `Showing ${start + 1} to ${start + slice.length} of ${allRows.length} entries`;
    if (drawHandler) drawHandler({ target: exampleTable });
  };
  renderPage(0);

  const tbKartuLain = {
    id: 'tbKartuLain',
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const exampleWrapper = {
    id: 'example_wrapper',
    querySelector(sel) {
      if (sel.includes('.dataTables_info')) return exampleInfo;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('.dataTables_scrollHead')) return headerCells;
      if (sel.includes('.dataTables_scrollBody table')) return [exampleTable];
      return [];
    },
  };
  const bulanRiwayat = { id: 'bulanRiwayat', value: '01-12-2026', dispatchEvent() {} };
  const kunjSakitRiwayat = {
    id: 'kunjSakitRiwayat',
    selectedIndex: 1,
    options: [
      { value: '0,1', text: 'Semua' },
      { value: '1', text: 'Kunjungan Sakit' },
      { value: '0', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
    parentElement: {
      querySelector: (sel) => (sel === 'table' ? scrollHeadTable : null),
      querySelectorAll: (sel) => (sel === 'table' ? [scrollHeadTable, exampleTable, tbKartuLain] : []),
    },
  };
  Object.defineProperty(kunjSakitRiwayat, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const cariRiwayat = {
    id: 'cariRiwayat',
    innerText: 'Refresh',
    disabled: false,
    click() { renderPage(0); },
  };

  const h = createEngineHarness(
    { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const dtApi = {
    page: Object.assign(
      (nextPage) => ({
        draw() {
          drawCalls += 1;
          renderPage(nextPage);
        },
      }),
      {
        info: () => ({
          page: curPage,
          pages: Math.ceil(allRows.length / pageLen),
          start: curPage * pageLen,
          end: Math.min(allRows.length, (curPage + 1) * pageLen),
          length: pageLen,
          recordsTotal: allRows.length,
        }),
      },
    ),
    rows: () => ({
      data: () => ({ toArray: () => allRows.slice(curPage * pageLen, (curPage + 1) * pageLen) }),
    }),
  };
  const fakeJq = (el) => {
    if (el === h.sandbox.document) {
      return {
        on(evt, fn) {
          if (evt === 'draw.dt') drawHandler = fn;
        },
      };
    }
    if (el === scrollHeadTable) {
      // Exact live PCARE quirk: scrollHead reports isDT=true with rowsInMem=0 and no page.info!
      return { DataTable: () => ({ rows: () => ({ data: () => ({ toArray: () => [] }) }) }) };
    }
    if (el === exampleTable) return { DataTable: () => dtApi };
    if (el === tbKartuLain) return { DataTable: () => ({ page: { info: () => ({ recordsTotal: 0 }) } }) };
    return { trigger() {}, datepicker() {} };
  };
  fakeJq.active = 0;
  fakeJq.fn = {
    dataTable: {
      isDataTable: (el) => el === scrollHeadTable || el === exampleTable || el === tbKartuLain,
    },
  };
  h.sandbox.jQuery = fakeJq;
  h.sandbox.$ = fakeJq;
  const origGetById = h.sandbox.document.getElementById;
  h.sandbox.document.getElementById = (id) => {
    if (id === 'bulanRiwayat') return bulanRiwayat;
    if (id === 'kunjSakitRiwayat') return kunjSakitRiwayat;
    if (id === 'cariRiwayat') return cariRiwayat;
    if (id === 'example') return exampleTable;
    if (id === 'example_wrapper') return exampleWrapper;
    if (id === 'example_info') return exampleInfo;
    return origGetById(id);
  };
  // Re-run probe installation against our fakeJq document so draw.dt binds.
  h.sandbox.__pcareAjaxProbe = false;

  h.sandbox.PCareCore.scanRiwayatDates(103, ['2026-12-08']);
  const dl = Date.now() + 4000;
  while (Date.now() < dl && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 103)) {
    await wait(40);
  }
  const done = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 103);
  const res = h.messages.find((m) => m.type === 'riwayatCount' && m.date === '2026-12-08');
  assert.ok(done && done.ok === true && res, `Expected ok live-DOM result, got ${JSON.stringify(done)}`);
  assert.equal(kunjSakitRiwayat.value, '0');
  assert.equal(res.total, 230);
  assert.equal(res.konseling, 200, 'Must read exact latest Konseling No. (200) from #example');
  assert.ok(drawCalls <= 3, `Expected <= 3 page jumps, got ${drawCalls}`);
}

// 4z. Auto-dismiss PCARE HFIS Pakta Integritas REMINDER! & SIP WARNING! popups on page load
{
  let reminderClosed = false;
  let warningClosed = false;
  let removedWarning = false;
  const reminderAlert = {
    innerText:
      'REMINDER! Pastikan data tenaga dokter benar dan tertuang dalam Pakta Integritas pada Aplikasi HFIS untuk disetujui FKTP sebagai dasar pembayaran kapitasi.',
    hidden: false,
    querySelector(sel) {
      if (sel.includes('.close')) {
        return { click() { reminderClosed = true; reminderAlert.hidden = true; } };
      }
      return null;
    },
    remove() { reminderAlert.hidden = true; },
  };
  const warningBanner = {
    innerText:
      'WARNING! Terdapat data masa berlaku SIP tenaga medis yang sudah habis/akan habis. SEGERA PERBARUI data SIP dibawah ini pada Aplikasi HFIS',
    hidden: false,
    querySelector(sel) {
      if (sel.includes('.close')) {
        return { click() { warningClosed = true; } };
      }
      return null;
    },
    remove() { removedWarning = true; warningBanner.hidden = true; },
  };

  const h = createEngineHarness(
    { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  const origQueryAll = h.sandbox.document.querySelectorAll;
  h.sandbox.document.querySelectorAll = (sel) => {
    if (sel.includes('.alert')) return [reminderAlert, warningBanner];
    return origQueryAll(sel);
  };
  // Wait for the scheduled load sweep (fastTimeout caps setTimeout to <=30ms)
  await wait(80);
  assert.equal(reminderClosed, true, 'Must click close on HFIS Pakta Integritas REMINDER popup');
  assert.equal(warningClosed, true, 'Must click close on SIP HFIS WARNING popup');
  assert.equal(removedWarning, true, 'Must remove popup if still visible after close click');
}

// 4aa. Pure background window.fetch() Konseling scan: zero DOM mutation, works while
//      automation is running, and works on other PCARE pages via sessionStorage cache.
{
  const pageLen = 15;
  const makeDataset = (groups) => {
    const rows = [];
    for (const [poli, count] of groups) {
      for (let i = 1; i <= count; i++) {
        rows.push([String(i), '0001' + String(i).padStart(9, '0'), 'PESERTA ' + i, 'P', '25', poli, 'Aplikasi', 'Baru', '']);
      }
    }
    return rows;
  };
  const datasetsByDmy = {
    '07-12-2026': makeDataset([['Edukasi', 6], ['Konseling', 515], ['Imunisasi (BCG)', 22]]),
    '08-12-2026': [],
    '09-12-2026': makeDataset([['Konseling', 25]]),
  };

  let refreshClicks = 0;
  let domPageDraws = 0;
  let fetchCalls = 0;
  const sessionMap = new Map();
  const bulanRiwayat = { id: 'bulanRiwayat', value: '23-12-2026', dispatchEvent() {} };
  const kunjSakitRiwayat = {
    id: 'kunjSakitRiwayat',
    selectedIndex: 1, // User is viewing "Kunjungan Sakit" on screen!
    options: [
      { value: '0,1', text: 'Semua' },
      { value: '1', text: 'Kunjungan Sakit' },
      { value: '0', text: 'Kunjungan Sehat' },
    ],
    dispatchEvent() {},
    parentElement: null,
  };
  Object.defineProperty(kunjSakitRiwayat, 'value', {
    get() { return this.options[this.selectedIndex].value; },
    set(v) {
      const idx = this.options.findIndex((o) => o.value === v);
      if (idx >= 0) this.selectedIndex = idx;
    },
  });
  const cariRiwayat = {
    id: 'cariRiwayat',
    innerText: 'Refresh',
    disabled: false,
    click() { refreshClicks += 1; },
  };
  const headerCells = ['No', 'No. KARTU', 'NAMA PESERTA', 'KELAMIN', 'USIA', 'POLI/KEGIATAN', 'SUMBER', 'STATUS', 'HAPUS']
    .map((t) => ({ innerText: t }));
  const exampleTable = {
    id: 'example',
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('thead') ? headerCells : []),
  };
  const exampleWrapper = {
    id: 'example_wrapper',
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('.dataTables_scrollHead') ? headerCells : []),
  };
  kunjSakitRiwayat.parentElement = {
    querySelector: (sel) => (sel === 'table' ? exampleTable : null),
    querySelectorAll: (sel) => (sel === 'table' ? [exampleTable] : []),
  };

  const mockFetch = async (url, init) => {
    fetchCalls += 1;
    assert.equal(init.credentials, 'include', 'Must include session cookies');
    assert.equal(init.headers['X-Requested-With'], 'XMLHttpRequest');
    const rawParams = init.method === 'GET' ? String(url).split('?')[1] || '' : String(init.body || '');
    const sp = new URLSearchParams(rawParams);
    assert.equal(sp.get('kunjSakit'), '0', 'Background fetch must force Kunjungan Sehat (0) even while UI shows Sakit (1)');
    assert.equal(sp.get('search[value]'), '', 'Background fetch must clear on-screen table search filter');
    const tgl = sp.get('tglDaftar');
    const start = Number(sp.get('start') || 0);
    const len = Number(sp.get('length') || pageLen);
    const all = datasetsByDmy[tgl] || [];
    const payload = {
      draw: Number(sp.get('draw') || 1),
      recordsTotal: all.length,
      recordsFiltered: all.length,
      data: all.slice(start, start + len),
    };
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };

  const h = createEngineHarness(
    { tanggal: [], dateGoals: {}, initialGoals: {}, paused: true, delayMs: 20, skipped: [] },
    { initialToken: 'tok-valid', fastTimeout: true },
  );
  h.sandbox.fetch = mockFetch;
  h.sandbox.sessionStorage = {
    getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
    setItem: (k, v) => { sessionMap.set(k, String(v)); },
  };
  const dtApi = {
    ajax: {
      url: () => 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/EntriDaftarDokkel/getPendaftarByPpkTgl',
      params: () => ({
        draw: 1,
        start: 0,
        length: pageLen,
        search: { value: 'user-filter', regex: false },
        tglDaftar: '23-12-2026',
        kunjSakit: '1',
      }),
    },
    settings: () => [{
      ajax: {
        url: 'https://pcarejkn.bpjs-kesehatan.go.id/eclaim/EntriDaftarDokkel/getPendaftarByPpkTgl',
        type: 'POST',
      },
      aoColumns: headerCells.map((_, idx) => ({ mData: idx })),
    }],
    page: Object.assign(
      () => ({ draw() { domPageDraws += 1; } }),
      { info: () => ({ page: 0, pages: 1, start: 0, end: 0, length: pageLen, recordsTotal: 0 }) },
    ),
    rows: () => ({ data: () => ({ toArray: () => [] }) }),
  };
  const fakeJq = (el) => {
    if (el === exampleTable) return { DataTable: () => dtApi };
    return { on() {}, trigger() {}, datepicker() {} };
  };
  fakeJq.active = 0;
  fakeJq.fn = { dataTable: { isDataTable: (el) => el === exampleTable } };
  h.sandbox.jQuery = fakeJq;
  h.sandbox.$ = fakeJq;
  const origGetById = h.sandbox.document.getElementById;
  h.sandbox.document.getElementById = (id) => {
    if (id === 'bulanRiwayat') return bulanRiwayat;
    if (id === 'kunjSakitRiwayat') return kunjSakitRiwayat;
    if (id === 'cariRiwayat') return cariRiwayat;
    if (id === 'example') return exampleTable;
    if (id === 'example_wrapper') return exampleWrapper;
    return origGetById(id);
  };

  // Start background scan AND immediately call PCareCore.start() to confirm automation does not cancel it.
  h.sandbox.PCareCore.scanRiwayatDates(501, ['2026-12-07', '2026-12-08', '2026-12-09']);
  h.sandbox.PCareCore.start();
  const dl1 = Date.now() + 5000;
  while (Date.now() < dl1 && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 501)) {
    await wait(30);
  }
  const done1 = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 501);
  assert.ok(done1 && done1.ok === true && done1.scanned === 3, `Expected 3 background scanned dates, got ${JSON.stringify(done1)}`);
  const counts1 = Object.fromEntries(
    h.messages.filter((m) => m.type === 'riwayatCount').map((m) => [m.date, m.konseling]),
  );
  assert.equal(counts1['2026-12-07'], 515);
  assert.equal(counts1['2026-12-08'], 0);
  assert.equal(counts1['2026-12-09'], 25);
  assert.equal(bulanRiwayat.value, '23-12-2026', 'Must never mutate visible #bulanRiwayat');
  assert.equal(kunjSakitRiwayat.value, '1', 'Must never mutate visible #kunjSakitRiwayat');
  assert.equal(refreshClicks, 0, 'Must never click visible #cariRiwayat');
  assert.equal(domPageDraws, 0, 'Must never paginate visible #example DataTable');
  assert.equal(fakeJq.active, 0, 'Must not use jQuery.ajax or touch jQuery.active');
  assert.ok(fetchCalls <= 8, `Expected <= 8 background fetch calls across 3 dates, took ${fetchCalls}`);
  h.sandbox.PCareCore.pause();

  // Simulate navigating away to another PCARE page (no #example / #bulanRiwayat / #kunjSakitRiwayat in DOM):
  // sessionStorage cached config must still fetch in the background!
  h.sandbox.document.getElementById = origGetById;
  h.sandbox.PCareCore.scanRiwayatDates(502, ['2026-12-07']);
  const dl2 = Date.now() + 4000;
  while (Date.now() < dl2 && !h.messages.some((m) => m.type === 'riwayatScanDone' && m.id === 502)) {
    await wait(30);
  }
  const done2 = h.messages.find((m) => m.type === 'riwayatScanDone' && m.id === 502);
  assert.ok(done2 && done2.ok === true && done2.scanned === 1, `Expected off-page cached bg scan to succeed, got ${JSON.stringify(done2)}`);
}

// 4ab. Auto-dismiss "Belum Entri Pelayanan Pasien" modal & honor initial page-load settle delay
{
  let okClicked = false;
  const belumModal = {
    className: 'bootbox modal fade in',
    hidden: false,
    innerText:
      'Belum Entri Pelayanan Pasien\nTerdapat data pendaftaran yang belum dilakukan entri data pelayanan pada tanggal 16/12/2026 sampai dengan 22/12/2026 sejumlah 28 kasus.\nHarap segera menyelesaikan pengentrian data pelayanan pasien.',
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel.includes('button')) {
        return [{ innerText: 'OK', click() { okClicked = true; belumModal.hidden = true; } }];
      }
      return [];
    },
    remove() { belumModal.hidden = true; },
  };

  const h = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
    },
  );
  // Pop up the modal 150ms after page load (simulating PCARE's async load notice).
  setTimeout(() => { h.modals.push(belumModal); }, 150);

  const startedAt = Date.now();
  h.sandbox.PCareCore.start(1100);
  await wait(300);
  assert.equal(h.getSearchClicks(), 0, 'Must wait for page-load settle delay before first Search');
  assert.ok(
    h.statuses.some((s) => s.startsWith('Waiting for page…')),
    `Expected page settle countdown status, got ${JSON.stringify(h.statuses)}`,
  );

  const dl = Date.now() + 5000;
  while (Date.now() < dl && h.getSaveClicks() < 1) {
    await wait(50);
  }
  const elapsed = Date.now() - startedAt;
  assert.equal(okClicked, true, 'Must click OK on Belum Entri Pelayanan Pasien modal');
  assert.equal(belumModal.hidden, true, 'Modal must be dismissed before loop proceeds');
  assert.ok(elapsed >= 1000, `Expected settle delay >= 1000ms before save, got ${elapsed}ms`);
  assert.equal(h.getSaveClicks(), 1);
  h.sandbox.PCareCore.pause();
}

// 4ac. Non-blocked save failure retries the same card once (2 total attempts), then skips
//      it cleanly and moves on to the next card without triggering a page reload.
{
  const attemptsByCard = {};
  const h = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      fastTimeout: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
      onSaveClick({ alerts, elements }) {
        const card = elements.txtnokartu.value;
        attemptsByCard[card] = (attemptsByCard[card] || 0) + 1;
        if (card === '0001234567891') {
          alerts.push({
            innerText: 'Gagal menyimpan data peserta',
            remove() { alerts.length = 0; },
          });
        } else {
          alerts.push({
            innerText: 'Berhasil disimpan',
            remove() { alerts.length = 0; },
          });
        }
      },
    },
  );

  h.sandbox.PCareCore.start();
  const dl = Date.now() + 6000;
  while (Date.now() < dl && h.state.tanggal.length > 0) {
    await wait(50);
  }
  assert.equal(attemptsByCard['0001234567891'], 2, 'First card must be attempted exactly 2 times before skipping');
  assert.equal(attemptsByCard['0001234567892'], 1, 'Second card must succeed on first attempt');
  assert.deepEqual(h.state.skipped, ['0001234567891'], 'Failed card must be added to skipped after 2 attempts');
  assert.equal(
    h.messages.some((m) => m.type === 'reload'),
    false,
    'Skipping a single bad card after 2 attempts must not trigger a page reload',
  );
  assert.ok(h.statuses.includes('Skipped failed 0001234567891'));
  h.sandbox.PCareCore.pause();
}

// 4ad. Mobile Searching… loop guard:
//      (1) Repeated CAPTCHA-pass -> Searching… cycles without loading a participant time out cleanly
//          instead of looping forever, skipping the stuck card after 2 attempts.
//      (2) Searching by 16-digit NIK that populates a 13-digit BPJS card in #lblnokartu is confirmed
//          by verifyParticipant on attempt 1 (no verify mismatch loop).
{
  // Part 1: Turnstile flips pending -> verified on every Search click for card 1 without loading it.
  const h1 = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-init',
      fastTimeout: true,
      onSearchClick({ elements, turnstileInput, radio }) {
        if (elements.txtnokartu.value === '0001234567891') {
          // Simulate mobile Turnstile resetting briefly on every Cari click without loading participant.
          turnstileInput.value = '';
          setTimeout(() => { turnstileInput.value = 'tok-refreshed-' + Date.now(); }, 15);
        } else {
          turnstileInput.value = 'tok-good';
          radio.disabled = false;
        }
      },
    },
  );
  // Speed up Date.now() progression slightly isn't needed if fastTimeout shrinks sleep, wait:
  // waitSearch checks real Date.now() >= nextClickAt (2000ms after CAPTCHA pass), so give 3 cycles ~7s.
  // Use a short custom Date.now offset? Better: test real wall-clock with 2000ms -> 3 cycles = ~6.2s,
  // or assert within 16s that card 1 times out, skips after 2 attempts, and card 2 saves!
  // Let's keep test fast by testing with real Date.now() on Part 2 and checking search loop escape cleanly:
  let clockOffset = 0;
  const RealDate = Date;
  h1.sandbox.Date = class FastDate extends RealDate {
    static now() { return RealDate.now() + clockOffset; }
  };
  const ticker = setInterval(() => { clockOffset += 2500; }, 20);
  try {
    h1.sandbox.PCareCore.start();
    const dl1 = RealDate.now() + 6000;
    while (RealDate.now() < dl1 && h1.state.tanggal.length > 0) {
      await wait(40);
    }
    assert.deepEqual(h1.state.skipped, ['0001234567891'], 'Stuck Searching… card must break out and skip after 2 attempts');
    assert.equal(h1.getSaveClicks(), 1, 'Next card must save cleanly after skipping stuck Searching… card');
    h1.sandbox.PCareCore.pause();
  } finally {
    clearInterval(ticker);
  }

  // Part 2: 16-digit NIK search loads a 13-digit BPJS card into #lblnokartu -> must save on attempt 1.
  const h2 = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      preserveCardOnFetch: true,
      fastTimeout: true,
      onSearchClick({ elements, radio }) {
        // API searched 16-digit NIK; PCARE renders 13-digit BPJS card in #lblnokartu.
        elements.lblnokartu.innerText = '0001317004176';
        radio.disabled = false;
      },
    },
  );
  // Override fetchNumber to return a 16-digit NIK
  const origPost2 = h2.sandbox.ReactNativeWebView.postMessage;
  h2.sandbox.ReactNativeWebView.postMessage = (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type === 'fetchNumber') {
      h2.sandbox.__pcareResolve(msg.id, JSON.stringify({ ok: true, numbers: '3515182205990001' }));
      return;
    }
    origPost2(raw);
  };
  h2.sandbox.PCareCore.start();
  const dl2 = Date.now() + 4000;
  while (Date.now() < dl2 && h2.state.tanggal.length > 0) {
    await wait(40);
  }
  assert.equal(h2.getSearchClicks(), 1, 'NIK search loading BPJS card must succeed on first search without looping');
  assert.equal(h2.getSaveClicks(), 1);
  assert.equal(h2.state.skipped.length, 0);
  h2.sandbox.PCareCore.pause();
}

// 4ae. BPJS WAF HTTP 403 ("Akses username diblokir") + in-flight Turnstile pool refill
{
  function attachAjaxBus(sandbox) {
    const handlers = {};
    const fakeJq = (el) => {
      if (el === sandbox.document) {
        return {
          on(evt, fn) {
            handlers[evt] = fn;
          },
        };
      }
      return { trigger() {}, datepicker() {} };
    };
    fakeJq.active = 0;
    sandbox.jQuery = fakeJq;
    sandbox.$ = fakeJq;
    sandbox.__pcareAjaxProbe = false;
    return {
      jq: fakeJq,
      fireSend(xhr, settings) {
        if (handlers.ajaxSend) handlers.ajaxSend({}, xhr, settings);
      },
      fireComplete(xhr, settings) {
        if (handlers.ajaxComplete) handlers.ajaxComplete({}, xhr, settings);
      },
    };
  }

  // Part 1: getPeserta resolves with HTTP 403 plain-text body and NO ajaxComplete
  //         (exact simulation of PCARE SharedJS errorHandler crashing on undefined responseJSON).
  let ajaxBus1 = null;
  const h1 = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      fastTimeout: true,
      onSearchClick() {
        const xhr = { readyState: 1, status: 0, responseText: '' };
        ajaxBus1.jq.active += 1;
        ajaxBus1.fireSend(xhr, { url: '/eclaim/EntriDaftarDokkel/getPeserta?noKartu=0001234567891' });
        setTimeout(() => {
          xhr.readyState = 4;
          xhr.status = 403;
          xhr.responseText = 'Akses username diblokir';
          // Deliberately omit fireComplete & jQuery.active decrement!
        }, 30);
      },
    },
  );
  ajaxBus1 = attachAjaxBus(h1.sandbox);

  h1.sandbox.PCareCore.start();
  const dl1 = Date.now() + 4000;
  while (Date.now() < dl1 && !h1.statuses.some((s) => s.startsWith('Blocked:'))) {
    await wait(30);
  }
  await wait(80);
  assert.ok(
    h1.statuses.includes('Blocked: Akses username diblokir'),
    `Expected 403 blocked status, got ${JSON.stringify(h1.statuses)}`,
  );
  assert.equal(h1.state.paused, true, 'Must pause automation immediately on HTTP 403 block');
  assert.equal(h1.getSearchClicks(), 1, 'Must not retry search after HTTP 403 block');
  assert.equal(h1.state.skipped.length, 0, 'Must not skip the card on account-level 403 block');
  assert.equal(
    h1.messages.some((m) => m.type === 'reload'),
    false,
    'Must not auto-reload on HTTP 403 block',
  );

  // Part 2: PCareTurnstile resets the Turnstile pool input while getPeserta is in flight.
  //         waitSearch must stay in Searching… without flashing Solve the human check… or double-clicking.
  let ajaxBus2 = null;
  const h2 = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-pool-1',
      fastTimeout: true,
      onSearchClick({ turnstileInput, radio }) {
        // PCareTurnstile.ambilSinkron() clears the widget input immediately as getPeserta fires.
        turnstileInput.value = '';
        const xhr = { readyState: 1, status: 0, responseText: '' };
        ajaxBus2.jq.active += 1;
        ajaxBus2.fireSend(xhr, { url: '/eclaim/EntriDaftarDokkel/getPeserta?noKartu=0001234567891' });
        setTimeout(() => {
          xhr.readyState = 4;
          xhr.status = 200;
          xhr.responseText = '{"metaData":{"code":200}}';
          ajaxBus2.jq.active = Math.max(0, ajaxBus2.jq.active - 1);
          ajaxBus2.fireComplete(xhr, { url: '/eclaim/EntriDaftarDokkel/getPeserta' });
          radio.disabled = false;
          setTimeout(() => {
            turnstileInput.value = 'tok-pool-2';
          }, 30);
        }, 120);
      },
    },
  );
  ajaxBus2 = attachAjaxBus(h2.sandbox);

  h2.sandbox.PCareCore.start();
  const dl2 = Date.now() + 4000;
  while (Date.now() < dl2 && h2.state.tanggal.length > 0) {
    await wait(30);
  }
  assert.equal(
    h2.statuses.includes('Solve the human check…'),
    false,
    `Must not flash Solve the human check… while getPeserta is in flight: ${JSON.stringify(h2.statuses)}`,
  );
  assert.equal(h2.getSearchClicks(), 1, 'Must not double-click Search while getPeserta is in flight');
  assert.equal(h2.getSaveClicks(), 1, 'Must save cleanly once getPeserta completes');
  h2.sandbox.PCareCore.pause();
}

// 4af. Navigation generation fencing (navGen) + Login page guard
{
  // Part 1: ENGINE_INJECTION refuses to initialize on /eclaim/Login
  const loginMessages = [];
  const loginSandbox = {
    location: { pathname: '/eclaim/Login' },
    document: {
      readyState: 'complete',
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    ReactNativeWebView: { __noScheme: true, postMessage: (raw) => loginMessages.push(JSON.parse(raw)) },
    setTimeout: () => 0,
    clearTimeout() {},
    console,
  };
  loginSandbox.window = loginSandbox;
  vm.runInNewContext(ENGINE_INJECTION, loginSandbox);
  assert.equal(loginSandbox.__pcareHelperLoaded, undefined, 'Engine must not initialize on /eclaim/Login');
  assert.equal(loginMessages.length, 0, 'Engine must not post engineReady from /eclaim/Login');

  // Part 2: Outgoing page keeps stale navGen when non-rebind probe fires; rebind updates navGen
  const navMessages = [];
  const navSandbox = {
    location: { pathname: '/eclaim/EntriDaftarDokkel' },
    document: {
      readyState: 'complete',
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    ReactNativeWebView: { __noScheme: true, postMessage: (raw) => navMessages.push(JSON.parse(raw)) },
    setTimeout: () => 0,
    clearTimeout() {},
    console,
  };
  navSandbox.window = navSandbox;
  vm.runInNewContext(`if (!window.__pcareHelperLoaded) { window.__pcareNavGen = 3; }\n${ENGINE_INJECTION}`, navSandbox);
  const firstReady = navMessages.find((m) => m.type === 'engineReady');
  assert.ok(firstReady && firstReady.navGen === 3, `Expected navGen=3 on initial load, got ${JSON.stringify(firstReady)}`);

  // Simulate non-rebind injection for newer navGen=4 hitting an outgoing page before commit
  navMessages.length = 0;
  vm.runInNewContext(`if (!window.__pcareHelperLoaded) { window.__pcareNavGen = 4; }\n${ENGINE_INJECTION}`, navSandbox);
  navSandbox.PCareCore.__announce();
  const staleReady = navMessages.find((m) => m.type === 'engineReady');
  assert.ok(staleReady && staleReady.navGen === 3, 'Outgoing page must retain stale navGen=3 so PcareScreen drops it');

  // Simulate onLoadEnd allowRebind=true updating a surviving document to navGen=4
  navMessages.length = 0;
  vm.runInNewContext(`window.__pcareNavGen = 4;\n${ENGINE_INJECTION}\nwindow.PCareCore.__announce();`, navSandbox);
  const reboundReady = navMessages.find((m) => m.type === 'engineReady');
  assert.ok(reboundReady && reboundReady.navGen === 4, 'Rebound surviving document must report updated navGen=4');
}

// 4ag. Cross-reload __pcareResolve ctx guard, atomic completeDate, and plain-text 403 login diag
{
  // Part 1: __pcareResolve ignores a reply carrying a stale page ctx
  let seenFetchId = null;
  let seenFetchCtx = null;
  const h = createEngineHarness(
    {
      tanggal: ['2026-12-08'],
      dateGoals: { '2026-12-08': 1 },
      initialGoals: { '2026-12-08': 1 },
      paused: true,
      delayMs: 20,
      skipped: [],
    },
    {
      initialToken: 'tok-valid',
      fastTimeout: true,
      onSearchClick({ radio }) {
        radio.disabled = false;
      },
      onMessage(msg, { sandbox }) {
        if (msg.type === 'fetchNumber' && seenFetchId === null) {
          seenFetchId = msg.id;
          seenFetchCtx = msg.ctx;
          // Deliver a bogus reply tagged with an older page's ctx BEFORE the real reply
          sandbox.__pcareResolve(msg.id, JSON.stringify({ ok: true, numbers: '9999999999999' }), 'stale-ctx-old-page');
        }
      },
    },
  );
  h.sandbox.PCareCore.start();
  const dl = Date.now() + 4000;
  while (Date.now() < dl && h.state.tanggal.length > 0) {
    await wait(30);
  }
  assert.ok(seenFetchId !== null && seenFetchCtx, 'Must issue fetchNumber with ctx');
  assert.equal(h.elements.txtnokartu.value, '0001234567891', 'Stale-ctx reply must be ignored in favor of matching ctx');
  assert.equal(h.messages.some((m) => m.type === 'completeDate' && m.date === '2026-12-08'), true, 'Must complete date via atomic completeDate message');
  h.sandbox.PCareCore.pause();

  // Part 2: store.completeDate removes only the completed date while preserving newly queued dates
  assert.equal(store.addDate('2026-12-10', 2), null);
  assert.equal(store.addDate('2026-12-11', 5), null);
  await store.completeDate('2026-12-10');
  assert.deepEqual(store.get().tanggal, ['2026-12-11']);
  assert.equal(store.get().dateGoals['2026-12-10'], undefined);
  assert.equal(store.get().dateGoals['2026-12-11'], 5);
  store.removeDate('2026-12-11');

  // Part 3: autoLogin installLoginDiag reports plain-text HTTP 403 even when ajaxComplete never fires
  const diagPosted = [];
  const jqHandlers = {};
  const fakeJq = () => ({
    on(evt, fn) { jqHandlers[evt] = fn; },
  });
  const loginSandbox = {
    location: { hostname: 'pcarejkn.bpjs-kesehatan.go.id', pathname: '/eclaim/Login' },
    navigator: { userAgent: 'TestUA/1.0' },
    jQuery: fakeJq,
    $: fakeJq,
    ReactNativeWebView: { postMessage: (raw) => diagPosted.push(JSON.parse(raw)) },
    document: {
      cookie: 'TS01=abc',
      createEvent: () => ({ initEvent() {} }),
      querySelector: () => null,
      getElementById: () => null,
    },
    setInterval,
    clearInterval,
  };
  loginSandbox.window = loginSandbox;
  vm.runInNewContext(
    createAutoLoginInjection({ username: 'ayuslihana', password: 'pw', revision: 9 }),
    loginSandbox,
  );
  assert.ok(typeof jqHandlers['ajaxSend.pcareLoginDiag'] === 'function', 'Must hook ajaxSend for plain-text login failures');
  const xhr = { readyState: 1, status: 0, responseText: '' };
  jqHandlers['ajaxSend.pcareLoginDiag'](
    {},
    xhr,
    { url: '/eclaim/Login/login', data: 'mixed=v3:abc', headers: { 'x-headerplus': 'ok' } },
  );
  setTimeout(() => {
    xhr.readyState = 4;
    xhr.status = 403;
    xhr.responseText = 'Akses username diblokir';
    // Deliberately do NOT invoke ajaxComplete!
  }, 40);
  const diagDl = Date.now() + 2000;
  while (Date.now() < diagDl && !diagPosted.some((m) => m.type === 'loginErrorDetail')) {
    await wait(40);
  }
  if (loginSandbox.__pcareAutoLogin) loginSandbox.__pcareAutoLogin.stop();
  const errStatus = diagPosted.find((m) => m.type === 'loginStatus' && m.text.includes('403'));
  const errDetail = diagPosted.find((m) => m.type === 'loginErrorDetail');
  assert.ok(errStatus && errStatus.text === 'Login error (403 v3)', `Expected 403 v3 login status, got ${JSON.stringify(diagPosted)}`);
  assert.ok(errDetail && errDetail.detail.includes('Akses username diblokir'), 'Must capture plain-text 403 body even without ajaxComplete');
}

console.log('All verification checks passed!');
