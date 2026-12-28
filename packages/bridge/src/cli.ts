import { bridgeFromEnvironment } from './index';

void bridgeFromEnvironment().then(bridge => {
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    void bridge.close().then(() => {
      process.exitCode = 0;
    }).catch(error => {
      process.stderr.write(`[bridge] close failed on ${signal}: ${(error as Error).message}\n`);
      process.exitCode = 1;
    });
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}).catch(error => { process.stderr.write(`${(error as Error).message}\n`); process.exitCode = 1; });
