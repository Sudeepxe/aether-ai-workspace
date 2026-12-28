import { expect, test, type Page } from "@playwright/test";

// The AUTH rate limit is per client address (10 requests/60s, §7.5), and
// this spec signs in three times. The API believes this header from
// loopback only (uvicorn's default), so the spec gets a bucket of its own.
test.use({ extraHTTPHeaders: { "X-Forwarded-For": "192.0.2.10" } });

const password = "s3cret-e2e!!";

async function register(page: Page, name: string): Promise<string> {
  const email = `e2e-${name}-${Date.now()}@example.com`;
  await page.getByRole("button", { name: /need an account\?/i }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByText("Say hello to start the conversation.")).toBeVisible({
    timeout: 15_000,
  });
  return email;
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel("Message").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(text)).toBeVisible({ timeout: 10_000 });
  // The streamed reply and the saved message overlap for a moment, so wait
  // for exactly one.
  await expect(page.getByText("I don't have information about that")).toHaveCount(1, {
    timeout: 10_000,
  });
}

/** Runs against the Vite dev server, so React's StrictMode is on: the setup
 * where two workspaces used to be created and a reload could show the
 * empty one. */
test("two people can take turns in one browser, and each finds their own history", async ({
  page,
}) => {
  await page.goto("/login");
  const alice = await register(page, "alice");
  await send(page, "a question from alice");
  await page.getByRole("button", { name: "Sign out" }).click();

  await register(page, "bob");
  await expect(page.getByText("a question from alice")).toHaveCount(0);
  await send(page, "a question from bob");
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.getByLabel("Email").fill(alice);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("a question from alice")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("a question from bob")).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("a question from alice")).toBeVisible({ timeout: 15_000 });
});
