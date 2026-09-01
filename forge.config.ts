import type { ForgeConfig } from '@electron-forge/shared-types';
import { resolve } from 'node:path';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    icon: 'assets/logo.png',
    extraResource: [
      'src/main/wayland-portal-paste-helper.js',
      'src/main/portal-paste-chord.js',
      'assets/logo.png',
    ],
  },
  rebuildConfig: {},
  makers: [
    new MakerRpm({
      options: {
        categories: ['Utility'],
        description: 'Minimal desktop dictation for Linux.',
        execArguments: ['--ozone-platform=x11'],
        homepage: 'https://github.com/rkhatta1/humm',
        icon: resolve('assets/logo.png'),
        license: 'MIT',
        productName: 'Humm',
        requires: [
          'at-spi2-core',
          'gjs',
          'libsecret',
          'wl-clipboard',
          'xdotool',
          'xdg-desktop-portal',
        ],
      },
    }),
    new MakerDeb({
      options: {
        categories: ['Utility'],
        description: 'Minimal desktop dictation for Linux.',
        depends: [
          'gir1.2-atspi-2.0',
          'gjs',
          'libsecret-1-0',
          'wl-clipboard',
          'xdotool',
          'xdg-desktop-portal',
        ],
        desktopTemplate: resolve('packaging/linux/humm.desktop.ejs'),
        genericName: 'Desktop Dictation',
        homepage: 'https://github.com/rkhatta1/humm',
        icon: resolve('assets/logo.png'),
        maintainer: 'Raajveer Khatta <rkhatta1@asu.edu>',
        priority: 'optional',
        productName: 'Humm',
        section: 'utils',
      },
    }),
  ],
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main.ts',
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
