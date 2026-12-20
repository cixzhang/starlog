import React from 'react';
import {registerRootComponent} from 'expo';
import {AstryxAppRoot} from '@astryxdesign/react-native';
import {App} from './src/App';
import {starlogTheme} from './src/theme';

function Root() {
  return (
    <AstryxAppRoot theme={starlogTheme} mode="system">
      <App />
    </AstryxAppRoot>
  );
}

registerRootComponent(Root);
