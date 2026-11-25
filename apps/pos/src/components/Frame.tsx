import type { ReactNode } from 'react';
import { View } from 'react-native';
import { colors, MAX_WIDTH } from '../theme';

/** On a wide browser window the phone layout is shown as a centred column (the real app is a phone). */
export function Frame({ children }: { children: ReactNode }) {
  if (!MAX_WIDTH) return <>{children}</>;
  return (
    <View style={{ flex: 1, backgroundColor: '#D9DFDB', alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: MAX_WIDTH, backgroundColor: colors.bg }}>{children}</View>
    </View>
  );
}
