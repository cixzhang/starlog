import React from 'react';
import {registerRootComponent} from 'expo';
import {AstryxAppRoot} from '@astryxdesign/react-native';
import {App} from './src/App';

function Root() {
  return (
    <AstryxAppRoot>
      <App />
    </AstryxAppRoot>
  );
}

registerRootComponent(Root);
