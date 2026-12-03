import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { cartCount } from '@retail-pos/pos-kit';
import { useCustomerApp } from '../../lib/customer/app-state';
import { colors, fonts } from '../../theme';
import { Ionicons } from '../ui';

/** Header-right cart icon with a count badge, used on the shop tab. */
export function CartButton() {
  const { cart } = useCustomerApp();
  const count = cartCount(cart);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Cart" onPress={() => router.push('/cart')} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
      <Ionicons name="bag-handle-outline" size={24} color={colors.onGreen} />
      {count > 0 ? (
        <View style={{ position: 'absolute', top: 2, right: 6, backgroundColor: colors.primary, borderRadius: 10, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 }}>
          <Text style={{ color: colors.primaryText, fontSize: 11, fontFamily: fonts.bold }}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
