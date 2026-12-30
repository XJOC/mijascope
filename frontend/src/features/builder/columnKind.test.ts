import { describe, expect, it } from 'vitest';

import { columnKind, isDecimal, isShortText } from './columnKind';
import { DIALECTS } from './dialect';

describe('columnKind', () => {
  it.each([
    ['int', 'number'],
    ['INT', 'number'],
    ['bigint', 'number'],
    ['tinyint', 'number'],
    ['decimal', 'number'],
    ['double', 'number'],
    ['varchar', 'text'],
    ['text', 'text'],
    ['longtext', 'text'],
    ['enum', 'text'],
    ['date', 'date'],
    ['datetime', 'date'],
    ['timestamp', 'date'],
    ['json', 'other'],
    ['bit', 'other'],
    ['blob', 'other'],
    ['time', 'other'],
    ['', 'other'],
    // As PostgreSQL names them.
    ['integer', 'number'],
    ['numeric', 'number'],
    ['double precision', 'number'],
    ['character varying', 'text'],
    ['timestamp without time zone', 'date'],
    ['timestamp with time zone', 'date'],
    ['time without time zone', 'other'],
    ['boolean', 'other'],
    ['uuid', 'other'],
    ['jsonb', 'other'],
    ['integer[]', 'other'],
    // As SQLite's tables declare them.
    ['nvarchar', 'text'],
    ['clob', 'text'],
  ])('reads %s as %s', (type, kind) => {
    expect(columnKind(type)).toBe(kind);
  });
});

describe('the names that two kinds have for themselves', () => {
  it.each([
    ['number', ['Int32', 'UInt64', 'Float64', 'Decimal']],
    ['text', ['String', 'FixedString', 'Enum8']],
    ['date', ['Date32', 'DateTime', 'DateTime64']],
    ['other', ['Bool', 'UUID', 'Array']],
  ])('reads as %s what ClickHouse names %s', (kind, types) => {
    expect(types.map(columnKind)).toEqual(types.map(() => kind));
  });

  it.each([
    ['number', ['tinyint', 'integer', 'decimal', 'real', 'double']],
    ['text', ['varchar', 'char']],
    ['date', ['date', 'timestamp', 'timestamp with time zone']],
    ['other', ['boolean', 'uuid', 'varbinary', 'time with time zone', 'array', 'map', 'row']],
  ])('reads as %s what Trino names %s', (kind, types) => {
    expect(types.map(columnKind)).toEqual(types.map(() => kind));
  });
});

describe('what else the name of a type tells', () => {
  it('splits by a text column where the database keeps names in one', () => {
    expect(isShortText(DIALECTS.mysql, 'VARCHAR')).toBe(true);
    // MySQL keeps notes in `text`. The others have one type for both.
    expect(isShortText(DIALECTS.mysql, 'text')).toBe(false);
    expect(isShortText(DIALECTS.postgres, 'text')).toBe(true);
    expect(isShortText(DIALECTS.sqlite, 'text')).toBe(true);
    expect(isShortText(DIALECTS.clickhouse, 'String')).toBe(true);
    expect(isShortText(DIALECTS.trino, 'varchar')).toBe(true);
  });

  it('knows decimal columns', () => {
    expect(isDecimal('decimal')).toBe(true);
    expect(isDecimal('numeric')).toBe(true);
    expect(isDecimal(' DECIMAL ')).toBe(true);
    expect(isDecimal('double')).toBe(false);
  });
});
