import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // jsdom so the config test can verify every shipped selector is
    // parsable CSS -- an invalid selector would otherwise only surface
    // at runtime, against a live page.
    environment: "jsdom",
  },
});
