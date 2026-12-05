import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack>
        <Stack.Screen name="index" options={{ title: '屋内マップ試作' }} />
        <Stack.Screen name="compare" options={{ title: '現在地の補正の比較（疑似データ）' }} />
      </Stack>
    </SafeAreaProvider>
  );
}
