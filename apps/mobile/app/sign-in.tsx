import {
  GoogleSignin,
  isErrorWithCode,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CARD_PALETTE } from '@ret/shared';
import { GOOGLE_WEB_CLIENT_ID, useAuth } from '../src/api/provider';
import { Button } from '../src/components/Button';
import { colors, type } from '../src/theme';

/**
 * Sign-in via Google Play Services.
 *
 * The confusing detail: we pass the **web** client ID, not the Android one.
 * The native SDK returns an ID token whose audience is the web client ID; the
 * Android client ID exists only so Play Services authorizes this app by its
 * package name + keystore SHA-1 pair. That's why the server doesn't need to
 * know about Android — it already accepts the web client ID.
 *
 * Does not work in Expo Go: the module is native, so it requires a custom build.
 */
export default function SignIn(): React.JSX.Element {
  const { signIn, client, session } = useAuth();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      // Identity only: no scopes beyond what is needed to know who the user is.
      scopes: ['openid', 'profile', 'email'],
    });
  }, []);

  async function start(): Promise<void> {
    setProblem(null);
    setBusy(true);
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const result = await GoogleSignin.signIn();

      const idToken = result.type === 'success' ? result.data.idToken : null;
      if (idToken === null || idToken === undefined) {
        setProblem('Google did not return an identity token.');
        return;
      }

      const session = await client.signInWithGoogle(
        idToken,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      );
      await signIn(session);
    } catch (error) {
      setProblem(describe(error));
    } finally {
      setBusy(false);
    }
  }

  // The counterpart to home's redirect. Without it, sign-in saved the session
  // and stayed stuck on this screen: Google confirmed, and nothing happened.
  // Having each screen declare its own condition avoids a one-sided gap.
  if (session !== null) return <Redirect href="/" />;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.ground,
        justifyContent: 'space-between',
        paddingTop: insets.top + 56,
        paddingBottom: insets.bottom + 40,
        paddingHorizontal: 24,
      }}
    >
      <Illustration />

      <View style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', gap: 4 }} importantForAccessibility="no-hide-descendants">
          {CARD_PALETTE.slice(0, 3).map((c) => (
            <View key={c.bar} style={{ width: 22, height: 6, borderRadius: 3, backgroundColor: c.bar }} />
          ))}
        </View>
        <Text
          accessibilityRole="header"
          style={{ ...type.hero, fontSize: 40, lineHeight: 42, letterSpacing: -1.2, color: colors.ink }}
        >
          Live Card Tracker
        </Text>
        <Text style={{ ...type.body, fontSize: 16, lineHeight: 24, color: colors.inkDim }}>
          See how much of each card you’ve used, against your bank’s limit or a lower one you
          set yourself.
        </Text>
        <View style={{ marginTop: 14 }}>
          <Button label="Continue with Google" onPress={() => void start()} busy={busy} />
        </View>
        {problem === null ? null : (
          <Text style={{ ...type.label, color: colors.danger }}>{problem}</Text>
        )}
      </View>
    </View>
  );
}

/**
 * Three stylised cards, tilted, as in the handoff. Decoration only, so it's
 * hidden from the screen reader.
 */
function Illustration(): React.JSX.Element {
  const cards = [
    { color: CARD_PALETTE[0], rotate: '-3deg', shift: 0, title: 90, amount: 110, fill: '88%' },
    { color: CARD_PALETTE[1], rotate: '2deg', shift: 14, title: 74, amount: 130, fill: '52%' },
    { color: CARD_PALETTE[2], rotate: '-1.5deg', shift: -6, title: 100, amount: 80, fill: '30%' },
  ] as const;

  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ gap: 12, paddingHorizontal: 8 }}
    >
      {cards.map((card) => (
        <View
          key={card.color.strip}
          style={{
            backgroundColor: colors.surface,
            borderRadius: 18,
            overflow: 'hidden',
            transform: [{ rotate: card.rotate }, { translateX: card.shift }],
            elevation: 10,
          }}
        >
          <View
            style={{
              backgroundColor: card.color.strip,
              height: 34,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
            }}
          >
            <View style={{ width: card.title, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.75)' }} />
            <View style={{ width: 34, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.5)' }} />
          </View>
          <View style={{ padding: 14, gap: 10 }}>
            <View style={{ width: card.amount, height: 14, borderRadius: 4, backgroundColor: colors.handle }} />
            <View style={{ height: 7, borderRadius: 4, backgroundColor: colors.track }}>
              <View style={{ width: card.fill, height: 7, borderRadius: 4, backgroundColor: card.color.bar }} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Error messages by code, not by error text.
 *
 * `DEVELOPER_ERROR` is the only one that deserves custom copy: it means this
 * build's package name + SHA-1 pair doesn't match any Android client ID
 * registered with Google — and the raw error says nothing of the sort, which
 * wastes hours debugging.
 */
function describe(error: unknown): string {
  if (!isErrorWithCode(error)) {
    return error instanceof Error ? error.message : 'Sign-in failed.';
  }
  switch (error.code) {
    case statusCodes.SIGN_IN_CANCELLED:
      return 'Sign-in cancelled.';
    case statusCodes.IN_PROGRESS:
      return 'Sign-in already in progress.';
    case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
      return 'Google Play Services is not available on this device.';
    default:
      return error.code === 'DEVELOPER_ERROR'
        ? 'This build is not registered with Google. The package name and signing certificate must match an Android OAuth client.'
        : `Sign-in failed (${String(error.code)}).`;
  }
}
