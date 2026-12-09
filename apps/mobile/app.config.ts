import type { ConfigContext, ExpoConfig } from 'expo/config';

const androidPackage = process.env.ANDROID_PACKAGE_NAME || 'com.example.livecardtracker';
const apiUrl = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:3000';
const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '';
const easProjectId = process.env.EAS_PROJECT_ID || undefined;
const expoOwner = process.env.EXPO_OWNER || undefined;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Live Card Tracker',
  slug: 'live-card-tracker',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0B0D12',
  android: {
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    package: androidPackage,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-web-browser',
    '@react-native-google-signin/google-signin',
    [
      'expo-build-properties',
      {
        android: {
          // react-native-plaid-link-sdk requires minSdkVersion 25 (Expo defaults to 24).
          minSdkVersion: 25,
        },
      },
    ],
    'expo-font',
  ],
  scheme: 'livecardtracker',
  extra: {
    apiUrl,
    googleWebClientId,
    router: {},
    ...(easProjectId ? { eas: { projectId: easProjectId } } : {}),
  },
  ...(expoOwner ? { owner: expoOwner } : {}),
});
