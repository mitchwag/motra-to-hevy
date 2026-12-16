// Turn a dropped/selected file into parsed Motra data. .xlsx via read-excel-file, .csv via PapaParse.

import readXlsxFile from "read-excel-file/browser";
import { parseMotraCsv, parseMotraRows } from "./motra";
import type { ParsedMotra } from "./types";

type Cell = string | number | boolean | Date | null | undefined;

const pad = (n: number) => String(n).padStart(2, "0");

export function cellToString(c: Cell): string {
  if (c === null || c === undefined) return "";
  // Excel dates carry no timezone: read the wall-clock fields the same way the library builds them (UTC).
  if (c instanceof Date) {
    return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())} ${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}:${pad(c.getUTCSeconds())}`;
  }
  return String(c);
}

export function sheetToRows(data: Cell[][]): string[][] {
  return data.map((r) => r.map(cellToString));
}

const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

export async function parseXlsxBuffer(buf: ArrayBuffer): Promise<ParsedMotra> {
  const sheets = await readXlsxFile(buf);
  // Use the first sheet that looks like a Motra export; otherwise the first sheet (the diagnostics will explain).
  const rowsPerSheet = sheets.map((s) => sheetToRows(s.data as Cell[][]));
  const rows = rowsPerSheet.find((r) => r.some((row) => (row[0] ?? "").trim().toLowerCase() === "workout start")) ?? rowsPerSheet[0] ?? [];
  return parseMotraRows(rows, { source: "xlsx" });
}

export async function parseMotraFile(file: File): Promise<ParsedMotra> {
  const buf = await file.arrayBuffer();
  if (isZip(new Uint8Array(buf, 0, 4)) || /\.xlsx$/i.test(file.name)) {
    if (!isZip(new Uint8Array(buf, 0, 4))) throw new Error("That does not look like a valid .xlsx file.");
    return parseXlsxBuffer(buf);
  }
  if (/\.xls$/i.test(file.name)) throw new Error("Old .xls files are not supported. Re-export as .xlsx or .csv.");
  return parseMotraCsv(new TextDecoder("utf-8").decode(buf));
}
