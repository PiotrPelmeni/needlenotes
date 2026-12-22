import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Root-relative path, resolved by Vite against the project root (matches "paths" in tsconfig.json).
    alias: { '@': '/src' }
  }
});
