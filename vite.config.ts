import { defineConfig } from "vite-plus";

// Written by `vp run codegen`; `vp run codegen:check` compares it byte for byte.
const generatedPython = "services/processing/src/quarry_processing/generated/**";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    ignorePatterns: [generatedPython],
  },
  lint: {
    plugins: ["import"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "import/no-cycle": "error",
    },
    options: { typeAware: true, typeCheck: true },
  },
  run: {
    cache: true,
  },
});
