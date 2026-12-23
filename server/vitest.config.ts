import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration suites boot a real HTTP/Socket.IO server and an in-memory
    // MongoDB per file; first run also downloads the mongod binary.
    // Files run sequentially: several mongod processes at once can exhaust
    // small CI/VM resources and flake with connection refusals.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
