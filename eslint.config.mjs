import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// SQL injection: a value reaches the database as a bound parameter only, through
// Drizzle's query builder or its sql`` template, never glued into the text.
const gluedText = ':matches(TemplateLiteral[expressions.length>0], BinaryExpression)';
const sqlInjection = [
  {
    selector:
      "CallExpression[callee.object.name='sql'][callee.property.name='raw'] > .arguments:not(Literal, TemplateLiteral[expressions.length=0])",
    message: 'sql.raw() takes a fixed text only: pass a value as ${value} in sql``, a column name through sql.identifier().',
  },
  {
    selector: `CallExpression[callee.property.name=/^(query|execute|executeSql)$/] > ${gluedText}.arguments`,
    message: 'No value glued into the SQL: use sql`` (Drizzle), or $1 and the list of values (pg).',
  },
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  { rules: { 'no-restricted-syntax': ['error', ...sqlInjection] } },
  // Playwright fixtures receive a `use` callback that is not React's use().
  { files: ['e2e/**'], rules: { 'react-hooks/rules-of-hooks': 'off' } },
  // Playwright's reports bundle its trace viewer when a test fails; the Android
  // project holds the scripts `npx cap sync` copies there
  globalIgnores([
    '.next/**',
    'dist/**',
    'drizzle/**',
    'next-env.d.ts',
    'playwright-report/**',
    'test-results/**',
    'android/**',
  ]),
]);
