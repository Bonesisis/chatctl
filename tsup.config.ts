import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", "bin/chatctl": "src/bin/chatctl.ts" },
  format: ["esm"],
  target: "node20",
  dts: { entry: { index: "src/index.ts" } },
  sourcemap: true,
  clean: true,
  splitting: false,
  banner: { js: "" },
});
