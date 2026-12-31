import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ru.levonant.b24workspace',
  appName: 'Битрикс24',
  webDir: 'dist',
  ios: {
    contentInset: 'always'
  }
};

export default config;
