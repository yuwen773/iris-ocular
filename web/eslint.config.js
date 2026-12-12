import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'react-refresh/only-export-components': 'off',
      'no-restricted-imports': ['error', {
        patterns: [
          {
            group: ['@heroicons/*', 'react-icons', 'react-icons/*', '@fortawesome/*', '@tabler/icons-react'],
            message: 'Use named imports from lucide-react instead of adding a second icon library.',
          },
          {
            regex: '(?:^|/)frontend(?:/|$)',
            message: 'frontend/ (Vue) is deprecated; do not import from it inside web/.',
          },
        ],
      }],
      'no-restricted-syntax': ['error', {
        selector: "ImportDeclaration[source.value='lucide-react'] > ImportNamespaceSpecifier",
        message: 'Use static named imports from lucide-react to preserve tree-shaking.',
      }],
    },
  },
  {
    files: ['src/hooks/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '^(?:@/|(?:\\.\\./)+)components(?:/|$)',
          message: 'Hooks must not import components. Put shared contracts in src/lib.',
        }],
      }],
    },
  },
])
