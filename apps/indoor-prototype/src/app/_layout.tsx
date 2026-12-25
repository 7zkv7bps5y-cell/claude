import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppDataProvider } from '../data/AppDataContext';

export default function Layout() {
  return (
    <SafeAreaProvider>
      <AppDataProvider>
        <StatusBar style="dark" />
        <Stack>
          <Stack.Screen name="index" options={{ title: '屋内マップ試作' }} />
          <Stack.Screen name="compare" options={{ title: '現在地の補正の比較（疑似データ）' }} />
          <Stack.Screen name="debug" options={{ title: '検証画面' }} />
        </Stack>
      </AppDataProvider>
    </SafeAreaProvider>
  );
}
