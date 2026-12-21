const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('jsiPlatform', {
  isDesktop: true,
  isNative: true,
  supportsWebview: true,
  platform: process.platform
});
