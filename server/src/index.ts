import mongoose from 'mongoose';
import { config } from './config.js';
import { createApp } from './app.js';

async function main() {
  if (config.MONGODB_URI) {
    await mongoose.connect(config.MONGODB_URI);
    console.log('Connected to MongoDB');
  } else {
    console.warn(
      'MONGODB_URI is not set — starting without a database. ' +
        '/api/health will respond, data routes will fail until it is configured.',
    );
  }

  const { httpServer } = createApp();
  httpServer.listen(config.PORT, () => {
    console.log(`Dave's Flow Chat API listening on port ${config.PORT}`);
    console.log(`CORS origin: ${config.CLIENT_ORIGIN}`);
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
