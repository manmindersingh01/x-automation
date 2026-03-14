import fs from "node:fs";
import { env } from "../config/env";
import { parseExcel } from "../excel/parser";
import { InstagramClient } from "../instagram/client";
import { randomDelayMs, sleep } from "../services/delay";

async function main(): Promise<void> {
  const inputPath = process.argv[2] ?? env.excelFilePath;

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Excel file not found: ${inputPath}`);
  }

  const records = parseExcel(inputPath);
  if (records.length === 0) {
    console.log("No valid rows found in Excel file.");
    return;
  }

  console.log(`Found ${records.length} user(s) in ${inputPath}`);
  console.log(`Delay between messages: ${env.minDelayMs / 1000}s - ${env.maxDelayMs / 1000}s\n`);

  const client = new InstagramClient();
  await client.init();

  let sent = 0;
  let failed = 0;

  for (const [index, record] of records.entries()) {
    const username = record.username.trim();
    const message = record.message?.trim() || env.defaultMessage;

    console.log(`[${index + 1}/${records.length}] Sending to @${username}...`);

    const result = await client.sendMessage(username, message);
    console.log(`  Status: ${result.status}${result.error ? ` — ${result.error}` : ""}`);

    if (result.status === "sent") {
      sent++;
    } else {
      failed++;
    }

    // Random delay before next message (skip delay after the last one)
    if (index < records.length - 1) {
      const delayMs = randomDelayMs(env.minDelayMs, env.maxDelayMs);
      console.log(`  Waiting ${(delayMs / 1000).toFixed(0)}s before next message...\n`);
      await sleep(delayMs);
    }
  }

  console.log(`\n===== DONE =====`);
  console.log(`Sent: ${sent} | Failed: ${failed} | Total: ${records.length}`);

  await client.close();
}

main().catch((err) => {
  console.error("Run failed:", err);
  process.exitCode = 1;
});
