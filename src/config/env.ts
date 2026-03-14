import dotenv from "dotenv";

dotenv.config();

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env variable: ${name}`);
  }
  return value;
}

function asNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid numeric env variable: ${name}=${raw}`);
  }
  return parsed;
}

function asBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw.toLowerCase() === "true";
}

const minDelayMs = asNumber("MIN_DELAY_MS", 20_000);
const maxDelayMs = asNumber("MAX_DELAY_MS", 60_000);

if (minDelayMs > maxDelayMs) {
  throw new Error("MIN_DELAY_MS must be <= MAX_DELAY_MS");
}

export const env = {
  instagramUsername: required("INSTAGRAM_USERNAME"),
  instagramPassword: required("INSTAGRAM_PASSWORD"),
  playwrightHeadless: asBoolean("PLAYWRIGHT_HEADLESS", true),
  sessionDir: process.env.SESSION_DIR ?? "./session/chrome-profile",
  excelFilePath: process.env.EXCEL_FILE_PATH ?? "./data/users.xlsx",
  defaultMessage: process.env.DEFAULT_MESSAGE ?? "Hey! Hope you're doing well.",
  minDelayMs,
  maxDelayMs,
};
