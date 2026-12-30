import {
  type ComponentRef,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Alert,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { credentialStore, type SavedCredential } from '../credentials';
import { store } from '../store';
import {
  card,
  colors,
  fonts,
  quietCard,
  radii,
  spacing,
} from '../theme';
import { SketchButton } from './SketchButton';

type Props = {
  visible: boolean;
  onClose: () => void;
};

export function LoginSettingsModal({ visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const lastOrientationWidthRef = useRef(windowWidth);
  const closedWindowHeightRef = useRef(windowHeight);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  if (lastOrientationWidthRef.current !== windowWidth) {
    lastOrientationWidthRef.current = windowWidth;
    closedWindowHeightRef.current = windowHeight;
  } else if (keyboardHeight === 0) {
    closedWindowHeightRef.current = Math.max(
      closedWindowHeightRef.current,
      windowHeight,
    );
  }

  useEffect(() => {
    if (!visible || Platform.OS === 'web') {
      setKeyboardHeight(0);
      return undefined;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    });
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [visible]);

  const windowShrunk = Math.max(0, closedWindowHeightRef.current - windowHeight);
  const keyboardLift =
    keyboardHeight > 0
      ? Math.max(0, keyboardHeight - windowShrunk - insets.bottom)
      : 0;

  const saved = useSyncExternalStore(
    credentialStore.subscribe,
    credentialStore.getSnapshot,
  );
  const appState = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const usernameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  const activeAccount =
    saved.accounts.find((account) => account.id === saved.activeId) ?? null;
  const showForm =
    saved.accounts.length === 0 || editingId !== null || adding;

  const resetForm = () => {
    setEditingId(null);
    setAdding(false);
    setLabel('');
    setUsername('');
    setPassword('');
    setShowPassword(false);
  };

  // Clear in-progress credentials and reveal state whenever the modal closes.
  useEffect(() => {
    if (visible) return;
    resetForm();
    setFeedback(null);
  }, [visible]);

  const startAdd = () => {
    setEditingId(null);
    setAdding(true);
    setLabel('');
    setUsername('');
    setPassword('');
    setShowPassword(false);
    setFeedback(null);
  };

  const startEdit = (account: SavedCredential) => {
    setEditingId(account.id);
    setAdding(false);
    setLabel(account.label);
    setUsername(account.username);
    setPassword(account.password);
    setShowPassword(false);
    setFeedback(null);
  };

  const handleSave = async () => {
    if (!username.trim() || !password) {
      setFeedback('Enter both a username and password.');
      setFeedbackIsError(true);
      return;
    }
    setSaving(true);
    setFeedback(null);
    const wasEditing = editingId !== null;
    try {
      const entry = await credentialStore.save({
        id: editingId ?? undefined,
        label,
        username,
        password,
      });
      resetForm();
      setFeedback(
        wasEditing
          ? `Saved changes to "${entry.label}" and set active.`
          : `Saved "${entry.label}" securely and set active.`,
      );
      setFeedbackIsError(false);
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : 'Could not save the account securely.',
      );
      setFeedbackIsError(true);
    } finally {
      setSaving(false);
    }
  };

  const handleSelect = async (account: SavedCredential) => {
    if (saving || account.id === saved.activeId) return;
    setSaving(true);
    setFeedback(null);
    try {
      await credentialStore.select(account.id);
      setFeedback(`Switched active account to "${account.label}".`);
      setFeedbackIsError(false);
    } catch {
      setFeedback('Could not switch the active account.');
      setFeedbackIsError(true);
    } finally {
      setSaving(false);
    }
  };

  const removeAccount = async (account: SavedCredential) => {
    setSaving(true);
    setFeedback(null);
    try {
      await credentialStore.remove(account.id);
      if (editingId === account.id) resetForm();
      setFeedback(`Removed "${account.label}" from this device.`);
      setFeedbackIsError(false);
    } catch {
      setFeedback('Could not remove the saved account.');
      setFeedbackIsError(true);
    } finally {
      setSaving(false);
    }
  };

  const confirmRemove = (account: SavedCredential) => {
    const message = `"${account.label}" will be removed from this device.`;
    if (Platform.OS === 'web') {
      if (
        typeof window !== 'undefined' &&
        window.confirm(`Remove saved account?\n\n${message}`)
      ) {
        void removeAccount(account);
      }
      return;
    }
    Alert.alert('Remove saved account?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void removeAccount(account),
      },
    ]);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.container,
          {
            paddingTop: insets.top + spacing.md,
            paddingBottom: insets.bottom + keyboardLift,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.header}>
          <Text style={styles.heading}>Automatic login</Text>
          <SketchButton
            label="Done"
            variant="ghost"
            small
            quiet
            accessibilityHint="Closes automatic login settings"
            onPress={onClose}
          />
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Auto-login on/off toggle */}
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Automatic login"
            accessibilityState={{ checked: appState.autoLoginEnabled }}
            onPress={() => store.setAutoLoginEnabled(!appState.autoLoginEnabled)}
            style={({ pressed }) => [
              styles.toggleCard,
              pressed && styles.pressedSoft,
            ]}
          >
            <View style={styles.toggleCopy}>
              <Text style={styles.toggleTitle}>Auto-login</Text>
              <Text style={styles.toggleSub}>
                {appState.autoLoginEnabled
                  ? 'Automatically fills and submits the PCARE sign-in form.'
                  : 'Paused — sign in manually on the PCARE login page.'}
              </Text>
            </View>
            <View
              style={[
                styles.togglePill,
                appState.autoLoginEnabled && styles.togglePillOn,
              ]}
            >
              <Text
                style={[
                  styles.togglePillText,
                  appState.autoLoginEnabled && styles.togglePillTextOn,
                ]}
              >
                {appState.autoLoginEnabled ? 'On' : 'Off'}
              </Text>
            </View>
          </Pressable>

          {/* Active account summary banner */}
          <View
            style={[
              styles.banner,
              activeAccount ? styles.bannerReady : styles.bannerEmpty,
            ]}
          >
            <View
              style={[
                styles.bannerDot,
                activeAccount ? styles.bannerDotReady : styles.bannerDotEmpty,
              ]}
              accessibilityElementsHidden
            />
            <View style={styles.bannerCopy}>
              <Text style={styles.bannerTitle}>
                {!saved.loaded
                  ? 'Loading secure storage…'
                  : saved.error
                    ? saved.error
                    : activeAccount
                      ? `Active: ${activeAccount.label}`
                      : 'No account active'}
              </Text>
              {activeAccount ? (
                <Text style={styles.bannerUsername}>{activeAccount.username}</Text>
              ) : null}
              <Text style={styles.bannerSub}>
                {activeAccount
                  ? 'Encrypted on this device, used only on the PCARE sign-in page.'
                  : 'Add a PCARE account below to fill the sign-in page automatically.'}
              </Text>
            </View>
          </View>

          {feedback ? (
            <View
              style={[
                styles.feedbackBar,
                feedbackIsError && styles.feedbackBarError,
              ]}
            >
              <Text
                accessibilityRole={feedbackIsError ? 'alert' : undefined}
                accessibilityLiveRegion="polite"
                style={[
                  styles.feedbackText,
                  feedbackIsError && styles.feedbackTextError,
                ]}
              >
                {feedback}
              </Text>
            </View>
          ) : null}

          {/* Saved accounts library */}
          {saved.accounts.length > 0 ? (
            <View style={styles.libraryCard}>
              <View style={styles.libraryHeader}>
                <View style={styles.libraryTitleGroup}>
                  <Text style={styles.sectionTitle}>Saved accounts</Text>
                  <Text style={styles.sectionCount}>
                    {saved.accounts.length}
                  </Text>
                </View>
                {!showForm ? (
                  <SketchButton
                    label="+ Add"
                    variant="ghost"
                    small
                    quiet
                    onPress={startAdd}
                    disabled={saving || !saved.loaded}
                  />
                ) : null}
              </View>

              {saved.accounts.map((account) => {
                const isActive = account.id === saved.activeId;
                return (
                  <View
                    key={account.id}
                    style={[
                      styles.accountRow,
                      isActive && styles.accountRowActive,
                    ]}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      accessibilityLabel={`Use ${account.label} for automatic login`}
                      onPress={() => void handleSelect(account)}
                      disabled={saving}
                      style={styles.accountSelect}
                    >
                      <View
                        style={[
                          styles.radioOuter,
                          isActive && styles.radioOuterActive,
                        ]}
                        accessibilityElementsHidden
                      >
                        {isActive ? <View style={styles.radioInner} /> : null}
                      </View>
                      <View style={styles.accountCopy}>
                        <Text style={styles.accountLabel} numberOfLines={1}>
                          {account.label}
                        </Text>
                        {account.label !== account.username ? (
                          <Text
                            style={styles.accountUsername}
                            numberOfLines={1}
                          >
                            {account.username}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    <View style={styles.accountActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${account.label}`}
                        onPress={() => startEdit(account)}
                        disabled={saving}
                        hitSlop={6}
                        style={({ pressed }) => [
                          styles.editButton,
                          pressed && styles.pressedSoft,
                        ]}
                      >
                        <Text style={styles.editButtonText}>Edit</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${account.label}`}
                        onPress={() => confirmRemove(account)}
                        disabled={saving}
                        hitSlop={6}
                        style={({ pressed }) => [
                          styles.removeButton,
                          pressed && styles.pressedSoft,
                        ]}
                      >
                        <Text style={styles.removeButtonText}>✕</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}

          {/* Add / edit composer */}
          {showForm ? (
            <View style={styles.composerCard}>
              <Text style={styles.composerTitle}>
                {editingId ? 'Edit account' : 'Add an account'}
              </Text>

              <View style={styles.fieldGroup}>
                <Text style={styles.inputLabel}>Label (optional)</Text>
                <TextInput
                  accessibilityLabel="Account label"
                  style={styles.input}
                  value={label}
                  onChangeText={(text) => {
                    setLabel(text);
                    setFeedback(null);
                  }}
                  onSubmitEditing={() => usernameRef.current?.focus()}
                  submitBehavior="submit"
                  editable={!saving && saved.loaded}
                  autoCorrect={false}
                  returnKeyType="next"
                  placeholder="e.g. Klinik Utama"
                  placeholderTextColor={colors.muted}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.inputLabel}>Username</Text>
                <TextInput
                  ref={usernameRef}
                  accessibilityLabel="PCARE username"
                  style={styles.input}
                  value={username}
                  onChangeText={(text) => {
                    setUsername(text);
                    setFeedback(null);
                  }}
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  submitBehavior="submit"
                  editable={!saving && saved.loaded}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  returnKeyType="next"
                  placeholder="PCARE username"
                  placeholderTextColor={colors.muted}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.inputLabel}>Password</Text>
                <View style={styles.passwordWrap}>
                  <TextInput
                    ref={passwordRef}
                    accessibilityLabel="PCARE password"
                    style={[styles.input, styles.passwordInput]}
                    value={password}
                    onChangeText={(text) => {
                      setPassword(text);
                      setFeedback(null);
                    }}
                    onSubmitEditing={() => void handleSave()}
                    editable={!saving && saved.loaded}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    secureTextEntry={!showPassword}
                    returnKeyType="done"
                    placeholder="PCARE password"
                    placeholderTextColor={colors.muted}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword ? 'Hide password' : 'Show password'
                    }
                    onPress={() => setShowPassword((value) => !value)}
                    style={({ pressed }) => [
                      styles.passwordToggle,
                      pressed && styles.pressedSoft,
                    ]}
                  >
                    <Text style={styles.passwordToggleText}>
                      {showPassword ? 'Hide' : 'Show'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.actions}>
                <SketchButton
                  label={
                    saving
                      ? 'Saving…'
                      : editingId
                        ? 'Save changes'
                        : 'Save account'
                  }
                  onPress={() => void handleSave()}
                  disabled={
                    saving || !saved.loaded || !username.trim() || !password
                  }
                  style={styles.saveButton}
                />
                {saved.accounts.length > 0 ? (
                  <SketchButton
                    label="Cancel"
                    variant="ghost"
                    quiet
                    onPress={() => {
                      resetForm();
                      setFeedback(null);
                    }}
                    disabled={saving}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: colors.ink,
  },
  heading: {
    flexShrink: 1,
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.ink,
    transform: [{ rotate: '-1deg' }],
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  pressedSoft: {
    opacity: 0.72,
  },
  toggleCard: {
    ...quietCard,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  toggleCopy: {
    flex: 1,
    gap: 2,
  },
  toggleTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  toggleSub: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.muted,
  },
  togglePill: {
    minWidth: 52,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.divider,
    backgroundColor: colors.paperRecessed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  togglePillOn: {
    borderColor: colors.ink,
    backgroundColor: colors.tealDeep,
  },
  togglePillText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  togglePillTextOn: {
    color: colors.surfacePure,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radii.card,
    borderWidth: 1.5,
  },
  bannerReady: {
    backgroundColor: colors.tealSoft,
    borderColor: colors.primary,
  },
  bannerEmpty: {
    backgroundColor: colors.amberSoft,
    borderColor: colors.amberBorder,
  },
  bannerDot: {
    width: 10,
    height: 10,
    marginTop: 5,
    borderRadius: radii.pill,
    flexShrink: 0,
  },
  bannerDotReady: {
    backgroundColor: colors.tealDeep,
  },
  bannerDotEmpty: {
    backgroundColor: colors.warning,
  },
  bannerCopy: {
    flex: 1,
    gap: 3,
  },
  bannerTitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  bannerUsername: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.tealDeep,
  },
  bannerSub: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.muted,
  },
  feedbackBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.successSoft,
    borderWidth: 1.5,
    borderColor: colors.success,
  },
  feedbackBarError: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  feedbackText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.successDeep,
  },
  feedbackTextError: {
    color: colors.dangerDeep,
  },
  libraryCard: {
    ...quietCard,
    overflow: 'hidden',
  },
  libraryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.paperRecessed,
  },
  libraryTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  sectionTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  sectionCount: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.muted,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    backgroundColor: colors.surface,
  },
  accountRowActive: {
    backgroundColor: colors.tealSoft,
  },
  accountSelect: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  radioOuterActive: {
    borderColor: colors.tealDeep,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: radii.pill,
    backgroundColor: colors.tealDeep,
  },
  accountCopy: {
    flex: 1,
    gap: 2,
  },
  accountLabel: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
  },
  accountUsername: {
    fontFamily: fonts.monoRegular,
    fontSize: 12,
    color: colors.muted,
  },
  accountActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  editButton: {
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    justifyContent: 'center',
  },
  editButtonText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.tealDeep,
  },
  removeButton: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeButtonText: {
    fontFamily: fonts.mono,
    fontSize: 15,
    color: colors.dangerDeep,
  },
  composerCard: {
    ...card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  composerTitle: {
    fontFamily: fonts.display,
    fontSize: 24,
    color: colors.ink,
  },
  fieldGroup: {
    gap: 6,
  },
  inputLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  input: {
    width: '100%',
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.surfacePure,
    fontFamily: fonts.monoRegular,
    fontSize: 15,
    color: colors.ink,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  passwordInput: {
    flex: 1,
    width: 'auto',
  },
  passwordToggle: {
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.paperRecessed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passwordToggleText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  saveButton: {
    flex: 1,
  },
});
