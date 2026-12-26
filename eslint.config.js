// @ts-check

import eslint from "@eslint/js";
import importPlugin from "eslint-plugin-import";
import preferArrowFunctions from "eslint-plugin-prefer-arrow-functions";
import globals from "globals";
import tseslint from "typescript-eslint";
import kcLoggerStructureRule from "./rules/kcLogger-structure.js";

const ignores = ["node_modules/**", "dist/**", "build/**", "coverage/**", "**/*.generated.*", "**/generated/**", "**/*.d.ts", ".husky/**"];

const configJs = [
  { ignores },
  eslint.configs.recommended,
  {
    files: ["**/*.{tsx,ts,js,jsx,mjs,cjs}"],
    plugins: {
      "import": importPlugin,
      "prefer-arrow-functions": preferArrowFunctions,
      "kcLogger-structure": {
        rules: { "kcLogger-structure": kcLoggerStructureRule },
      },
    },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      "no-var": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-undef": "error",
      "no-console": "error",
      "no-debugger": "error",
      "max-len": ["error", { code: 300 }],
      "import/no-duplicates": ["error", { "prefer-inline": true }],
      "prefer-arrow-functions/prefer-arrow-functions": [
        "warn",
        {
          allowedNames: [],
          allowNamedFunctions: false,
          allowObjectProperties: false,
          classPropertiesAllowed: false,
          disallowPrototype: false,
          returnStyle: "unchanged",
          singleReturnOnly: false,
        },
      ],
      "kcLogger-structure/kcLogger-structure": "error",
    },
  },
  {
    files: ["**/__tests__/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}", "**/*.test.{js,jsx,mjs,cjs,ts,tsx,mts,cts}", "**/*.spec.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    languageOptions: {
      globals: globals.node,
    },
  },
];

const configTs = [
  ...configJs,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{tsx,ts,mts,cts}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    rules: {
      "@typescript-eslint/prefer-nullish-coalescing": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
];

export { configJs, configTs };
export default configJs;
