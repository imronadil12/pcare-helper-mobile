import { DeliciousHandrawn_400Regular } from '@expo-google-fonts/delicious-handrawn/400Regular';
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono/400Regular';
import { JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono/600SemiBold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { PcareScreen } from './src/PcareScreen';
import { credentialStore } from './src/credentials';
import { store } from './src/store';

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    DeliciousHandrawn_400Regular,
    JetBrainsMono_400Regular,
    JetBrainsMono_600SemiBold,
  });
  const [storeReady, setStoreReady] = useState(false);

  useEffect(() => {
    Promise.all([store.load(), credentialStore.load()])
      .catch((error) => console.warn('[store] init failed', error))
      .finally(() => setStoreReady(true));
  }, []);

  // Wait for fonts and persisted settings so the first frame has saved state.
  if ((!fontsLoaded && !fontError) || !storeReady) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <PcareScreen />
    </SafeAreaProvider>
  );
}
