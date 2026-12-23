import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist/"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // packages/core is pure: no I/O and nothing from Tomrade.
    files: ["packages/core/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["node:*", "@tomradex/*"] }]
    }
  },
  {
    // Plain Node scripts. The reviewer strips control characters on purpose.
    files: ["tools/reviewer/**"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        process: "readonly",
        setTimeout: "readonly",
        TextDecoder: "readonly"
      }
    },
    rules: { "no-control-regex": "off" }
  }
);
