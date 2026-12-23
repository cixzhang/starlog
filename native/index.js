// Starlog entry. AppRegistry name matches the Xcode target /
// AstryxLaunchModule in ios/Starlog/Info.plist.
// Hermes' built-in URL is incomplete (protocol is getter-only);
// supabase-js assigns url.protocol. Expo used to polyfill this.
import 'react-native-url-polyfill/auto';
import {AppRegistry} from 'react-native';
import {App} from './src/App';

AppRegistry.registerComponent('Starlog', () => App);
