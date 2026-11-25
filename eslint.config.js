import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // `vendor` : kit du Bestiaire (sous-module, vérifié dans son propre dépôt).
  { ignores: ['dist', 'src-tauri', 'target', 'node_modules', 'vendor'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Un effet ne renvoie qu'une fonction de nettoyage : `useEffect(() => el.scrollTo())`
      // renvoie une promesse dans les Chromium récents, que React appelle ensuite (plantage
      // « l is not a function »). Corps entre accolades, ou `() => void appel()`.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.name=/^use(Layout|Insertion)?Effect$/] > ArrowFunctionExpression.arguments:first-child[expression=true][body.type!='UnaryExpression']",
          message:
            'Un effet ne doit renvoyer qu’une fonction de nettoyage : mettez le corps entre accolades.',
        },
        // Listes natives : leur liste ouverte est dessinée par le système (WebView), hors du
        // thème de l'application (règle de Gitsune et Makeneko).
        {
          selector: "JSXOpeningElement[name.name='select']",
          message:
            'Pas de <select> natif (liste dessinée par le système, hors thème) : utilisez <Select> de src/components/Select.tsx.',
        },
        {
          selector: "JSXOpeningElement[name.name='datalist']",
          message:
            'Pas de <datalist> natif (suggestions dessinées par le système, hors thème) : utilisez <Combobox> de src/components/Select.tsx.',
        },
        {
          selector: "JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='list']",
          message:
            'Pas d’attribut `list` (suggestions natives d’un <datalist>, hors thème) : utilisez <Combobox> de src/components/Select.tsx.',
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
);
