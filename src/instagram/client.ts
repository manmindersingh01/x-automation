import fs from "node:fs";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { BrowserContext, Locator, Page, chromium } from "playwright";
import { env } from "../config/env";
import { SendMessageResult } from "../types/job";

export class InstagramClient {
  private context?: BrowserContext;
  private page?: Page;

  async init(): Promise<void> {
    const userDataDir = path.resolve(env.sessionDir);
    fs.mkdirSync(userDataDir, { recursive: true });

    this.context = await chromium.launchPersistentContext(userDataDir, {
      headless: env.playwrightHeadless,
      viewport: { width: 1280, height: 720 },
      locale: "en-US",
    });

    this.page = this.context.pages()[0] ?? await this.context.newPage();
    await this.ensureLoggedIn();
  }

  async close(): Promise<void> {
    await this.context?.close();
  }

  /* ─── login flow ───────────────────────────────────────────── */

  private async ensureLoggedIn(): Promise<void> {
    const page = this.requirePage();

    await page.goto("https://www.instagram.com/", {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(3_000);
    await this.dismissCookieBanner(page);

    if (await this.isAuthenticated(page)) {
      console.log("Already logged in to Instagram.");
      await this.dismissOptionalPrompts(page);
      return;
    }

    console.log("Not logged in. Starting login flow...");
    await page.goto("https://www.instagram.com/accounts/login/", {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(3_000);
    await this.dismissCookieBanner(page);

    await this.waitForLoginSurface(page, 15_000);

    if (await this.hasOneTapLogin(page)) {
      console.log("One-tap login screen detected.");
      await this.handleOneTapLogin(page);
    } else if (await this.hasCredentialLoginForm(page)) {
      console.log("Standard login form detected.");
      await this.fillAndSubmitCredentials(page);
    } else {
      await page.waitForTimeout(5_000);
      if (await this.hasOneTapLogin(page)) {
        await this.handleOneTapLogin(page);
      } else if (await this.hasCredentialLoginForm(page)) {
        await this.fillAndSubmitCredentials(page);
      } else {
        await this.captureLoginDebug(page, "unknown-login-surface");
        throw new Error("Could not detect Instagram login surface. Check logs/ for screenshots.");
      }
    }

    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.waitForTimeout(3_000);

    await this.handleOtpIfPrompted(page);

    if (page.url().includes("/challenge/")) {
      await this.captureLoginDebug(page, "challenge-detected");
      throw new Error(
        "Instagram challenge/checkpoint detected. " +
        "Log in manually in a regular browser to resolve it, then re-run."
      );
    }

    await this.dismissOptionalPrompts(page);
    await page.waitForTimeout(2_000);

    await page.goto("https://www.instagram.com/", {
      waitUntil: "domcontentloaded",
    });
    await page.waitForTimeout(3_000);

    if (!(await this.isAuthenticated(page))) {
      await this.captureLoginDebug(page, "login-verification-failed");
      throw new Error("Login did not complete successfully. Check logs/ for screenshots.");
    }

    console.log("Successfully logged in to Instagram.");
  }

  private async waitForLoginSurface(page: Page, timeoutMs: number): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await this.hasOneTapLogin(page)) return;
      if (await this.hasCredentialLoginForm(page)) return;
      if ((await this.findOtpInput(page).count()) > 0) return;
      if (page.url().includes("/challenge/")) return;
      await page.waitForTimeout(1_000);
    }
  }

  private async hasOneTapLogin(page: Page): Promise<boolean> {
    const continueButton = page
      .locator(
        [
          "button:has-text('Continue')",
          "div[role='button']:has-text('Continue')",
        ].join(",")
      )
      .first();

    // One-tap = "Continue" button present AND no username/password form
    return (
      (await continueButton.count()) > 0 &&
      !(await this.hasCredentialLoginForm(page))
    );
  }

  private async handleOneTapLogin(page: Page): Promise<void> {
    const continueButton = page
      .locator(
        [
          "button:has-text('Continue')",
          "div[role='button']:has-text('Continue')",
        ].join(",")
      )
      .first();

    console.log("Clicking Continue on one-tap login...");
    await continueButton.click();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.waitForTimeout(3_000);

    const passwordInput = page
      .locator(["input[name='password']", "input[type='password']"].join(","))
      .first();

    if ((await passwordInput.count()) > 0) {
      console.log("Password re-entry required after one-tap.");
      await passwordInput.fill(env.instagramPassword);
      await page.waitForTimeout(300);

      const submitButton = page
        .locator(
          [
            "button:has-text('Log in')",
            "button:has-text('Log In')",
            "button[type='submit']",
          ].join(",")
        )
        .first();

      if ((await submitButton.count()) > 0) {
        await submitButton.click();
      } else {
        await passwordInput.press("Enter");
      }
    }
  }

  private async fillAndSubmitCredentials(page: Page): Promise<void> {
    const usernameInput = page
      .locator(
        [
          "input[name='username']",
          "input[name='email']",
          "input[autocomplete*='username']",
        ].join(",")
      )
      .first();

    const passwordInput = page
      .locator(["input[name='password']", "input[type='password']"].join(","))
      .first();

    await usernameInput.fill(env.instagramUsername);
    await page.waitForTimeout(300);
    await passwordInput.fill(env.instagramPassword);
    await page.waitForTimeout(300);

    const loginButton = page
      .locator(
        [
          "button:has-text('Log in')",
          "button:has-text('Log In')",
          "div[role='button']:has-text('Log in')",
          "button[type='submit']:visible",
        ].join(",")
      )
      .first();

    if ((await loginButton.count()) > 0) {
      await loginButton.click();
    } else {
      await passwordInput.press("Enter");
    }
  }

  /* ─── OTP ──────────────────────────────────────────────────── */

  private async handleOtpIfPrompted(page: Page): Promise<void> {
    const otpDetected = await this.waitForOtpPrompt(page, 10_000);
    if (!otpDetected) return;

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const otpInput = this.findOtpInput(page);
      if ((await otpInput.count()) === 0) return;

      console.log("Instagram requested a verification code (OTP).");
      const code = await this.prompt("Enter the OTP from Instagram: ");
      if (!code.trim()) {
        throw new Error("OTP was empty. Login aborted.");
      }

      await otpInput.fill(code.trim());

      const submitButton = page
        .locator(
          [
            "button:has-text('Confirm')",
            "button:has-text('Next')",
            "button:has-text('Submit')",
            "button:has-text('Continue')",
            "button[type='submit']",
          ].join(",")
        )
        .first();

      if ((await submitButton.count()) > 0) {
        await submitButton.click();
      } else {
        await otpInput.press("Enter");
      }

      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(3_000);

      if ((await this.findOtpInput(page).count()) === 0) return;

      console.log(`OTP was not accepted. Attempts left: ${maxAttempts - attempt}`);
    }

    throw new Error("OTP verification failed after multiple attempts.");
  }

  private async waitForOtpPrompt(page: Page, timeoutMs: number): Promise<boolean> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if ((await this.findOtpInput(page).count()) > 0) return true;
      if (await this.isAuthenticated(page)) return false;
      await page.waitForTimeout(1_000);
    }
    return (await this.findOtpInput(page).count()) > 0;
  }

  private findOtpInput(page: Page): Locator {
    return page
      .locator(
        [
          "input[name='verificationCode']",
          "input[name='security_code']",
          "input[name='code']",
          "input[autocomplete='one-time-code']",
          "input[inputmode='numeric'][maxlength='6']",
          "input[inputmode='numeric'][maxlength='8']",
          "input[aria-label*='code' i]",
        ].join(",")
      )
      .first();
  }

  /* ─── send message ─────────────────────────────────────────── */

  async sendMessage(username: string, message: string): Promise<SendMessageResult> {
    const page = this.requirePage();

    try {
      await page.goto(`https://www.instagram.com/${username}/`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForTimeout(2_500);

      await this.dismissProfileLoginModal(page);

      if (!(await this.isAuthenticatedOnProfilePage(page))) {
        return {
          status: "failed",
          error: "Instagram session expired. Please restart the worker.",
        };
      }

      if (await this.isNotFoundPage(page)) {
        return { status: "user_not_found", error: "User profile not found." };
      }

      const messageButton = this.findMessageAction(page);
      if ((await messageButton.count()) === 0) {
        return { status: "dm_disabled", error: "Message button not available on profile." };
      }

      await messageButton.click();
      await page.waitForTimeout(2_500);

      if (await this.isDmBlocked(page)) {
        return { status: "dm_disabled", error: "DM is disabled or restricted for this user." };
      }

      const textbox = page.locator("div[role='textbox']").last();
      await textbox.click();
      await textbox.fill(message);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1_500);

      return { status: "sent" };
    } catch (error) {
      return {
        status: "failed",
        error: error instanceof Error ? error.message : "Unknown Playwright error",
      };
    }
  }

  /* ─── authentication checks ────────────────────────────────── */

  private async isAuthenticated(page: Page): Promise<boolean> {
    const selectors = [
      "svg[aria-label='Home']",
      "a[href='/direct/inbox/']",
      "svg[aria-label='Search']",
      "svg[aria-label='New post']",
      "a[href='/explore/']",
    ];

    for (const selector of selectors) {
      if ((await page.locator(selector).count()) > 0) return true;
    }

    return false;
  }

  private async isAuthenticatedOnProfilePage(page: Page): Promise<boolean> {
    if (await this.isAuthenticated(page)) return true;
    if (page.url().includes("/accounts/login")) return false;

    const topLoginButton = page
      .locator("header button:has-text('Log in'), header a:has-text('Log in')")
      .first();
    if ((await topLoginButton.count()) > 0) return false;

    return true;
  }

  /* ─── UI helpers ───────────────────────────────────────────── */

  private async dismissProfileLoginModal(page: Page): Promise<void> {
    const closeButton = page
      .locator(
        [
          "div[role='dialog'] button:has(svg[aria-label='Close'])",
          "div[role='dialog'] [aria-label='Close']",
        ].join(",")
      )
      .first();

    if ((await closeButton.count()) > 0) {
      await closeButton.click().catch(() => undefined);
      await page.waitForTimeout(500);
    }
  }

  private async dismissCookieBanner(page: Page): Promise<void> {
    const cookieButton = page
      .locator(
        [
          "button:has-text('Allow all cookies')",
          "button:has-text('Allow essential and optional cookies')",
          "button:has-text('Accept All')",
          "button:has-text('Accept')",
        ].join(",")
      )
      .first();

    if ((await cookieButton.count()) > 0) {
      await cookieButton.click().catch(() => undefined);
      await page.waitForTimeout(500);
    }
  }

  private async dismissOptionalPrompts(page: Page): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      const notNowButton = page.getByRole("button", { name: /not now/i }).first();
      if ((await notNowButton.count()) > 0) {
        await notNowButton.click().catch(() => undefined);
        await page.waitForTimeout(1_500);
      } else {
        break;
      }
    }
  }

  private async hasCredentialLoginForm(page: Page): Promise<boolean> {
    const usernameInput = page.locator(
      [
        "input[name='username']",
        "input[name='email']",
        "input[autocomplete*='username']",
      ].join(",")
    );
    const passwordInput = page.locator(
      ["input[name='password']", "input[type='password']"].join(",")
    );
    return (await usernameInput.count()) > 0 && (await passwordInput.count()) > 0;
  }

  private async isNotFoundPage(page: Page): Promise<boolean> {
    const notFoundText = page.getByText("Sorry, this page isn't available.");
    return (await notFoundText.count()) > 0;
  }

  private async isDmBlocked(page: Page): Promise<boolean> {
    const blockedSignals = [
      "You can't message this account",
      "You can only send messages to people who follow you",
    ];
    for (const signal of blockedSignals) {
      if ((await page.getByText(signal, { exact: false }).count()) > 0) return true;
    }
    return false;
  }

  private findMessageAction(page: Page): Locator {
    // Target only the "Message" button on the profile header area.
    // Avoid matching the sidebar "Messages" nav link.
    return page
      .locator("main")
      .locator(
        [
          "button:has-text('Message')",
          "div[role='button']:has-text('Message')",
        ].join(",")
      )
      .first();
  }

  /* ─── debugging ────────────────────────────────────────────── */

  private async captureLoginDebug(page: Page, tag: string): Promise<void> {
    const logsDir = path.resolve("./logs");
    fs.mkdirSync(logsDir, { recursive: true });

    const stamp = Date.now();
    const htmlPath = path.join(logsDir, `${tag}-${stamp}.html`);
    const pngPath = path.join(logsDir, `${tag}-${stamp}.png`);

    await fs.promises.writeFile(htmlPath, await page.content(), "utf8");
    await page.screenshot({ path: pngPath, fullPage: true }).catch(() => undefined);

    console.log(`Debug HTML: ${htmlPath}`);
    console.log(`Debug screenshot: ${pngPath}`);
  }

  private async prompt(message: string): Promise<string> {
    if (!input.isTTY) {
      throw new Error("Interactive OTP prompt requires a TTY terminal.");
    }

    const rl = createInterface({ input, output });
    try {
      return await rl.question(message);
    } finally {
      rl.close();
    }
  }

  private requirePage(): Page {
    if (!this.page) {
      throw new Error("Instagram client not initialized. Call init() first.");
    }
    return this.page;
  }
}
