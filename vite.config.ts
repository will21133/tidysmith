import { defineConfig, mergeConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { onlineConfig } from './online/vite.online.ts';

const online = onlineConfig({
  id: 'tidysmith',
  title: 'Tidysmith online: clean messy CSV and Excel tables, free',
  text: 'Clean messy tables in the browser: dates, numbers, spellings, duplicates, missing values, two tables joined. Every step is recorded. 在线清洗 Excel 和 CSV，免费，数据不上传。',
});

export default defineConfig(({ mode }) =>
  mergeConfig(
    {
      root: 'web',
      plugins: [react()],
      build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
      server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5288' } },
    },
    mode === 'online' ? online : {},
  ),
);
