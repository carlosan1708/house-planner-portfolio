import { expect, test } from "@playwright/test";

test("visitor landing renders the public entry point", async ({ page }) => {
  await page.goto("/?lang=en");
  await expect(page).toHaveTitle(/House Planner/);
  await expect(page.locator("body")).toContainText("House Planner");
  await expect(page.getByRole("button", { name: /demo/i }).first()).toBeVisible();
});

test("synthetic demo opens its dashboard", async ({ page }) => {
  await page.goto("/?mode=demo&lang=en");
  await expect(page.getByText("Demo with fictional data")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Explore House Planner" })).toBeVisible();
});

test("demo budget exposes its editable synthetic rows", async ({ page }) => {
  await page.goto("/?mode=demo&lang=en");
  await page.getByRole("navigation", { name: "Project sections" }).getByRole("button", { name: /Budget/ }).click();
  await expect(page.getByRole("heading", { name: "Budget dashboard" })).toBeVisible();
  await page.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(page.getByRole("spinbutton", { name: "Concrete and reinforcement Paid", exact: true })).toBeVisible();
});

test("demo puts registered purchases in Inventory and leaves receipts in Expenses", async ({ page }) => {
  await page.goto("/?mode=demo&lang=en");
  const navigation = page.getByRole("navigation", { name: "Project sections" });
  await navigation.getByRole("button", { name: /Inventory/ }).click();
  await expect(page.getByRole("heading", { name: "Kitchen faucet" })).toBeVisible();
  await page.locator(".purchase-cover").click();
  await expect(page.getByRole("dialog", { name: "Kitchen faucet" })).toBeVisible();
  await page.getByRole("button", { name: "Close purchase" }).click();
  await navigation.getByRole("button", { name: /Expenses/ }).click();
  await expect(page.locator(".expense-tabs").getByRole("button", { name: /Products/ })).toHaveCount(0);
  const receipt = page.locator(".document-card").filter({ hasText: "Faucet invoice" });
  await expect(receipt).toBeVisible();
  await receipt.getByRole("link", { name: "Purchase · Kitchen faucet" }).click();
  await expect(page).toHaveURL(/\/inventory\?expenseRecord=demo-purchase/);
  await expect(page.getByRole("heading", { name: "Kitchen faucet" })).toBeVisible();
});

test("shows both spending figures in the demo overview and budget", async ({ page }) => {
  await page.goto("/?mode=demo&lang=en");
  const overview = page.getByRole("button", { name: /Total actual spending.*Spending within the objective/ });
  await expect(overview).toBeVisible();
  await page.getByRole("navigation", { name: "Project sections" }).getByRole("button", { name: /Budget/ }).click();
  await expect(page.getByRole("button", { name: "Add expense" })).toHaveCount(0);
  const spending = page.getByRole("article", { name: "Spending by category" });
  await expect(spending.getByRole("button", { name: /^Total actual spending/ })).toContainText("$6,200");
  const within = spending.getByRole("button", { name: /^Spending within the objective/ });
  await expect(within).toContainText("$6,200");
  await within.click();
  await expect(within).toHaveAttribute("aria-pressed", "true");
});
