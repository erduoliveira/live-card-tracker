import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import { colors, space, type } from '../theme';
import { IconButton } from './Button';
import { ChevronLeftIcon } from './Icons';

/** Back button and title, as the detail screen in the handoff draws them. */
export function ScreenHeader({ title }: { readonly title: string }): React.JSX.Element {
  const router = useRouter();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <IconButton label="Back" onPress={() => router.back()}>
        <ChevronLeftIcon />
      </IconButton>
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={{ ...type.title, color: colors.ink, flex: 1 }}
      >
        {title}
      </Text>
    </View>
  );
}
