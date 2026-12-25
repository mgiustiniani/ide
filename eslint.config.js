import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const javaScriptFiles = ["**/*.{js,mjs,cjs}"];
const typeScriptFiles = ["**/*.{ts,tsx}"];
const typeScriptFixtureFiles = [
  "**/*.{test,spec,fixture,stories}.{ts,tsx}",
  "**/__tests__/**/*.{ts,tsx}",
  "tests/**/*.{ts,tsx}",
];
const nodeFiles = [
  "**/*.{js,mjs,cjs}",
  "**/*.config.{ts,tsx}",
  "scripts/**/*.{ts,tsx}",
  "tests/**/*.{ts,tsx}",
  "vitest*.{ts,tsx}",
];
const browserFiles = [
  "apps/*/src/**/*.{ts,tsx}",
  "packages/*/src/**/*.{ts,tsx}",
  "tests/story/support/**/*.{ts,tsx}",
];
const nativeIpcImports = {
  paths: ["@ide/tauri-adapters"],
  patterns: ["@ide/tauri-adapters/**", "@tauri-apps/**"],
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/test-output/**",
      "**/test-results/**",
      "**/target/**",
      "**/*.d.ts",
      "**/*.d.ts.map",
      "**/src/**/*.js",
      "**/tsconfig.tsbuildinfo",
    ],
  },
  {
    ...js.configs.recommended,
    files: javaScriptFiles,
    languageOptions: {
      ecmaVersion: "latest",
    },
  },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: typeScriptFiles,
  })),
  {
    files: javaScriptFiles,
    rules: {
      "no-unsafe-finally": "warn",
    },
  },
  {
    files: typeScriptFiles,
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          args: "all",
          argsIgnorePattern: "^_",
          caughtErrors: "all",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "prefer-const": "warn",
    },
  },
  {
    files: typeScriptFixtureFiles,
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: [
      "packages/{ui,web-core}/src/**/*.{ts,tsx}",
      "apps/web/src/**/*.{ts,tsx}",
      "apps/desktop/src/features/kotlin/**/*.{ts,tsx}",
      "apps/desktop/src/features/refactorkit-java/**/*.{ts,tsx}",
    ],
    ignores: typeScriptFixtureFiles,
    rules: {
      "no-restricted-imports": ["error", nativeIpcImports],
    },
  },
  {
    files: ["apps/desktop/src/features/pi-workspace-agent/PiWorkspaceAgentActivity.tsx"],
    rules: {
      "no-restricted-imports": ["error", nativeIpcImports],
    },
  },
  {
    files: ["apps/desktop/src/features/agent-terminal/**/*.{ts,tsx}", "packages/ui/src/components/AgentTerminal/**/*.{ts,tsx}"],
    ignores: typeScriptFixtureFiles,
    rules: {
      "no-restricted-imports": ["error", {
        paths: nativeIpcImports.paths,
        patterns: [
          { group: [...nativeIpcImports.patterns, "**/pi-workspace-agent/**", "**/PiWorkspaceAgentScreen/**"] },
          {
            group: ["@ide/contracts", "@ide/web-core/ports"],
            importNamePattern: "^(Pi|PI_)",
            message: "Use the provider-neutral agent terminal contract.",
          },
        ],
      }],
    },
  },
  {
    files: ["apps/desktop/src/features/agent-workbench/**/*.{ts,tsx}"],
    ignores: typeScriptFixtureFiles,
    rules: {
      "no-restricted-imports": ["error", {
        paths: nativeIpcImports.paths,
        patterns: [
          { group: [...nativeIpcImports.patterns, "**/WorkspaceTerminalController", "**/WorkspaceTerminalHarnessLauncher",
            "**/WorkspaceTerminalHarnessSessions", "**/pi-workspace-agent/**"] },
          { group: ["@ide/contracts", "@ide/web-core/ports"], importNamePattern: "^(Pi|PI_)",
            message: "Use the provider-neutral harness ports." },
        ],
      }],
    },
  },
  {
    files: ["apps/desktop/src/features/database/**/*.{ts,tsx}", "packages/web-core/src/database/**/*.{ts,tsx}"],
    ignores: typeScriptFixtureFiles,
    rules: {
      "no-restricted-imports": ["error", {
        paths: nativeIpcImports.paths,
        patterns: [
          { group: [...nativeIpcImports.patterns, "**/java-database/**"] },
          { group: ["@ide/contracts", "@ide/web-core/ports"], importNamePattern: "^JavaDatabase",
            message: "Keep the database workbench independent of JDBC-specific contracts." },
        ],
      }],
    },
  },
  {
    files: ["apps/desktop/src/App.tsx", "packages/ui/src/components/Editor/javaReview*.ts"],
    rules: {
      "max-lines": ["warn", { max: 50, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["warn", { max: 10, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: nodeFiles,
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: browserFiles,
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ["**/*.tsx"],
    plugins: {
      "react-hooks": reactHooks,
    },
    // React Compiler-specific rules require a separate adoption decision and supporting evidence; this compatibility scope keeps runtime Hook rules without disabling the plugin.
    rules: {
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/rules-of-hooks": "warn",
    },
  },
);
