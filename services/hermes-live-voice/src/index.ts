import { loadConfig } from './config.js';
import { startVoiceServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const handle = await startVoiceServer({ config });

  console.log(
    JSON.stringify({
      level: 'info',
      service: 'hermes-live-voice',
      event: 'listening',
      port: handle.port,
      ws_path: '/voice',
      model: config.geminiLiveModel,
      mock_mode: config.mockMode,
      idle_timeout_seconds: config.idleTimeoutSeconds,
    }),
  );

  const shutdown = async (signal: string) => {
    console.log(
      JSON.stringify({
        level: 'info',
        service: 'hermes-live-voice',
        event: 'shutdown',
        signal,
      }),
    );
    await handle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[hermes-live-voice] Fatal startup error:', err);
  process.exit(1);
});
