// Per-weight imports: the package index pulls in all 18 Inter files.
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { SpaceGrotesk_600SemiBold } from '@expo-google-fonts/space-grotesk/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProviders } from '../src/api/provider';
import { colors } from '../src/theme';

export default function RootLayout(): React.JSX.Element {
  // Rendering before the fonts load would flash every screen in the system
  // font and then reflow. The wait is a few milliseconds: they ship in the APK.
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    SpaceGrotesk_600SemiBold,
  });

  if (!fontsLoaded && fontError === null) {
    return <View style={{ flex: 1, backgroundColor: colors.ground }} />;
  }

  return (
    <SafeAreaProvider>
      <AppProviders>
        <StatusBar style="light" />
        {/* Every screen draws its own header, as the handoff does. */}
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.ground },
            animation: 'slide_from_right',
          }}
        />
      </AppProviders>
    </SafeAreaProvider>
  );
}
