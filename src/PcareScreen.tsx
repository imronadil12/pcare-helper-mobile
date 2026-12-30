import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Updates from 'expo-updates';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Dimensions,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  WebView,
  WebViewMessageEvent,
} from 'react-native-webview';
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewNavigationEvent,
} from 'react-native-webview/lib/WebViewTypes';

import appConfig from '../app.json';
import { fetchNextNumber } from './api';
import {
  createAutoLoginInjection,
  isPcareAppUrl,
  isPcareLoginUrl,
  STOP_AUTO_LOGIN_INJECTION,
} from './autoLogin';
import { LoginSettingsModal } from './components/LoginSettingsModal';
import { QueuePanel } from './components/QueuePanel';
import { SketchButton } from './components/SketchButton';
import { StatusChip } from './components/StatusChip';
import { WebMockPcareView } from './components/WebMockPcareView';
import { credentialStore } from './credentials';
import {
  DESKTOP_USER_AGENT,
  ENGINE_INJECTION,
  isPcareUrl,
  PCARE_LOGOUT_URL,
  PCARE_URL,
} from './engine';
import { store } from './store';
import { colors, fonts, heroCard, radii, spacing } from './theme';
import { EngineMessage } from './types';
import { getPastDateKeys } from './utils/date';
import { normalizeUrl } from './utils/url';

const RIWAYAT_AUTO_DAYS = 30;
const RIWAYAT_STALE_MS = 5 * 60 * 1000;
const PAGE_LOAD_SETTLE_MS = 5000;
const REFRESH_AUTO_RELOAD_MS = 3000;
const HUMAN_CHECK_AUTO_RELOAD_MS = 12_000;

const APP_VERSION = appConfig.expo.version;
const APP_BUILD = appConfig.expo.android.versionCode;

/** Pure geometric Play/Pause/Menu icons so Android never substitutes 3D emojis. */
function PlayIcon() {
  return <View style={styles.playTriangle} accessibilityElementsHidden />;
}

function PauseIcon() {
  return (
    <View style={styles.pauseBars} accessibilityElementsHidden>
      <View style={styles.pauseBar} />
      <View style={styles.pauseBar} />
    </View>
  );
}

function MoreDotsIcon({ active }: { active?: boolean }) {
  const color = active ? colors.surfacePure : colors.ink;
  return (
    <View style={styles.moreDots} accessibilityElementsHidden>
      <View style={[styles.moreDot, { backgroundColor: color }]} />
      <View style={[styles.moreDot, { backgroundColor: color }]} />
      <View style={[styles.moreDot, { backgroundColor: color }]} />
    </View>
  );
}

/**
 * Hosts the PCARE WebView full-time so the injected engine keeps running even
 * while the queue panel is open. The WebView is always mounted; the panel is
 * collapsed whenever the loop starts or a date is skipped so the user can see
 * (and solve) Cloudflare Turnstile challenges.
 */
export function PcareScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const screen = Dimensions.get('screen');
  const screenW = Platform.OS === 'web' ? width : screen.width;
  const screenH = Platform.OS === 'web' ? height : screen.height;
  const isTabletLandscape =
    width >= 820 && Math.min(screenW, screenH) >= 600 && screenW > screenH;
  const isPhoneLandscape = screenW > screenH && !isTabletLandscape;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const credentials = useSyncExternalStore(
    credentialStore.subscribe,
    credentialStore.getSnapshot,
  );

  // react-native-webview@14 defaults P = undefined, which collapses WebViewProps & P to never.
  const webViewRef = useRef<WebView<unknown>>(null);
  const isWebDevMock = __DEV__ && Platform.OS === 'web';
  const webInjectRef = useRef<((javascript: string) => void) | null>(null);
  const mockCardSeqRef = useRef(0);
  const canGoBackRef = useRef(false);
  const currentUrlRef = useRef(PCARE_URL);
  const seenMessagesRef = useRef<Set<string>>(new Set());
  const bridgeConfirmedRef = useRef(false);
  const engineReadyRef = useRef(false);
  const engineCtxRef = useRef<string | null>(null);
  const navGenRef = useRef(0);
  const loginScriptReadyRef = useRef(false);
  const injectTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const resumeDesktopAfterLoginRef = useRef(false);
  const [engineReady, setEngineReady] = useState(false);
  const [pageUrl, setPageUrl] = useState('');
  const [statusText, setStatusText] = useState('PAUSED');
  const [autoReloadCountdown, setAutoReloadCountdown] = useState<{
    status: string;
    seconds: number;
  } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [queueEditing, setQueueEditing] = useState(false);
  const [riwayatScan, setRiwayatScan] = useState<{ done: number; total: number } | null>(null);
  const [riwayatScanError, setRiwayatScanError] = useState<string | null>(null);
  const [loginErrorDetail, setLoginErrorDetail] = useState<string | null>(null);
  const [addressFocused, setAddressFocused] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [showAddressBar, setShowAddressBar] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showLoginSettings, setShowLoginSettings] = useState(false);
  const riwayatScanIdRef = useRef(0);
  const autoScannedRiwayatRef = useRef(false);
  const pageLoadedAtRef = useRef(0);
  const expandedRef = useRef(false);
  const uiBusy =
    (!isTabletLandscape && expanded) ||
    queueEditing ||
    showToolsMenu ||
    showLoginSettings ||
    addressFocused;
  const uiBusyRef = useRef(false);
  expandedRef.current = expanded;
  uiBusyRef.current = uiBusy;
  const [webViewKey, setWebViewKey] = useState(0);
  const [clearingSession, setClearingSession] = useState(false);
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [reloadingUpdate, setReloadingUpdate] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const lastUpdateCheckRef = useRef(0);
  const lastNudgeStatusRef = useRef('');
  const statusTextRef = useRef('PAUSED');
  const lastProgressAtRef = useRef(Date.now());
  const autoReloadCountRef = useRef(0);
  const lastAutoReloadAtRef = useRef(0);
  const loadingSinceRef = useRef<number | null>(null);
  const triggerAutoReloadRef = useRef<(reason: string) => void>(() => undefined);
  const { isUpdatePending } = Updates.useUpdates();
  const [startUrl, setStartUrl] = useState(PCARE_URL);
  const [siteMode, setSiteMode] = useState<'phone' | 'desktop'>('phone');
  const [addressText, setAddressText] = useState(PCARE_URL);
  const addressFocusedRef = useRef(false);

  const inject = useCallback((javascript: string) => {
    if (isWebDevMock) {
      webInjectRef.current?.(javascript);
      return;
    }
    webViewRef.current?.injectJavaScript(javascript);
  }, [isWebDevMock]);

  const clearInjectTimers = useCallback(() => {
    injectTimersRef.current.forEach(clearTimeout);
    injectTimersRef.current = [];
  }, []);

  const markEngineNotReady = useCallback(() => {
    navGenRef.current += 1;
    bridgeConfirmedRef.current = false;
    engineReadyRef.current = false;
    engineCtxRef.current = null;
    setEngineReady(false);
    setRiwayatScan(null);
    clearInjectTimers();
  }, [clearInjectTimers]);

  useEffect(() => {
    return () => {
      clearInjectTimers();
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    };
  }, [clearInjectTimers]);

  const injectAutoLogin = useCallback((): boolean => {
    if (!store.get().autoLoginEnabled) {
      inject(STOP_AUTO_LOGIN_INJECTION);
      return false;
    }
    const saved = credentialStore.getSnapshot();
    if (!saved.loaded || !saved.username || !saved.password) {
      inject(STOP_AUTO_LOGIN_INJECTION);
      return false;
    }
    inject(createAutoLoginInjection(saved));
    return true;
  }, [inject]);

  /**
   * Inject the engine, stamping the current navigation generation so messages
   * from an outgoing page during navigation are fenced off. Only `allowRebind`
   * (called after the document commits on `onLoadEnd`) may rebind an already
   * loaded document to the latest generation.
   */
  const injectEngine = useCallback(
    (allowRebind = false) => {
      clearInjectTimers();
      const gen = navGenRef.current;
      const prefix = allowRebind
        ? `window.__pcareNavGen = ${gen};`
        : `if (!window.__pcareHelperLoaded) { window.__pcareNavGen = ${gen}; }`;
      const suffix = allowRebind
        ? '\nif (window.__pcareHelperLoaded && window.PCareCore && window.PCareCore.__announce) { window.PCareCore.__announce(); }\ntrue;'
        : '';
      inject(`${prefix}\n${ENGINE_INJECTION}${suffix}`);
      injectTimersRef.current = [350, 900, 2000].map((delay) =>
        setTimeout(() => {
          if (engineReadyRef.current) return;
          inject(
            'window.PCareCore && window.PCareCore.__announce && window.PCareCore.__announce(); true;',
          );
        }, delay),
      );
    },
    [clearInjectTimers, inject],
  );

  const resolve = useCallback(
    (id: number, result: unknown, targetCtx?: string) => {
      // The payload is double-stringified so it lands in the page as a valid
      // JSON string literal regardless of quotes/backslashes inside.
      const ctxArg = targetCtx ? `, ${JSON.stringify(targetCtx)}` : '';
      const expression =
        `window.__pcareResolve && window.__pcareResolve(${id}, ${JSON.stringify(JSON.stringify(result))}${ctxArg}); true;`;
      inject(expression);
    },
    [inject],
  );

  const processEngineMessage = useCallback(
    (message: EngineMessage) => {
      // Drop late messages from an outgoing document superseded by a newer navigation.
      if (message.navGen != null && message.navGen !== navGenRef.current) {
        return;
      }
      // Both channels deliver every message; drop duplicates by context + sequence.
      if (message.seq != null) {
        const key = `${message.ctx ?? ''}:${message.seq}`;
        const seen = seenMessagesRef.current;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > 200) {
          const oldest = seen.values().next().value;
          if (oldest !== undefined) seen.delete(oldest);
        }
      }
      if (message.type !== 'status' && message.type !== 'loginStatus') {
        console.log('[bridge]', message.type);
      } else if (__DEV__) {
        console.log('[status]', message.text);
      }

      const reqGen = navGenRef.current;
      const reqCtx = message.ctx;
      const resolveIfCurrent = (id: number, result: unknown) => {
        if (navGenRef.current !== reqGen) return;
        resolve(id, result, reqCtx);
      };

      switch (message.type) {
        case 'getState':
          resolve(message.id, store.get(), reqCtx);
          break;
        case 'setState':
          store
            .set(message.key, message.value)
            .then(() => resolveIfCurrent(message.id, { ok: true }))
            .catch((error) => {
              console.warn('[bridge] setState failed', error);
              resolveIfCurrent(message.id, { ok: false });
            });
          break;
        case 'completeDate':
          store
            .completeDate(message.date)
            .then(() => resolveIfCurrent(message.id, { ok: true }))
            .catch((error) => {
              console.warn('[bridge] completeDate failed', error);
              resolveIfCurrent(message.id, { ok: false });
            });
          break;
        case 'fetchNumber':
          if (isWebDevMock) {
            mockCardSeqRef.current += 1;
            const fakeCard = `000999${String(mockCardSeqRef.current).padStart(7, '0')}`;
            setTimeout(
              () => resolveIfCurrent(message.id, { ok: true, numbers: fakeCard }),
              120,
            );
            break;
          }
          fetchNextNumber()
            .then((numbers) => resolveIfCurrent(message.id, { ok: true, numbers }))
            .catch((error) =>
              resolveIfCurrent(message.id, {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          break;
        case 'recordSaved':
          store.recordSaved(message.date);
          break;
        case 'riwayatCount':
          store.recordRiwayat(message.date, message.total, message.konseling);
          break;
        case 'riwayatScanProgress':
          if (message.id === riwayatScanIdRef.current) {
            setRiwayatScanError(null);
            setRiwayatScan({ done: message.done, total: message.total });
          }
          break;
        case 'riwayatScanDone':
          if (message.id === riwayatScanIdRef.current) {
            setRiwayatScan(null);
            if (!message.ok && !message.cancelled && message.error) {
              setRiwayatScanError(message.error);
            } else {
              setRiwayatScanError(null);
            }
            if (!message.noSection && (message.ok || message.scanned > 0)) {
              autoScannedRiwayatRef.current = true;
            }
          }
          break;
        case 'status':
          // Ignore trailing status updates from an outgoing page already reloading.
          if (
            !engineReadyRef.current &&
            (statusTextRef.current === 'Reloading…' ||
              statusTextRef.current === 'Auto-reloading…')
          ) {
            break;
          }
          statusTextRef.current = message.text;
          lastProgressAtRef.current = Date.now();
          if (message.text.startsWith('Saved')) {
            autoReloadCountRef.current = 0;
          }
          setStatusText(message.text);
          break;
        case 'loginStatus':
          loginScriptReadyRef.current = true;
          statusTextRef.current = message.text;
          lastProgressAtRef.current = Date.now();
          setStatusText(message.text);
          break;
        case 'loginErrorDetail':
          console.log('[login-diag]', message.detail);
          setLoginErrorDetail(message.detail);
          break;
        case 'reload':
          triggerAutoReloadRef.current(message.reason);
          break;
        case 'engineReady': {
          const sameInstance =
            engineReadyRef.current &&
            Boolean(message.ctx && message.ctx === engineCtxRef.current);
          engineReadyRef.current = true;
          engineCtxRef.current = message.ctx ?? null;
          setEngineReady(true);
          clearInjectTimers();
          lastProgressAtRef.current = Date.now();
          if (sameInstance) break;
          pageLoadedAtRef.current = Date.now();
          if (uiBusyRef.current) {
            inject('window.PCareCore && window.PCareCore.setHold && window.PCareCore.setHold(true); true;');
          }
          if (!store.get().paused) {
            statusTextRef.current = 'Waiting for page…';
            setStatusText('Waiting for page…');
            inject(`window.PCareCore && window.PCareCore.start(${PAGE_LOAD_SETTLE_MS}); true;`);
          } else {
            statusTextRef.current = 'PAUSED';
            setStatusText('PAUSED');
          }
          break;
        }
        case 'needEngine':
          markEngineNotReady();
          injectEngine(true);
          break;
        case 'log':
          console.log('[engine]', message.text);
          break;
        default:
          break;
      }
    },
    [clearInjectTimers, inject, injectEngine, isWebDevMock, markEngineNotReady, resolve],
  );

  const handleWebMockMessage = useCallback(
    (rawJson: string) => {
      try {
        processEngineMessage(JSON.parse(rawJson) as EngineMessage);
      } catch {
        return;
      }
    },
    [processEngineMessage],
  );

  const handleWebMockReady = useCallback(
    (injectFn: (javascript: string) => void, mockUrl: string) => {
      webInjectRef.current = injectFn;
      markEngineNotReady();
      currentUrlRef.current = mockUrl;
      setPageUrl(mockUrl);
      setAddressText(mockUrl);
    },
    [markEngineNotReady],
  );

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (!bridgeConfirmedRef.current) {
        bridgeConfirmedRef.current = true;
        inject('window.__pcareBridgeOk = true; true;');
      }
      try {
        processEngineMessage(JSON.parse(event.nativeEvent.data) as EngineMessage);
      } catch {
        return;
      }
    },
    [inject, processEngineMessage],
  );

  // Hold new engine searches while the user is editing Queue fields/modals so
  // Turnstile isn't triggered inside an occluded or unfocused WebView.
  useEffect(() => {
    if (!engineReady) return;
    inject(
      `window.PCareCore && window.PCareCore.setHold && window.PCareCore.setHold(${uiBusy ? 'true' : 'false'}); true;`,
    );
  }, [engineReady, inject, uiBusy]);

  // Login gets its own narrowly-scoped script; the registration pages get the
  // automation engine. Both pages can keep requests hanging, which delays
  // onLoadEnd indefinitely, so keep probing while their script is not ready.
  useEffect(() => {
    if (!isPcareUrl(pageUrl)) return undefined;

    if (isPcareLoginUrl(pageUrl)) {
      if (engineReady) markEngineNotReady();
      if (!state.autoLoginEnabled) {
        inject(STOP_AUTO_LOGIN_INJECTION);
        setStatusText('Auto-login off');
        return undefined;
      }
      if (!credentials.loaded) {
        setStatusText('Loading secure login…');
        return undefined;
      }
      if (credentials.error) {
        inject(STOP_AUTO_LOGIN_INJECTION);
        setStatusText('Login settings unavailable');
        return undefined;
      }
      if (!credentials.username || !credentials.password) {
        inject(STOP_AUTO_LOGIN_INJECTION);
        setStatusText('Login required');
        return undefined;
      }
      loginScriptReadyRef.current = false;
      injectAutoLogin();
      const interval = setInterval(() => {
        if (loginScriptReadyRef.current) {
          clearInterval(interval);
          return;
        }
        injectAutoLogin();
      }, 1500);
      return () => clearInterval(interval);
    }

    if (engineReady) return undefined;
    // Don't probe at t=0ms while a navigation is still loading (would hit the
    // outgoing page before the new document commits); onLoadEnd injects on
    // commit and the 1500ms interval still covers hanging subresources.
    if (loadingSinceRef.current === null) {
      injectEngine(false);
    }
    const interval = setInterval(() => injectEngine(false), 1500);
    return () => clearInterval(interval);
  }, [
    credentials.error,
    credentials.loaded,
    credentials.password,
    credentials.revision,
    credentials.username,
    engineReady,
    inject,
    injectAutoLogin,
    injectEngine,
    markEngineNotReady,
    pageUrl,
    state.autoLoginEnabled,
  ]);

  // Custom-scheme signals from the page. Returning false cancels the
  // navigation, so nothing leaves the WebView.
  const handleShouldStartLoadWithRequest = useCallback(
    (request: ShouldStartLoadRequest): boolean => {
      const url = request.url;
      if (!url.startsWith('pcarehelper://')) return true;
      if (url.startsWith('pcarehelper://msg/')) {
        try {
          const raw = decodeURIComponent(url.slice('pcarehelper://msg/'.length));
          processEngineMessage(JSON.parse(raw) as EngineMessage);
        } catch (error) {
          console.warn('[signal] invalid message', error);
        }
        return false;
      }
      console.log('[signal]', url);
      return false;
    },
    [processEngineMessage],
  );

  const handleLoadEnd = useCallback(
    async (event: WebViewNavigationEvent | WebViewErrorEvent) => {
      if ('code' in event.nativeEvent) return;
      const url = event.nativeEvent.url ?? '';
      if (!isPcareUrl(url)) {
        markEngineNotReady();
        return;
      }
      if (isPcareLoginUrl(url)) {
        markEngineNotReady();
        await Promise.all([store.ready, credentialStore.ready]);
        if (!store.get().autoLoginEnabled) {
          inject(STOP_AUTO_LOGIN_INJECTION);
          return;
        }
        if (!loginScriptReadyRef.current) injectAutoLogin();
        return;
      }
      await store.ready;
      injectEngine(true);
    },
    [injectAutoLogin, injectEngine, markEngineNotReady],
  );

  const handleStart = useCallback(() => {
    Keyboard.dismiss();
    void store.set('paused', 'false');
    autoReloadCountRef.current = 0;
    lastProgressAtRef.current = Date.now();
    setExpanded(false);
    if (isPcareLoginUrl(pageUrl)) {
      if (!store.get().autoLoginEnabled) {
        inject(STOP_AUTO_LOGIN_INJECTION);
        setStatusText('Auto-login off');
        return;
      }
      setStatusText(
        injectAutoLogin() ? 'Preparing secure sign in…' : 'Login required',
      );
      return;
    }
    if (engineReady) {
      const settleLeft =
        pageLoadedAtRef.current > 0
          ? Math.max(0, PAGE_LOAD_SETTLE_MS - (Date.now() - pageLoadedAtRef.current))
          : 0;
      setStatusText(settleLeft > 0 ? 'Waiting for page…' : 'Starting…');
      inject(
        `(function(){if(window.PCareCore&&window.PCareCore.start){window.PCareCore.start(${settleLeft});}else if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(JSON.stringify({type:'needEngine'}));}})();true;`,
      );
    } else {
      setStatusText('Waiting for PCARE page…');
      injectEngine(false);
    }
  }, [engineReady, inject, injectAutoLogin, injectEngine, pageUrl]);

  const handlePause = useCallback(() => {
    void store.set('paused', 'true');
    autoReloadCountRef.current = 0;
    setStatusText('PAUSED');
    if (isPcareLoginUrl(pageUrl)) {
      resumeDesktopAfterLoginRef.current = false;
    }
    if (engineReady) {
      inject('window.PCareCore && window.PCareCore.pause(); true;');
    }
  }, [engineReady, inject, pageUrl]);

  /** Rotates the active date to the end of the queue without clearing its progress. */
  const handleSkip = useCallback(() => {
    const first = state.tanggal[0];
    if (!first || state.tanggal.length < 2) return;
    if (!store.skipDate(first)) return;
    lastProgressAtRef.current = Date.now();
    if (!store.get().paused) {
      Keyboard.dismiss();
      setExpanded(false);
      if (engineReadyRef.current) {
        inject('window.PCareCore && window.PCareCore.skip(true); true;');
      }
    }
  }, [inject, state.tanggal]);

  const handleToggleQueue = useCallback(() => {
    setExpanded((value) => !value);
  }, []);

  const startRiwayatScan = useCallback(
    (forceAll: boolean): { ok: boolean; error?: string } => {
      if (!engineReadyRef.current || !isPcareAppUrl(currentUrlRef.current)) {
        return { ok: false, error: 'Open a signed-in PCARE page first.' };
      }
      const now = Date.now();
      const history = store.get().dateHistory;
      const allDays = getPastDateKeys(RIWAYAT_AUTO_DAYS);
      const targets = forceAll
        ? allDays
        : allDays.filter((iso) => {
            const rec = history[iso];
            return (
              !rec?.riwayatAt ||
              rec.riwayatKonseling === undefined ||
              now - rec.riwayatAt > RIWAYAT_STALE_MS
            );
          });
      if (targets.length === 0) {
        autoScannedRiwayatRef.current = true;
        return { ok: true };
      }
      const scanId = ++riwayatScanIdRef.current;
      setRiwayatScanError(null);
      setRiwayatScan({ done: 0, total: targets.length });
      inject(
        `window.PCareCore && window.PCareCore.scanRiwayatDates && window.PCareCore.scanRiwayatDates(${scanId}, ${JSON.stringify(targets)}); true;`,
      );
      return { ok: true };
    },
    [inject],
  );

  const handleScanLast30Days = useCallback(
    () => startRiwayatScan(true),
    [startRiwayatScan],
  );

  const handleCancelRiwayatScan = useCallback(() => {
    riwayatScanIdRef.current += 1;
    setRiwayatScan(null);
    setRiwayatScanError(null);
    inject(
      'window.PCareCore && window.PCareCore.cancelRiwayatScan && window.PCareCore.cancelRiwayatScan(); true;',
    );
  }, [inject]);

  // Automatically fetch the last 30 days in the background once PCARE is open.
  useEffect(() => {
    if (!engineReady || autoScannedRiwayatRef.current) return undefined;
    if (!isPcareAppUrl(pageUrl)) return undefined;
    const timer = setTimeout(() => {
      if (!engineReadyRef.current || autoScannedRiwayatRef.current) {
        return;
      }
      startRiwayatScan(false);
    }, 1200);
    return () => clearTimeout(timer);
  }, [engineReady, pageUrl, startRiwayatScan]);

  // Cloudflare Turnstile rejects the login when the WebView claims to be a
  // desktop browser (the spoofed user-agent conflicts with the real WebView
  // fingerprint). Default to the honest phone user-agent, and let the user
  // switch to the desktop site once logged in for the automation stage. The
  // session cookie survives the remount because it lives in the shared
  // WebView cookie jar.
  const handleToggleSite = useCallback(() => {
    resumeDesktopAfterLoginRef.current = false;
    loginScriptReadyRef.current = false;
    markEngineNotReady();
    setLoadError(false);
    setStartUrl(currentUrlRef.current || PCARE_URL);
    setSiteMode((mode) => (mode === 'phone' ? 'desktop' : 'phone'));
  }, [markEngineNotReady]);

  const handleGo = useCallback(() => {
    const url = normalizeUrl(addressText);
    if (!url) {
      setStatusText('Bad URL');
      return;
    }
    Keyboard.dismiss();
    resumeDesktopAfterLoginRef.current = false;
    const hadError = loadError;
    setLoadError(false);
    loginScriptReadyRef.current = false;
    markEngineNotReady();
    const sameCurrent = url === currentUrlRef.current;
    currentUrlRef.current = url;
    if (sameCurrent && !hadError) {
      webViewRef.current?.reload();
    } else if (url === startUrl) {
      setWebViewKey((key) => key + 1);
    } else {
      setStartUrl(url);
    }
  }, [addressText, loadError, markEngineNotReady, startUrl]);

  const reloadWebView = useCallback(
    (label: string) => {
      setLoadError(false);
      setLoginErrorDetail(null);
      statusTextRef.current = label;
      setStatusText(label);
      lastProgressAtRef.current = Date.now();
      loginScriptReadyRef.current = false;
      markEngineNotReady();
      if (loadError || isWebDevMock) {
        setStartUrl(currentUrlRef.current || PCARE_URL);
        setWebViewKey((key) => key + 1);
      } else {
        if (isPcareLoginUrl(currentUrlRef.current)) {
          webViewRef.current?.clearCache?.(true);
        }
        webViewRef.current?.reload();
      }
    },
    [isWebDevMock, loadError, markEngineNotReady],
  );

  const handleReload = useCallback(() => {
    autoReloadCountRef.current = 0;
    reloadWebView('Reloading…');
  }, [reloadWebView]);

  /**
   * Clears PCARE session state while keeping saved logins and queue.
   * Android wipes WebView HttpOnly cookies + disk cache via a brief incognito mount;
   * iOS WKWebView incognito does not touch the default cookie store, so we clear web
   * storage and hit PCARE's server-side Logout endpoint to expire the session cookie.
   */
  const handleClearSession = useCallback(() => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    const wasOnApp = isPcareAppUrl(currentUrlRef.current);
    autoReloadCountRef.current = 0;
    resumeDesktopAfterLoginRef.current = false;
    loginScriptReadyRef.current = false;
    setLoadError(false);
    setLoginErrorDetail(null);
    markEngineNotReady();
    statusTextRef.current = 'Clearing cache…';
    setStatusText('Clearing cache…');
    setSiteMode('phone');
    if (Platform.OS === 'ios') {
      const targetUrl = wasOnApp ? PCARE_LOGOUT_URL : PCARE_URL;
      inject(
        `(function(){try{localStorage.clear();sessionStorage.clear();}catch(e){}try{document.cookie.split(';').forEach(function(c){var k=c.split('=')[0].trim();if(k){document.cookie=k+'=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';}});}catch(e){}})();true;`,
      );
      currentUrlRef.current = targetUrl;
      setStartUrl(targetUrl);
      setPageUrl(targetUrl);
      clearTimerRef.current = setTimeout(() => {
        clearTimerRef.current = null;
        setWebViewKey((key) => key + 1);
      }, 120);
      return;
    }
    currentUrlRef.current = PCARE_URL;
    setStartUrl(PCARE_URL);
    setPageUrl(PCARE_URL);
    if (Platform.OS === 'web') {
      setWebViewKey((key) => key + 1);
      return;
    }
    webViewRef.current?.clearCache?.(true);
    setClearingSession(true);
    clearTimerRef.current = setTimeout(() => {
      clearTimerRef.current = null;
      setClearingSession(false);
      setWebViewKey((key) => key + 1);
    }, 350);
  }, [inject, markEngineNotReady]);

  // Auto-reload only on genuine stalls / repeated failures — never during CAPTCHA or login.
  const triggerAutoReload = useCallback(
    (reason: string) => {
      if (store.get().paused || uiBusyRef.current) return;
      if (!isPcareAppUrl(currentUrlRef.current)) return;
      const curStatus = statusTextRef.current;
      if (
        curStatus.startsWith('Solve the human check') ||
        curStatus.startsWith('Verifying check')
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastAutoReloadAtRef.current < 30_000) return;
      if (autoReloadCountRef.current >= 3) {
        statusTextRef.current = 'Refresh page required';
        setStatusText('Refresh page required');
        return;
      }
      console.log('[watchdog] auto-reloading:', reason);
      autoReloadCountRef.current += 1;
      lastAutoReloadAtRef.current = now;
      reloadWebView('Auto-reloading…');
    },
    [reloadWebView],
  );
  triggerAutoReloadRef.current = triggerAutoReload;

  useEffect(() => {
    statusTextRef.current = statusText;
  }, [statusText]);

  const autoReloadCapped = autoReloadCountRef.current >= 3;
  const autoReloadDelayMs = uiBusy
    ? null
    : statusText === 'Refresh page required'
      ? (autoReloadCapped ? null : REFRESH_AUTO_RELOAD_MS)
      : statusText === 'Solve the human check…' ||
          statusText === 'Solve the human check to sign in…'
        ? HUMAN_CHECK_AUTO_RELOAD_MS
        : null;

  // Auto-reload if the Refresh banner stays unpressed (>3s, capped at 3 retries)
  // or human check stays stuck (>12s), pausing whenever a modal/sheet is open.
  useEffect(() => {
    if (autoReloadDelayMs === null) {
      setAutoReloadCountdown(null);
      return undefined;
    }
    const deadline = Date.now() + autoReloadDelayMs;
    const initialSeconds = Math.ceil(autoReloadDelayMs / 1000);
    setAutoReloadCountdown({ status: statusText, seconds: initialSeconds });
    const interval = setInterval(() => {
      const leftMs = deadline - Date.now();
      if (leftMs <= 0) {
        clearInterval(interval);
        setAutoReloadCountdown(null);
        if (statusText === 'Refresh page required') {
          autoReloadCountRef.current += 1;
          reloadWebView('Auto-reloading…');
        } else {
          reloadWebView('Reloading…');
        }
        return;
      }
      const nextSeconds = Math.ceil(leftMs / 1000);
      setAutoReloadCountdown((prev) =>
        prev?.status === statusText && prev.seconds === nextSeconds
          ? prev
          : { status: statusText, seconds: nextSeconds },
      );
    }, 250);
    return () => clearInterval(interval);
  }, [autoReloadDelayMs, reloadWebView, statusText]);

  // Stuck-page watchdog: reloads if a running PCARE page hangs loading (>35s)
  // or makes zero status progress (>65s), strictly skipping CAPTCHA/login/idle states.
  useEffect(() => {
    if (state.paused) return undefined;
    const interval = setInterval(() => {
      if (store.get().paused || uiBusyRef.current) {
        lastProgressAtRef.current = Date.now();
        return;
      }
      if (!isPcareAppUrl(currentUrlRef.current)) return;
      const cur = statusTextRef.current;
      if (
        cur === 'PAUSED' ||
        cur === 'ALL DONE' ||
        cur === 'Waiting (editing)…' ||
        cur === 'Open Pendaftaran page…' ||
        cur === 'Refresh page required' ||
        cur === 'Auto-login off' ||
        cur === 'Login required' ||
        cur.startsWith('Solve the human check') ||
        cur.startsWith('Verifying check')
      ) {
        lastProgressAtRef.current = Date.now();
        return;
      }
      const now = Date.now();
      if (loadingSinceRef.current !== null && now - loadingSinceRef.current > 35_000) {
        loadingSinceRef.current = null;
        triggerAutoReload('Page load stalled');
        return;
      }
      if (now - lastProgressAtRef.current > 65_000) {
        triggerAutoReload('No progress for 65s');
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [state.paused, triggerAutoReload]);

  const handleBack = useCallback(() => {
    if (!canGoBackRef.current) return;
    setLoadError(false);
    webViewRef.current?.goBack();
  }, []);

  // Keep the address bar in sync with navigation unless the user is typing.
  useEffect(() => {
    if (!addressFocusedRef.current && pageUrl) setAddressText(pageUrl);
  }, [pageUrl]);

  // Keep the screen awake while the loop is running. Expo Go cannot run a
  // true foreground service, so this is the practical equivalent in dev.
  const running = !state.paused;
  useEffect(() => {
    if (!running) return undefined;
    activateKeepAwakeAsync('pcare-helper').catch(() => undefined);
    return () => {
      deactivateKeepAwake('pcare-helper').catch(() => undefined);
    };
  }, [running]);

  // Check for EAS soft updates on launch and foreground resume (throttled).
  useEffect(() => {
    if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled) return undefined;
    const checkAndFetch = () => {
      const now = Date.now();
      if (now - lastUpdateCheckRef.current < 5 * 60 * 1000) return;
      lastUpdateCheckRef.current = now;
      Updates.checkForUpdateAsync()
        .then((res) => (res.isAvailable ? Updates.fetchUpdateAsync() : undefined))
        .catch(() => undefined);
    };
    checkAndFetch();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') checkAndFetch();
    });
    return () => sub.remove();
  }, []);

  const handleApplyUpdate = useCallback(() => {
    if (reloadingUpdate) return;
    setReloadingUpdate(true);
    Updates.reloadAsync().catch(() => setReloadingUpdate(false));
  }, [reloadingUpdate]);

  const handleCheckUpdate = useCallback(() => {
    if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled || checkingUpdate) return;
    setCheckingUpdate(true);
    lastUpdateCheckRef.current = Date.now();
    Updates.checkForUpdateAsync()
      .then((res) => {
        if (res.isAvailable) {
          setUpdateDismissed(false);
          return Updates.fetchUpdateAsync();
        }
        return undefined;
      })
      .catch(() => undefined)
      .finally(() => setCheckingUpdate(false));
  }, [checkingUpdate]);

  // Tactile nudge once whenever automation pauses for a human check or page refresh.
  useEffect(() => {
    const needsHuman =
      statusText.startsWith('Solve the human check') ||
      statusText === 'Refresh page required';
    if (!needsHuman) {
      lastNudgeStatusRef.current = '';
      return;
    }
    if (lastNudgeStatusRef.current === statusText || Platform.OS === 'web') return;
    lastNudgeStatusRef.current = statusText;
    try {
      Vibration.vibrate(250);
    } catch {
      // Non-critical if device blocks vibration.
    }
  }, [statusText]);

  // Android hardware back collapses Queue first, then navigates WebView history.
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (expandedRef.current) {
        Keyboard.dismiss();
        setExpanded(false);
        return true;
      }
      if (canGoBackRef.current) {
        webViewRef.current?.goBack();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, []);

  const addressBarVisible = showAddressBar || loadError;
  const hasSavedLogin = Boolean(credentials.username && credentials.password);
  const activeAccount = credentials.accounts.find(
    (account) => account.id === credentials.activeId,
  );
  const otaId =
    !Updates.isEmbeddedLaunch && Updates.updateId
      ? Updates.updateId.slice(0, 6)
      : '';
  const buildLabel = `v${APP_VERSION} (${APP_BUILD}${otaId ? ` · ${otaId}` : ''})`;
  const toolsHasActiveBadge =
    (state.autoLoginEnabled && hasSavedLogin) ||
    siteMode === 'desktop' ||
    addressBarVisible;
  const needsReloadHint =
    loadError ||
    statusText === 'Refresh page required' ||
    statusText.startsWith('Solve the human check') ||
    statusText.startsWith('Failed');
  const autoReloadSecondsLeft =
    autoReloadDelayMs === null
      ? null
      : autoReloadCountdown?.status === statusText
        ? autoReloadCountdown.seconds
        : Math.ceil(autoReloadDelayMs / 1000);
  const displayStatus =
    autoReloadSecondsLeft !== null && statusText !== 'Refresh page required'
      ? `${statusText.replace(/…$/, '')} (${autoReloadSecondsLeft}s)`
      : statusText;

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top + (isPhoneLandscape ? spacing.xs : 6),
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View
        style={[
          styles.header,
          isPhoneLandscape && styles.headerCompact,
        ]}
      >
        {!isPhoneLandscape ? (
          <View style={styles.titleRow}>
            <View style={styles.brandStack}>
              <Text style={styles.title} numberOfLines={1}>
                PCARE Helper
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Version ${APP_VERSION}, build ${APP_BUILD}${otaId ? `, update ${otaId}` : ''}. Tap to check for updates.`}
                hitSlop={6}
                onPress={handleCheckUpdate}
                style={({ pressed }) => pressed && styles.utilityPressed}
              >
                <Text style={styles.versionTag} numberOfLines={1}>
                  {checkingUpdate ? `${buildLabel} · checking…` : buildLabel}
                </Text>
              </Pressable>
            </View>
            <View style={styles.statusSlot}>
              <StatusChip status={displayStatus} />
            </View>
          </View>
        ) : null}

        <View style={styles.commandRow}>
          {isPhoneLandscape ? <StatusChip status={displayStatus} /> : null}
          <SketchButton
            label={state.paused ? 'Start' : 'Pause'}
            icon={state.paused ? <PlayIcon /> : <PauseIcon />}
            variant={state.paused ? 'primary' : 'pause'}
            small={isPhoneLandscape}
            accessibilityLabel={state.paused ? 'Start automation' : 'Pause automation'}
            onPress={state.paused ? handleStart : handlePause}
            style={styles.primaryAction}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reload PCARE page"
            accessibilityHint="Manually reloads the page if it gets stuck"
            hitSlop={4}
            onPress={handleReload}
            style={({ pressed }) => [
              styles.toolsButton,
              isPhoneLandscape && styles.toolsButtonCompact,
              needsReloadHint && styles.reloadButtonAlert,
              pressed && styles.utilityPressed,
            ]}
          >
            <Text
              style={[
                styles.reloadIconText,
                needsReloadHint && styles.reloadIconAlert,
              ]}
            >
              ↻
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tools menu"
            accessibilityHint="Opens Auto-login, Saved logins, Site view, Address bar, and Reload"
            accessibilityState={{ expanded: showToolsMenu }}
            hitSlop={4}
            onPress={() => setShowToolsMenu(true)}
            style={({ pressed }) => [
              styles.toolsButton,
              isPhoneLandscape && styles.toolsButtonCompact,
              showToolsMenu && styles.toolsButtonActive,
              pressed && styles.utilityPressed,
            ]}
          >
            <MoreDotsIcon active={showToolsMenu} />
            {toolsHasActiveBadge && !showToolsMenu ? (
              <View style={styles.toolsBadgeDot} accessibilityElementsHidden />
            ) : null}
          </Pressable>
        </View>
      </View>

      {statusText === 'Refresh page required' ? (
        <View style={styles.refreshBanner} accessibilityLiveRegion="polite">
          <View style={styles.updateBannerLeft}>
            <View style={styles.refreshDot} accessibilityElementsHidden />
            <Text style={styles.updateBannerText} numberOfLines={1}>
              PCARE asked to refresh the page
            </Text>
          </View>
          <SketchButton
            label={
              autoReloadSecondsLeft !== null
                ? `↻ Reload (${autoReloadSecondsLeft}s)`
                : '↻ Reload'
            }
            variant="pause"
            small
            quiet
            onPress={handleReload}
          />
        </View>
      ) : null}

      {loginErrorDetail ? (
        <View style={styles.diagBanner}>
          <Text style={styles.diagText} selectable>
            {loginErrorDetail}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss login debug info"
            onPress={() => setLoginErrorDetail(null)}
            hitSlop={6}
            style={styles.updateDismiss}
          >
            <Text style={styles.updateDismissText}>✕</Text>
          </Pressable>
        </View>
      ) : null}

      {isUpdatePending && !updateDismissed ? (
        <View style={styles.updateBanner} accessibilityLiveRegion="polite">
          <View style={styles.updateBannerLeft}>
            <View style={styles.updateDot} accessibilityElementsHidden />
            <Text style={styles.updateBannerText} numberOfLines={1}>
              Update ready to apply
            </Text>
          </View>
          <View style={styles.updateBannerActions}>
            <SketchButton
              label={reloadingUpdate ? 'Restarting…' : 'Restart'}
              variant="primary"
              small
              quiet
              disabled={reloadingUpdate}
              onPress={handleApplyUpdate}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss update notice"
              onPress={() => setUpdateDismissed(true)}
              hitSlop={6}
              style={styles.updateDismiss}
            >
              <Text style={styles.updateDismissText}>✕</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={[styles.body, isTabletLandscape && styles.bodyWide]}>
        <View style={styles.webArea}>
          {addressBarVisible ? (
            <View style={styles.addressRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back"
                accessibilityState={{ disabled: !canGoBack }}
                disabled={!canGoBack}
                hitSlop={4}
                onPress={handleBack}
                style={({ pressed }) => [
                  styles.navButton,
                  !canGoBack && styles.navButtonDisabled,
                  pressed && canGoBack && styles.utilityPressed,
                ]}
              >
                <Text style={styles.navButtonText}>‹</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reload page"
                hitSlop={4}
                onPress={handleReload}
                style={({ pressed }) => [
                  styles.navButton,
                  pressed && styles.utilityPressed,
                ]}
              >
                <Text style={styles.navButtonText}>↻</Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Page address"
                style={styles.addressInput}
                value={addressText}
                onChangeText={setAddressText}
                onSubmitEditing={handleGo}
                onFocus={() => {
                  addressFocusedRef.current = true;
                  setAddressFocused(true);
                }}
                onBlur={() => {
                  addressFocusedRef.current = false;
                  setAddressFocused(false);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="https://…"
                placeholderTextColor={colors.muted}
                returnKeyType="go"
                selectTextOnFocus
              />
              <SketchButton
                label="Go"
                variant="ink"
                small
                quiet
                onPress={handleGo}
                style={styles.goButton}
              />
            </View>
          ) : null}
          {loadProgress > 0 && loadProgress < 1 ? (
            <View style={styles.loadBarTrack} accessibilityElementsHidden>
              <View
                style={[
                  styles.loadBarFill,
                  { width: `${Math.round(loadProgress * 100)}%` },
                ]}
              />
            </View>
          ) : null}
          <View style={styles.webContainer}>
            {isWebDevMock ? (
              <WebMockPcareView
                key={webViewKey}
                onMessage={handleWebMockMessage}
                onReady={handleWebMockReady}
              />
            ) : Platform.OS === 'web' ? (
              <View style={styles.errorOverlay}>
                <View style={styles.errorCard}>
                  <Text style={styles.errorTitle}>Web preview only</Text>
                  <Text style={styles.errorBody}>
                    The embedded PCARE WebView and automation engine require
                    Android or iOS. Use this view to inspect the layout and
                    queue panel.
                  </Text>
                </View>
              </View>
            ) : clearingSession ? (
              <WebView<unknown>
                key={`clear-${webViewKey}`}
                source={{ uri: 'about:blank' }}
                incognito
                style={styles.webview}
              />
            ) : (
              <WebView<unknown>
              key={`${webViewKey}-${siteMode}`}
              ref={webViewRef}
              source={{ uri: startUrl }}
              userAgent={siteMode === 'desktop' ? DESKTOP_USER_AGENT : undefined}
              cacheMode="LOAD_NO_CACHE"
              originWhitelist={[
                'https://*',
                'http://*',
                'about:*',
                'blob:*',
                'data:*',
                'pcarehelper://*',
              ]}
              javaScriptEnabled
              domStorageEnabled
              thirdPartyCookiesEnabled
              sharedCookiesEnabled
              setSupportMultipleWindows={false}
              textZoom={100}
              onMessage={handleMessage}
              onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
              onLoadStart={(event) => {
                const nextUrl = event.nativeEvent.url;
                if (!nextUrl || nextUrl.startsWith('pcarehelper://')) return;
                const prevUrl = currentUrlRef.current;
                const sameDocHash =
                  nextUrl !== prevUrl &&
                  nextUrl.split('#')[0] === prevUrl.split('#')[0];
                if (!sameDocHash) {
                  loadingSinceRef.current = Date.now();
                  loginScriptReadyRef.current = false;
                  markEngineNotReady();
                }
              }}
              onLoad={() => {
                loadingSinceRef.current = null;
                setLoadError(false);
                setLoadProgress(0);
              }}
              onLoadProgress={(event) => setLoadProgress(event.nativeEvent.progress)}
              onLoadEnd={(event) => {
                loadingSinceRef.current = null;
                lastProgressAtRef.current = Date.now();
                setLoadProgress(0);
                void handleLoadEnd(event);
              }}
              onNavigationStateChange={(event) => {
                canGoBackRef.current = event.canGoBack;
                setCanGoBack(event.canGoBack);
                if (!event.url || event.url.startsWith('pcarehelper://')) return;
                currentUrlRef.current = event.url;
                setPageUrl(event.url);

                if (isPcareAppUrl(event.url)) {
                  setLoginErrorDetail(null);
                }
                if (isPcareLoginUrl(event.url)) {
                  markEngineNotReady();
                  if (siteMode === 'desktop') {
                    // Turnstile validates the real mobile WebView fingerprint.
                    // Switch back to it for sign-in, then restore desktop mode
                    // after PCARE establishes the new session.
                    resumeDesktopAfterLoginRef.current = true;
                    loginScriptReadyRef.current = false;
                    setStartUrl(event.url);
                    setSiteMode('phone');
                  }
                } else if (
                  resumeDesktopAfterLoginRef.current &&
                  siteMode === 'phone' &&
                  isPcareAppUrl(event.url)
                ) {
                  resumeDesktopAfterLoginRef.current = false;
                  markEngineNotReady();
                  setStatusText('Returning to desktop…');
                  setStartUrl(event.url);
                  setSiteMode('desktop');
                }
              }}
              onError={(event) => {
                if (event.nativeEvent.url?.startsWith('pcarehelper://')) {
                  event.preventDefault();
                  return;
                }
                loadingSinceRef.current = null;
                setLoadProgress(0);
                setLoadError(true);
              }}
              startInLoadingState
              renderLoading={() => (
                <View style={styles.loading}>
                  <ActivityIndicator color={colors.tealDeep} size="large" />
                  <Text style={styles.loadingText}>Loading…</Text>
                </View>
              )}
              style={styles.webview}
            />
            )}
            {loadError ? (
              <View style={styles.errorOverlay}>
                <View style={styles.errorCard}>
                  <Text style={styles.errorTitle}>Could not load the page</Text>
                  <Text style={styles.errorBody}>
                    Check the address and your internet connection, then try
                    again. Your login and queue are kept.
                  </Text>
                  <SketchButton
                    label="Retry"
                    variant="ink"
                    onPress={() => {
                      setLoadError(false);
                      setStartUrl(currentUrlRef.current || PCARE_URL);
                      setWebViewKey((key) => key + 1);
                    }}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </View>

        {isTabletLandscape ? (
          <View style={styles.sidebar}>
            <QueuePanel
              state={state}
              expanded
              onSkip={handleSkip}
              onEditingChange={setQueueEditing}
              riwayatScan={riwayatScan}
              riwayatScanError={riwayatScanError}
              onScanLast30Days={handleScanLast30Days}
              onCancelRiwayatScan={handleCancelRiwayatScan}
              variant="side"
            />
          </View>
        ) : (
          <QueuePanel
            state={state}
            expanded={expanded}
            onToggle={handleToggleQueue}
            onSkip={handleSkip}
            onEditingChange={setQueueEditing}
            riwayatScan={riwayatScan}
            riwayatScanError={riwayatScanError}
            onScanLast30Days={handleScanLast30Days}
            onCancelRiwayatScan={handleCancelRiwayatScan}
          />
        )}
      </View>

      <Modal
        visible={showToolsMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowToolsMenu(false)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setShowToolsMenu(false)}
          accessibilityLabel="Close tools menu"
        >
          <View
            style={[
              styles.menuCard,
              {
                marginTop: insets.top + (isPhoneLandscape ? 54 : 102),
                marginRight: Math.max(spacing.lg, insets.right + spacing.sm),
              },
            ]}
            onStartShouldSetResponder={() => true}
          >
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="Automatic login"
              accessibilityState={{ checked: state.autoLoginEnabled }}
              onPress={() => store.setAutoLoginEnabled(!state.autoLoginEnabled)}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.menuRowPressed,
              ]}
            >
              <View style={styles.menuRowCopy}>
                <View style={styles.menuTitleWithDot}>
                  {state.autoLoginEnabled && hasSavedLogin ? (
                    <View style={styles.loginDot} accessibilityElementsHidden />
                  ) : null}
                  <Text style={styles.menuRowTitle}>Auto-login</Text>
                </View>
                <Text style={styles.menuRowMeta} numberOfLines={1}>
                  {state.autoLoginEnabled
                    ? activeAccount
                      ? activeAccount.label
                      : hasSavedLogin
                        ? credentials.username
                        : 'On (no account saved)'
                    : 'Off — sign in manually'}
                </Text>
              </View>
              <View
                style={[
                  styles.menuBadge,
                  state.autoLoginEnabled && styles.menuBadgeActive,
                ]}
              >
                <Text
                  style={[
                    styles.menuBadgeText,
                    state.autoLoginEnabled && styles.menuBadgeTextActive,
                  ]}
                >
                  {state.autoLoginEnabled ? 'On' : 'Off'}
                </Text>
              </View>
            </Pressable>

            <View style={styles.menuDivider} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Saved login accounts"
              onPress={() => {
                setShowToolsMenu(false);
                setShowLoginSettings(true);
              }}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.menuRowPressed,
              ]}
            >
              <View style={styles.menuRowCopy}>
                <Text style={styles.menuRowTitle}>Saved logins</Text>
                <Text style={styles.menuRowMeta} numberOfLines={1}>
                  {credentials.accounts.length === 0
                    ? 'Add PCARE account'
                    : `${credentials.accounts.length} ${credentials.accounts.length === 1 ? 'account' : 'accounts'} saved`}
                </Text>
              </View>
              <Text style={styles.menuRowCue}>Manage</Text>
            </Pressable>

            <View style={styles.menuDivider} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Site view: ${siteMode === 'phone' ? 'Phone' : 'Desktop'}`}
              onPress={() => {
                setShowToolsMenu(false);
                handleToggleSite();
              }}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.menuRowPressed,
              ]}
            >
              <View style={styles.menuRowCopy}>
                <Text style={styles.menuRowTitle}>Site view</Text>
                <Text style={styles.menuRowMeta}>
                  Switch to {siteMode === 'phone' ? 'desktop' : 'phone'} mode
                </Text>
              </View>
              <View
                style={[
                  styles.menuBadge,
                  siteMode === 'desktop' && styles.menuBadgeActive,
                ]}
              >
                <Text
                  style={[
                    styles.menuBadgeText,
                    siteMode === 'desktop' && styles.menuBadgeTextActive,
                  ]}
                >
                  {siteMode === 'phone' ? 'Phone' : 'Desk'}
                </Text>
              </View>
            </Pressable>

            <View style={styles.menuDivider} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={addressBarVisible ? 'Hide address bar' : 'Show address bar'}
              onPress={() => {
                setShowToolsMenu(false);
                setShowAddressBar((value) => !value);
              }}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.menuRowPressed,
              ]}
            >
              <View style={styles.menuRowCopy}>
                <Text style={styles.menuRowTitle}>Address bar</Text>
                <Text style={styles.menuRowMeta}>Back, URL, and navigation</Text>
              </View>
              <View
                style={[
                  styles.menuBadge,
                  addressBarVisible && styles.menuBadgeActive,
                ]}
              >
                <Text
                  style={[
                    styles.menuBadgeText,
                    addressBarVisible && styles.menuBadgeTextActive,
                  ]}
                >
                  {addressBarVisible ? 'On' : 'Off'}
                </Text>
              </View>
            </Pressable>

            <View style={styles.menuDivider} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear browser cache and cookies"
              onPress={() => {
                setShowToolsMenu(false);
                handleClearSession();
              }}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.menuRowPressed,
              ]}
            >
              <View style={styles.menuRowCopy}>
                <Text style={styles.menuRowTitle}>Clear cache & cookies</Text>
                <Text style={styles.menuRowMeta}>
                  Fix login errors (keeps saved accounts)
                </Text>
              </View>
              <Text style={styles.menuRowCue}>Reset</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <LoginSettingsModal
        visible={showLoginSettings}
        onClose={() => setShowLoginSettings(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: 6,
  },
  headerCompact: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
  body: {
    flex: 1,
  },
  bodyWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  brandStack: {
    flexShrink: 0,
    gap: 0,
  },
  title: {
    fontFamily: fonts.display,
    fontSize: 25,
    lineHeight: 27,
    color: colors.ink,
    transform: [{ rotate: '-0.8deg' }],
  },
  versionTag: {
    fontFamily: fonts.monoRegular,
    fontSize: 10,
    color: colors.muted,
  },
  statusSlot: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  commandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  primaryAction: {
    flex: 1,
  },
  playTriangle: {
    width: 0,
    height: 0,
    marginLeft: 2,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 10,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: colors.surfacePure,
  },
  pauseBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
  },
  pauseBar: {
    width: 3.5,
    height: 12,
    borderRadius: 1.5,
    backgroundColor: colors.surfacePure,
  },
  toolsButton: {
    width: 48,
    height: 46,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.paperRecessed,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  toolsButtonCompact: {
    width: 44,
    height: 44,
  },
  toolsButtonActive: {
    backgroundColor: colors.ink,
  },
  reloadButtonAlert: {
    backgroundColor: colors.amberSoft,
    borderColor: colors.amberBorder,
  },
  reloadIconText: {
    fontFamily: fonts.mono,
    fontSize: 19,
    color: colors.ink,
  },
  reloadIconAlert: {
    color: colors.amberInk,
  },
  moreDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  moreDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: radii.pill,
  },
  toolsBadgeDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    borderWidth: 1,
    borderColor: colors.paperRecessed,
  },
  utilityPressed: {
    opacity: 0.72,
  },
  loginDot: {
    width: 7,
    height: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  menuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.24)',
    alignItems: 'flex-end',
  },
  menuCard: {
    ...heroCard,
    width: 268,
    maxWidth: '88%',
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  menuRowPressed: {
    backgroundColor: colors.paper,
  },
  menuRowCopy: {
    flex: 1,
    gap: 2,
  },
  menuTitleWithDot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  menuRowTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  menuRowMeta: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.muted,
  },
  menuRowCue: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.tealDeep,
  },
  menuBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.divider,
    backgroundColor: colors.paperRecessed,
  },
  menuBadgeActive: {
    borderColor: colors.ink,
    backgroundColor: colors.ink,
  },
  menuBadgeText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.muted,
  },
  menuBadgeTextActive: {
    color: colors.surfacePure,
  },
  menuDivider: {
    height: 1,
    backgroundColor: colors.divider,
  },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.tealSoft,
  },
  updateBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  updateDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.tealDeep,
    flexShrink: 0,
  },
  refreshBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.amberBorder,
    backgroundColor: colors.amberSoft,
  },
  refreshDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.warning,
    flexShrink: 0,
  },
  updateBannerText: {
    flexShrink: 1,
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  updateBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  updateDismiss: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateDismissText: {
    fontFamily: fonts.mono,
    fontSize: 14,
    color: colors.muted,
  },
  diagBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.danger,
    backgroundColor: colors.dangerSoft,
  },
  diagText: {
    flex: 1,
    fontFamily: fonts.monoRegular,
    fontSize: 10.5,
    lineHeight: 14,
    color: colors.ink,
  },
  webArea: {
    flex: 1,
    minWidth: 0,
    borderTopWidth: 2,
    borderTopColor: colors.ink,
    backgroundColor: colors.surfacePure,
  },
  sidebar: {
    width: 372,
    flexShrink: 0,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    backgroundColor: colors.paperRecessed,
    borderBottomWidth: 1.5,
    borderBottomColor: colors.ink,
  },
  navButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navButtonDisabled: {
    opacity: 0.35,
  },
  navButtonText: {
    fontFamily: fonts.mono,
    fontSize: 18,
    color: colors.ink,
  },
  addressInput: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surface,
    fontFamily: fonts.monoRegular,
    fontSize: 13,
    color: colors.ink,
  },
  goButton: {
    paddingHorizontal: spacing.md,
  },
  loadBarTrack: {
    height: 3,
    backgroundColor: colors.track,
  },
  loadBarFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  webContainer: {
    flex: 1,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.surfacePure,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.paper,
  },
  loadingText: {
    fontFamily: fonts.display,
    fontSize: 22,
    color: colors.muted,
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  errorCard: {
    ...heroCard,
    width: '100%',
    maxWidth: 420,
    padding: spacing.xl,
    gap: spacing.md,
    alignItems: 'flex-start',
  },
  errorTitle: {
    fontFamily: fonts.display,
    fontSize: 26,
    color: colors.ink,
    transform: [{ rotate: '-1deg' }],
  },
  errorBody: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 21,
    color: colors.muted,
  },
});
