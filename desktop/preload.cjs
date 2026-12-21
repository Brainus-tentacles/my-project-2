const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('jsiPlatform', {
  isDesktop: true,
  isNative: true,
  supportsWebview: false,
  platform: process.platform,
  platformId: 'desktop',
  appId: 'com.johnstonssurveying.fieldops.desktop',
  version: '1.0.0',
  syncGroupId: 'jsi-fieldops-sync-v1'
});
