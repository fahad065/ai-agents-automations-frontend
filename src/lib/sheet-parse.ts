// Reads a spreadsheet the customer picked (CSV or Excel .xlsx) in the
// browser — nothing is uploaded. Returns the header row and the data rows
// as text; Excel date cells come back as YYYY-MM-DD.
import { unzipSync, strFromU8 } from "fflate";

export interface Sheet {
  headers: string[];
  rows: string[][];
}

const MAX_ROWS = 5000;

// RFC 4180-style CSV (quotes, commas/semicolons, CRLF).
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) out.push(row);
      row = [];
      if (out.length > MAX_ROWS) break;
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) out.push(row);
  return out;
}

// Excel stores dates as days since 1899-12-30.
export function excelSerialToIso(n: number): string | null {
  if (!Number.isFinite(n) || n < 1 || n > 2958465) return null;
  const d = new Date(Math.round((n - 25569) * 86400000));
  return d.toISOString().slice(0, 10);
}

function colIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// First worksheet of an .xlsx file. Cells formatted as dates are converted.
export function parseXlsx(buf: ArrayBuffer): string[][] {
  const files = unzipSync(new Uint8Array(buf), {
    // Only the parts we need, and refuse anything huge (zip bombs).
    filter: (f) => /^xl\/(sharedStrings|styles|workbook)\.xml$|^xl\/worksheets\/sheet\d+\.xml$|^xl\/_rels\/workbook\.xml\.rels$/.test(f.name) && f.originalSize < 50 * 1024 * 1024,
  });
  const xml = (name: string) => (files[name] ? new DOMParser().parseFromString(strFromU8(files[name]), "application/xml") : null);

  const shared: string[] = [];
  xml("xl/sharedStrings.xml")?.querySelectorAll("si").forEach((si) => {
    shared.push(Array.from(si.getElementsByTagName("t")).map((t) => t.textContent || "").join(""));
  });

  // Which cell styles are dates (built-in formats 14–22, 45–47, or a custom format with d/m/y).
  const dateStyles = new Set<number>();
  const styles = xml("xl/styles.xml");
  if (styles) {
    const custom = new Map<number, string>();
    styles.querySelectorAll("numFmts numFmt").forEach((f) => custom.set(Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") || ""));
    styles.querySelectorAll("cellXfs xf").forEach((xf, i) => {
      const id = Number(xf.getAttribute("numFmtId") || 0);
      const code = custom.get(id) || "";
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (/[dy]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"/g, "")) && !/[h]/i.test(code))) dateStyles.add(i);
    });
  }

  // The first sheet in workbook order.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = xml("xl/workbook.xml");
  const rels = xml("xl/_rels/workbook.xml.rels");
  const firstRid = wb?.querySelector("sheets sheet")?.getAttribute("r:id") || wb?.querySelector("sheets sheet")?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  if (firstRid && rels) {
    const target = Array.from(rels.getElementsByTagName("Relationship")).find((r) => r.getAttribute("Id") === firstRid)?.getAttribute("Target");
    if (target) sheetPath = "xl/" + target.replace(/^\/?xl\//, "").replace(/^\//, "");
  }
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error("This Excel file has no worksheet");

  const out: string[][] = [];
  sheet.querySelectorAll("sheetData row").forEach((r) => {
    if (out.length > MAX_ROWS) return;
    const row: string[] = [];
    r.querySelectorAll("c").forEach((c) => {
      const idx = colIndex(c.getAttribute("r") || "A");
      const t = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      let val = v;
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = Array.from(c.getElementsByTagName("t")).map((x) => x.textContent || "").join("");
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (!t || t === "n") {
        const s = Number(c.getAttribute("s") || -1);
        if (v && dateStyles.has(s)) val = excelSerialToIso(Number(v)) || v;
      }
      row[idx] = val;
    });
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = "";
    if (row.some((x) => String(x).trim())) out.push(row);
  });
  return out;
}

export async function readSheet(file: File): Promise<Sheet> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Keep the spreadsheet under 10 MB");
  const name = file.name.toLowerCase();
  let grid: string[][];
  if (name.endsWith(".xlsx")) grid = parseXlsx(await file.arrayBuffer());
  else if (name.endsWith(".csv") || name.endsWith(".txt")) grid = parseCsv(await file.text());
  else throw new Error("Use a .csv or .xlsx file (in Excel or Google Sheets: Save as / Download as)");
  if (grid.length < 2) throw new Error("The sheet needs a header row and at least one document");
  const width = Math.max(...grid.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => String(r[i] ?? "").trim());
  const headers = pad(grid[0]).map((h, i) => h || `Column ${i + 1}`);
  return { headers, rows: grid.slice(1).map(pad) };
}

export type DateFormat = "ymd" | "dmy" | "mdy";

// A typed date in the format the customer chose → YYYY-MM-DD, or null.
// "" → "" (empty is fine). Never guesses between day and month.
export function toIsoDate(value: string, fmt: DateFormat): string | null {
  const v = value.trim();
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; // already ISO (also what Excel date cells give)
  const m = v.match(/^(\d{1,4})[./\- ](\d{1,2})[./\- ](\d{1,4})$/);
  if (!m) return null;
  let y: number, mo: number, d: number;
  if (fmt === "ymd") [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if (fmt === "dmy") [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else [mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 100) y += 2000;
  const iso = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(iso + "T00:00:00Z");
  return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}
