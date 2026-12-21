const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('jsiPlatform', {
  isDesktop: true,
  isNative: true,
  platform: process.platform
});
