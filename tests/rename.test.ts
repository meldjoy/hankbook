// Documents saved before the rename (Yarnchive, schema "yarnchive/1") still open, as Hankbook documents.
import { readFileSync } from 'node:fs';

import { SCHEMA_VERSION, isDocSchema, upgradeDoc, type YDoc } from '../src/core/schema';

const assert = (c: unknown, m: string) => {
  if (!c) throw new Error(m);
};
assert(SCHEMA_VERSION === 'hankbook/1', 'current format is hankbook/1');
const d: YDoc = JSON.parse(readFileSync('data/seed/05-single-block-set.hankbook.json', 'utf8'));
assert(d.schema === SCHEMA_VERSION, 'seed documents use the new name');
const old = { ...d, schema: 'yarnchive/1' } as unknown as YDoc;
assert(isDocSchema(old.schema), 'old documents are recognised');
assert(upgradeDoc(old).schema === SCHEMA_VERSION, 'old documents are upgraded');
assert(!isDocSchema('something/1') && !isDocSchema(undefined), 'other JSON is not a document');
