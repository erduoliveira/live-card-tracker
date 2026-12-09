import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space } from '../theme';

/**
 * A bottom sheet over a dimmed screen, as the Rename and Remove designs show.
 *
 * Built on `Modal` rather than a gesture library: the sheets here are short
 * and closed by a button, a tap outside, or the system back — none of which
 * needs drag physics, and a native dependency less is a build risk less.
 */
export function Sheet({
  visible,
  onClose,
  label,
  children,
}: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly label: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Pressable
          accessibilityLabel="Close"
          onPress={onClose}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim }}
        />
        <View
          accessibilityViewIsModal
          accessibilityLabel={label}
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
            paddingTop: space.md,
            paddingHorizontal: space.xl,
            paddingBottom: Math.max(32, insets.bottom + space.lg),
            gap: 18,
          }}
        >
          <View
            style={{
              width: 40,
              height: 5,
              borderRadius: 3,
              backgroundColor: colors.handle,
              alignSelf: 'center',
            }}
          />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
