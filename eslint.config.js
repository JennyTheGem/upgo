import js from "@eslint/js"
import globals from "globals"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import tseslint from "typescript-eslint"
import { defineConfig, globalIgnores } from "eslint/config"

export default defineConfig([
    globalIgnores(["web/dist", "dist", "node_modules", "claude-mod/.claude-plugin/types"]),
    {
        files: ["**/*.{ts,tsx}"],
        extends: [js.configs.recommended, tseslint.configs.recommended],
        languageOptions: { globals: { ...globals.node, ...globals.browser } },
        rules: {
            "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
        },
    },
    {
        files: ["web/**/*.{ts,tsx}"],
        extends: [reactHooks.configs.flat.recommended],
    },
    // BeyondUI components export helpers next to components, and keep the disable comments their own lint config needs.
    { files: ["web/**/*.tsx"], ignores: ["web/src/components/beyond/**"], extends: [reactRefresh.configs.vite] },
    { files: ["web/src/components/beyond/**"], linterOptions: { reportUnusedDisableDirectives: "off" } },
])
