# Instagram Automation (Excel -> Queue -> Playwright)

This project automates Instagram DMs with a safe queue-driven pipeline:

Excel file -> parser -> BullMQ queue -> Playwright worker -> Instagram -> Postgres logs

## Features

- Excel upload/ingest (`username`, optional `message`)
- Queue-based processing with retries (BullMQ + Redis)
- Playwright worker with session reuse (`storageState`)
- Randomized delay between every DM (`MIN_DELAY_MS` to `MAX_DELAY_MS`)
- Daily safety limit (`MAX_MESSAGES_PER_DAY`)
- Postgres status logging (`pending`/`sent`/`failed`/`dm_disabled`/etc.)
- Optional LLM message personalization

## Project structure

```text
src/
  config/env.ts
  excel/parser.ts
  queue/messageQueue.ts
  instagram/client.ts
  workers/dmWorker.ts
  services/messageGenerator.ts
  db/client.ts
  db/migrate.ts
  db/logRepo.ts
  index.ts
```

## Excel format

Sheet 1 columns:

| username | message |
|----------|---------|
| user1    | Hey!    |
| user2    |         |

- If `message` is empty, `DEFAULT_MESSAGE` is used.

## Docker-only setup

1. Create env file:
   ```bash
   cp .env.example .env
   ```
2. Fill `.env` with Instagram credentials.
3. Put your Excel file at `./data/users.xlsx` (or update `EXCEL_FILE_PATH`).
4. Start infrastructure + worker:
   ```bash
   docker compose up --build -d worker
   ```
   This starts `redis`, `postgres`, runs `migrate`, then runs `worker`.
5. Queue jobs from Excel when ready:
   ```bash
   docker compose run --rm ingest
   ```
6. Check logs:
   ```bash
   docker compose logs -f worker
   ```

To stop everything:
```bash
docker compose down
```

## Delay and safety settings

- `MIN_DELAY_MS=20000`
- `MAX_DELAY_MS=60000`
- `MAX_MESSAGES_PER_DAY=50`

The worker enforces randomized waiting before each message send to reduce bot-like behavior.

## Compose services

- `redis`: BullMQ backend
- `postgres`: message status storage
- `migrate`: one-shot DB migration before worker/ingest
- `worker`: Playwright automation consumer (long-running)
- `ingest`: one-shot Excel -> queue producer (manual run)

## Notes

- Instagram UI changes often; selectors may need periodic updates.
- If Instagram challenge/captcha appears, resolve it manually and rerun worker.
- Keep account warm-up conservative: low daily limits for new accounts.
