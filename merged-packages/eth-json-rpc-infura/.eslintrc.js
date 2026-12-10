module.exports = {
  root: true,

  extends: ['@metamask/eslint-config'],

  overrides: [
    {
      files: ['*.js'],
      extends: ['@metamask/eslint-config-nodejs'],
    },

    {
      files: ['*.ts'],
      extends: ['@metamask/eslint-config-typescript'],
    },

    {
      files: ['*.test.ts'],
      extends: ['@metamask/eslint-config-jest'],
      settings: {
        // Jest is no longer installed, so the version can't be detected.
        jest: { version: 29 },
      },
      rules: {
        // Test functions are imported from `vitest`.
        '@typescript-eslint/no-shadow': ['error', { builtinGlobals: false }],
      },
    },
  ],

  ignorePatterns: ['!.eslintrc.js', '!.prettierrc.js', 'dist/'],

  rules: {
    'id-denylist': 'off',
  },
};
