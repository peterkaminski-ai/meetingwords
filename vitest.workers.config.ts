import { defineWorkersProject } from "@cloudflare/vitest-pool-workers/config";

// Tests that need the real Worker and its Durable Objects run inside workerd.
export default defineWorkersProject({
  test: {
    name: "worker",
    include: ["test/worker/*.test.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.jsonc" },
        // The installed test pool predates the compatibility date in
        // wrangler.jsonc and fails to start on it; this is the newest that works.
        miniflare: { compatibilityDate: "2025-09-01" },
        // Open WebSockets and per-test storage isolation don't mix; each test
        // makes its own document instead.
        singleWorker: true,
        isolatedStorage: false,
      },
    },
  },
});
