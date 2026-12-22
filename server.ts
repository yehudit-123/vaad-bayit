import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from './server/app';
import { dataMode, isUsingEmulators, productionConfigProblems, startupSafetyProblems } from './server/lib/dataMode';
import { ensureEmulatorDemoSeed } from './server/lib/demoSeed';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    if (args[i].startsWith('--port=')) {
      const parsed = Number(args[i].split('=')[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  // Cloud Run injects PORT; locally the app runs on http://localhost:3000.
  return Number(process.env.PORT) || 3000;
}

// Safety first: never start in a mode that could touch the live database by accident.
const problems = [...startupSafetyProblems(), ...productionConfigProblems()];
if (problems.length > 0) {
  console.error(['[Startup] Refusing to start:', ...problems.map((p) => ` - ${p}`)].join('\n'));
  process.exit(1);
}

const app = createApp();
const PORT = resolveServerPort();

// Mount Vite in development or static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    // The browser uses the same database as this server (read by src/firebase.ts in development).
    process.env.VITE_DATA_MODE = dataMode();
    process.env.VITE_FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
    process.env.VITE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '';
    // Volume testing only (src/domain/historyStart.ts): never passed on outside the emulators.
    process.env.VITE_HISTORY_START_OVERRIDE = dataMode() === 'emulators' ? process.env.VAAD_HISTORY_START_OVERRIDE || '' : '';
    const { createServer: createViteServer } = await import('vite');
    // Live-reload port: Vite's default (24678) unless VAAD_HMR_PORT is set, so the automated browser
    // tests can run next to an open `npm run dev`. Development only.
    const hmrPort = Number(process.env.VAAD_HMR_PORT) || undefined;
    const vite = await createViteServer({
      server: { middlewareMode: true, ...(hmrPort ? { hmr: { port: hmrPort } } : {}) },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        return res.status(404).json({
          error: 'not_found',
          path: req.originalUrl || req.path
        });
      }
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT} (isProd: ${isProd}, data: ${dataMode()})`);
    if (dataMode() === 'live' && !isProd) {
      console.warn('[Startup] CONNECTED TO THE LIVE DATABASE (npm run dev:live).');
    }
    if (isUsingEmulators()) {
      ensureEmulatorDemoSeed().catch((err) => console.error('[Seed] Automatic emulator seed failed:', err?.message));
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});