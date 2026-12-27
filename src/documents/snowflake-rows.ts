import { parseCsv } from '../practical';
import { snowflakeSegments, type SnowflakeLayout } from '../analysis/snowflake-layout';
export type SnowflakeRecord = {
  id: string;
  utc: string;
  timestamp: string;
  dc: string;
  worker: string;
  seq: string;
  offset: string;
  index: number;
};

export function records(csv: string, generated: boolean) {
  return parseCsv(csv, ',', true, Number.MAX_SAFE_INTEGER)
    .slice(1)
    .map(
      (row, index): SnowflakeRecord =>
        generated
          ? {
              index,
              id: row[1],
              utc: row[2],
              timestamp: String(Date.parse(row[2])),
              dc: row[3],
              worker: row[4],
              seq: row[5],
              offset: row[6],
            }
          : {
              index,
              id: row[0],
              utc: row[1],
              timestamp: row[3],
              dc: row[4],
              worker: row[5],
              seq: row[6],
              offset: '',
            },
    );
}

export function dissect(row: SnowflakeRecord, layout: SnowflakeLayout) {
  const binary = BigInt(row.id).toString(2).padStart(64, '0');
  let start = 1;
  const parts = snowflakeSegments(layout).map((field) => {
    const digits = binary.slice(start, start + field.bits);
    start += field.bits;
    return { ...field, digits, value: BigInt('0b' + digits).toLocaleString('zh-CN') };
  });
  return { sign: binary[0], parts };
}
