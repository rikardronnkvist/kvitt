import { copyFileSync, existsSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Keep source icons together while preserving their public root URLs.
function kvittIcons() {
  const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
  const iconDir = join(publicDir, 'kvitt');
  const iconNames = readdirSync(iconDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const iconPaths = new Set(iconNames.map((name) => `/${name}`));
  let config;

  for (const name of iconNames) {
    if (existsSync(join(publicDir, name))) {
      throw new Error(`Kvitt icon conflicts with public asset: ${name}`);
    }
  }

  return {
    name: 'kvitt-icons',
    configResolved(resolvedConfig) {
      config = resolvedConfig;
    },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = req.url?.split('?')[0];
        if (iconPaths.has(path)) {
          req.url = `/kvitt${req.url}`;
        }
        next();
      });
    },
    writeBundle() {
      const outputDir = resolve(config.root, config.build.outDir);
      const outputIconDir = join(outputDir, 'kvitt');
      for (const name of iconNames) {
        copyFileSync(join(iconDir, name), join(outputDir, name));
        const copiedIcon = join(outputIconDir, name);
        if (existsSync(copiedIcon)) unlinkSync(copiedIcon);
      }
      if (existsSync(outputIconDir)) rmdirSync(outputIconDir);
    },
  };
}

export default defineConfig({
  plugins: [kvittIcons(), react(), tailwindcss()],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
