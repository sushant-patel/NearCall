/**
 * NearCall: offline peer-to-peer video calls between two Android phones on the same Wi-Fi.
 *
 * Which screen shows is derived from state, never navigated imperatively:
 *   a call in progress wins → otherwise the role (host / client) → otherwise home.
 */
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useNearCall } from './src/call/useNearCall';
import { CallScreen } from './src/screens/CallScreen';
import { IncomingCallScreen } from './src/screens/IncomingCallScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { HostScreen } from './src/screens/HostScreen';
import { JoinScreen } from './src/screens/JoinScreen';

function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <Router />
    </SafeAreaProvider>
  );
}

function Router() {
  const nc = useNearCall();
  switch (nc.call.phase) {
    case 'incoming':
      return <IncomingCallScreen nc={nc} />;
    case 'outgoing':
    case 'connecting':
    case 'active':
    case 'reconnecting':
    case 'ended':
      return <CallScreen nc={nc} />;
    case 'idle':
      if (nc.role === 'host') return <HostScreen nc={nc} />;
      if (nc.role === 'client') return <JoinScreen nc={nc} />;
      return <HomeScreen nc={nc} />;
  }
}

export default App;
