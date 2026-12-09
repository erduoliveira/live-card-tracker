This is an Expo / React Native mobile application targeting Android APK builds first.

## Expo SDK Changes

Expo ships breaking changes between SDK releases. Before writing code that touches Expo, EAS, or React Native APIs:

1. Check the major version of `expo` in `apps/mobile/package.json`.
2. Consult the matching versioned docs at `https://docs.expo.dev/versions/v<major>.0.0/`.
3. Reference `https://docs.expo.dev/llms.txt` for up-to-date Expo documentation.

## Commands

This repository uses **pnpm** (monorepo workspace):

```bash
npx expo install <package>              # Resolves SDK-compatible package versions
pnpm --filter @ret/mobile start         # Start Expo dev server
pnpm --filter @ret/mobile prebuild      # Generate native android/ directory
pnpm --filter @ret/mobile typecheck     # TypeScript check
npx expo-doctor                         # Diagnose dependency and config issues
```

Remember to build `@ret/shared` (`pnpm --filter @ret/shared build`) before building the Android APK.

## Navigation & Routing

- Use **Expo Router** for navigation. Screens live in `apps/mobile/app/`, and `_layout.tsx` defines navigators. Keep non-route code (API clients, components, theme) in `apps/mobile/src/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.

## Rules

- `android/` and `ios/` directories are generated via Continuous Native Generation (`expo prebuild`) and gitignored. Configure native behavior in `apps/mobile/app.config.ts` and config plugins.
- Never hardcode personal URLs, Google OAuth Client IDs, or EAS project IDs in `app.config.ts`; read them from `apps/mobile/.env` (see `apps/mobile/.env.example`).
- This app uses native modules (`@react-native-google-signin/google-signin`, `react-native-plaid-link-sdk`) and requires a native APK build rather than Expo Go.
