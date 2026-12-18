import { Text, View } from 'react-native';
import { Ionicons } from '../ui';
import { orderProgressSteps, type OrderStatus } from '../../lib/customer/order-progress';
import { colors, fonts, space } from '../../theme';

/**
 * A 4-dot "where is my order" tracker (Placed -> Accepted -> Ready -> Completed), connected by lines
 * that fill in as the order moves along. No GPS or live location -- just the shop's own workflow
 * status, which updates the instant staff change it, so it still feels current to the customer.
 * Renders nothing for REJECTED/CANCELLED orders (the screen shows a plain status banner for those).
 */
export function OrderProgressTracker({ status, labels }: { status: OrderStatus; labels: Record<'PLACED' | 'ACCEPTED' | 'READY' | 'COMPLETED', string> }) {
  const steps = orderProgressSteps(status);
  if (!steps) return null;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: space.lg }}>
      {steps.map((step, i) => {
        const filled = step.state === 'done' || step.state === 'current';
        const nextFilled = steps[i + 1]?.state === 'done';
        return (
          <View key={step.key} style={{ flex: i === steps.length - 1 ? 0 : 1, alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: filled ? colors.primary : colors.card,
                  borderWidth: filled ? 0 : 1.5,
                  borderColor: colors.line,
                }}
              >
                {step.state === 'done' ? (
                  <Ionicons name="checkmark" size={16} color={colors.primaryText} />
                ) : (
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: step.state === 'current' ? colors.primaryText : colors.line }} />
                )}
              </View>
              {i < steps.length - 1 ? <View style={{ flex: 1, height: 2, backgroundColor: nextFilled || step.state === 'done' ? colors.primary : colors.line }} /> : null}
            </View>
            <Text
              numberOfLines={1}
              style={{
                marginTop: 6,
                fontSize: 11,
                fontFamily: step.state === 'current' ? fonts.bold : fonts.medium,
                color: filled ? colors.text : colors.faint,
                textAlign: 'center',
              }}
            >
              {labels[step.key]}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
