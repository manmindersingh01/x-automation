import XLSX from "xlsx";
import { MessageJobData } from "../types/job";

type RawRow = Record<string, unknown>;

function getString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseExcel(filePath: string): MessageJobData[] {
  const workbook = XLSX.readFile(filePath);
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<RawRow>(firstSheet, { defval: "" });

  return rows
    .map((row): MessageJobData | undefined => {
      const normalized: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(row)) {
        normalized[key.trim().toLowerCase()] = value;
      }

      const username = getString(normalized.username);
      const message = getString(normalized.message);
      if (!username) return undefined;

      const job: MessageJobData = { username };
      if (message) {
        job.message = message;
      }

      return job;
    })
    .filter((row): row is MessageJobData => row !== undefined);
}
