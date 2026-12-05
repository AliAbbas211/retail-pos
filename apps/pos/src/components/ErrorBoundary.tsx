import { Component, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { colors, fonts, space } from '../theme';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | undefined;
}

/**
 * A release ("preview") Android build has no red-screen dev overlay: an uncaught render
 * error just leaves the screen blank (or flashing, if the OS keeps restarting the activity),
 * with nothing to screenshot or report. This wraps the whole app so that kind of crash shows
 * its actual message on screen instead -- the difference between "it broke, no idea why" and
 * being able to read/photograph the real error.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: undefined };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error('Uncaught render error', error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: space.xl, paddingTop: space.xxl }}
      >
        <View>
          <Text style={{ fontSize: 20, fontFamily: fonts.extrabold, color: colors.danger, marginBottom: space.md }}>
            Kuch ghalat ho gaya / Something went wrong
          </Text>
          <Text style={{ color: colors.text, fontSize: 14, marginBottom: space.sm }}>
            App band karke dobara kholein. Agar baar baar ho to is screen ki photo bhej dein:
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13, fontFamily: fonts.medium }}>{error.message}</Text>
          {error.stack ? (
            <Text style={{ color: colors.faint, fontSize: 11, marginTop: space.md }}>{error.stack}</Text>
          ) : null}
        </View>
      </ScrollView>
    );
  }
}
