import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');
const statements = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0 && !/^PRAGMA\b/i.test(statement));

const output = `// Generated from migrations/0001_init.sql. Keep in sync when migrations change.\nexport const SCHEMA_STATEMENTS: string[] = ${JSON.stringify(statements, null, 2)};\n`;
writeFileSync(new URL('../src/worker/schema-sql.ts', import.meta.url), output);
console.log(`Wrote ${statements.length} schema statements.`);
