import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type APIRequestContext, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { signInAsE2eSuperAdmin } from "./helpers/admin-auth";

const adminPath = "/api/admin/registration";
const submitPath = "/api/public/registration/applications";
const responsiveWidths = [340, 390, 768, 1440];
const referencePattern = /^EL-[A-F0-9]{16}$/;
const guardianEmail = "synthetic-registration@example.test";
const sqlTag = "@registration-sql";
const paginationApplications = 22;
const mailRoot = path.resolve(process.cwd(), "../../artifacts/e2e/mail");
const alertRecipients = ["registration-alert-club@example.test", "registration-alert-reviewer@example.test", "registration-alert-ops@example.test"];
const seasonYear = (retry: number) => new Date().getUTCFullYear() + 1 + retry;
const seasonTitle = (year: number) => "E2E Registration Season " + year;

const test = base.extend<{ family: BrowserContext }>({
  family: async ({ browser, baseURL }, provide) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    await provide(context);
    await context.close();
  }
});

test.afterEach("close a test season if the browser journey failed", async ({ page }, testInfo) => {
  if (!testInfo.tags.includes(sqlTag) || testInfo.status === testInfo.expectedStatus) return;
  // Hooks have their own timeout even if the preceding browser action exhausted
  // the test budget. Only close the exact synthetic season created by this test.
  test.setTimeout(30_000);
  const response = await page.request.get(adminPath + "/seasons", { timeout: 8_000 });
  if (response.status() === 401 || response.status() === 403) return;
  expect(response.ok()).toBe(true);
  const year = seasonYear(testInfo.retry);
  const { seasons } = await response.json() as { seasons: { year: number; title: string; revision: string; isOpen: boolean }[] };
  const season = seasons.find(item => item.year === year && item.title === seasonTitle(year));
  if (!season?.isOpen) return;
  const closed = await page.request.put(adminPath + "/opening", {
    timeout: 8_000, data: { year, revision: season.revision, open: false, launchChecksApproved: false }
  });
  expect(closed.ok(), await closed.text()).toBe(true);
});

async function checkLayout(page: Page, active: Locator, widths = responsiveWidths) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await expect(active).toBeVisible();
    await expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ), { message: "No horizontal document overflow at " + width + "px" }).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

async function checkA11y(page: Page, target: string) {
  const scan = await new AxeBuilder({ page }).include(target).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(scan.violations.filter(result => result.impact === "serious" || result.impact === "critical")).toEqual([]);
}

async function loadSeason(request: APIRequestContext, year: number) {
  const response = await request.get(adminPath + "/seasons");
  expect(response.ok()).toBe(true);
  const overview = await response.json() as { seasons: { year: number; revision: string; isOpen: boolean; endDate: string | null }[] };
  return overview.seasons.find(season => season.year === year);
}

async function saveReview(page: Page) {
  const saved = page.waitForResponse(response => response.url().endsWith(adminPath + "/review") && response.request().method() === "PUT");
  await page.getByRole("button", { name: "Save review" }).click();
  const response = await saved;
  expect(response.ok(), await response.text()).toBe(true);
  await expect(page.getByText("Review saved. No email was sent.", { exact: true })).toBeVisible();
}

async function choosePath(page: Page, path: "apply" | "returning") {
  const choices = page.locator('a[href="#registration-paths"]:visible');
  if (await choices.count()) await choices.first().click();
  const title = path === "apply" ? "Apply for a spot" : "Returning athlete? Check in";
  const link = page.getByRole("link", { name: title, exact: true });
  await link.focus();
  await link.press("Enter");
  await expect(page).toHaveURL(new RegExp("#" + path + "$"));
  const active = page.locator("#" + path);
  await expect(active.getByRole("heading", { name: path === "apply" ? "Who’s your athlete?" : title, exact: true })).toBeFocused();
  await expect(page.locator(path === "apply" ? "#returning" : "#apply")).toBeHidden();
  return active;
}

async function fillReturning(form: Locator, firstName: string, email = guardianEmail) {
  await form.getByLabel("Parent or guardian email").fill(email);
  await form.getByLabel("Athlete’s first name").fill(firstName);
}

async function applicationAlerts(existingFiles: Set<string>) {
  const files = await readdir(mailRoot).catch(() => []);
  const messages = await Promise.all(files
    .filter(file => file.endsWith(".txt") && !existingFiles.has(file))
    .map(file => readFile(path.join(mailRoot, file), "utf8").catch(() => null)));
  return messages.filter((message): message is string => message !== null &&
    /^Subject: New El1te registration application\r?$/m.test(message));
}

test("families and staff can complete both registration paths through the browser", { tag: sqlTag }, async ({ page, family }, testInfo) => {
  test.setTimeout(230_000);
  page.setDefaultTimeout(15_000);
  family.setDefaultTimeout(15_000);
  const currentYear = new Date().getUTCFullYear();
  const year = seasonYear(testInfo.retry);
  const openingDate = String(currentYear - 1) + "-01-01";
  const futureOpening = String(year) + "-01-01";
  const firstPracticeDate = String(currentYear) + "-12-15";
  const eligibleBirthDate = String(currentYear - 7) + "-12-15";
  const title = seasonTitle(year);
  const publicPage = await family.newPage();
  const stalePage = await family.newPage();
  const submissionRequests: unknown[] = [];
  const existingMail = new Set(await readdir(mailRoot).catch(() => []));

  await family.addInitScript(() => {
    let copied = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => {
        if (copied) throw new Error("Synthetic clipboard denial");
        document.documentElement.dataset.testClipboard = value;
        copied = true;
      }
    } });
  });

  await test.step("registration rehearsal", async () => {
    await test.step("staff create, validate and open a season without API shortcuts", async () => {
      await signInAsE2eSuperAdmin(page);
      await page.goto("/admin/registration");
      await page.getByRole("button", { name: "Season Settings", exact: true }).click();
      await page.getByLabel("Season", { exact: true }).selectOption("0");
      for (const [name, value] of [
        ["Season year", String(year)],
        ["Season title", title],
        ["Opening date (Eastern)", futureOpening],
        ["First practice date (Eastern)", ""],
        ["Season end date (Eastern)", futureOpening],
        ["Practice location", "Test track"],
        ["Practice schedule (shown to families)", "Saturday mornings"],
        ["Tuition", "No tuition for this test"],
        ["Expected reply window (shown to families)", "Within one week."],
        ["Designated club paperwork inbox (staff only)", "forms@example.test"],
        ["Post-offer paperwork instructions (staff only)", "Explain paperwork when contacting families after an offer."],
        ["Review owner", "Test reviewer"],
        ["Retention owner", "Test owner"]
      ]) await page.getByLabel(name, { exact: true }).fill(value);

      const save = page.getByRole("button", { name: "Save season details" });
      await checkLayout(page, save);
      await checkA11y(page, "main");
      await save.click();
      const badEndDate = page.getByLabel("Season end date (Eastern)", { exact: true });
      await expect(badEndDate).toHaveAttribute("aria-invalid", "true");
      await expect(badEndDate).toHaveAccessibleDescription(/season end must follow opening/i);
      await badEndDate.fill("");
      await save.click();
      await expect(page.getByLabel("Season", { exact: true })).toHaveValue(String(year));
      await expect(page.getByText("TBD", { exact: true })).toBeVisible();
      expect((await loadSeason(page.request, year))?.endDate).toBeNull();

      await publicPage.goto("/registration");
      await expect(publicPage.locator('[data-registration-hub="true"]')).toBeVisible();
      await expect(publicPage.getByRole("heading", { name: "On your marks." })).toBeVisible();
      await publicPage.getByText("How to prepare", { exact: true }).click();
      await expect(publicPage.getByText(/Send paperwork only after an offer/)).toBeVisible();
      await expect(publicPage.getByRole("link", { name: "Apply for a spot", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Open intake", exact: true })).toBeDisabled();
      await page.getByLabel("Opening date (Eastern)", { exact: true }).fill(openingDate);
      const updated = page.waitForResponse(response => response.url().endsWith(adminPath + "/season") && response.request().method() === "PUT");
      await save.click();
      expect((await updated).ok()).toBe(true);
      await expect(save).toBeEnabled();
      await publicPage.reload();
      await expect(publicPage.getByRole("heading", { name: "Applications are currently closed" })).toBeVisible();
      await expect(publicPage.getByText(/planned opening:/i)).toHaveCount(0);
      await expect(publicPage.getByRole("link", { name: "Apply for a spot", exact: true })).toHaveCount(0);
      expect((await publicPage.request.post(adminPath + "/queue", { data: { year, kind: "Application" } })).status()).toBe(401);

      const open = page.getByRole("button", { name: "Open intake", exact: true });
      await expect(open).toBeDisabled();
      await expect(page.getByText(/first practice date/i).filter({ hasText: /before opening|to open/ }).first()).toBeVisible();
      await page.getByLabel("First practice date (Eastern)", { exact: true }).fill(firstPracticeDate);
      const practiceSaved = page.waitForResponse(response => response.url().endsWith(adminPath + "/season") && response.request().method() === "PUT");
      await save.click();
      expect((await practiceSaved).ok()).toBe(true);
      await expect(save).toBeEnabled();
      await page.getByRole("checkbox", { name: /club approved season details/i }).check();
      await open.click();
      await expect(page.getByRole("button", { name: "Close intake", exact: true })).toBeVisible();
      await expect(save).toBeDisabled();
      expect((await loadSeason(page.request, year))?.isOpen).toBe(true);
      for (const applicationVersion of [undefined, 2]) {
        const obsolete = await publicPage.request.post(submitPath, { data: {
          seasonYear: year, requestKey: crypto.randomUUID(), kind: "Application", channel: "direct", applicationVersion
        } });
        expect(obsolete.status()).toBe(409);
        expect(await obsolete.json()).toMatchObject({ code: "form_outdated" });
      }
    });

    let payload: Record<string, unknown> | undefined;
    let appReference = "";
    await test.step("families can switch paths, recover from validation and retry the exact save", async () => {
      await publicPage.goto("/registration?src=instagram");
      await expect(publicPage.locator('[data-registration-hub="true"]')).toBeVisible();
      await expect(publicPage.getByRole("heading", { name: "Find your starting lane" })).toBeVisible();
      await expect(publicPage.getByRole("heading", { name: "Applications are open" })).toBeVisible();
      expect(await publicPage.content()).not.toContain(firstPracticeDate);
      await expect(publicPage.getByText("Ages 7–18", { exact: true }).first()).toBeVisible();
      await expect(publicPage.locator("#apply")).toBeHidden();
      await expect(publicPage.locator("#returning")).toBeHidden();
      await checkLayout(publicPage, publicPage.getByRole("link", { name: "Apply for a spot", exact: true }));
      await checkA11y(publicPage, "main");
      const application = await choosePath(publicPage, "apply");
      const form = application.locator("form");
      const next = form.getByRole("button", { name: "Continue", exact: true });
      await form.getByLabel("Athlete’s legal first name").fill("Jordan");

      const returning = await choosePath(publicPage, "returning");
      await returning.getByLabel("Parent or guardian email").fill(guardianEmail);
      await publicPage.goBack();
      await expect(publicPage.getByRole("link", { name: "Apply for a spot", exact: true })).toBeVisible();
      await publicPage.goBack();
      await expect(publicPage).toHaveURL(/#apply$/);
      await expect(form.getByLabel("Athlete’s legal first name")).toHaveValue("Jordan");
      await expect(returning).toBeHidden();

      await form.getByLabel("Athlete’s legal last name").fill("SyntheticSurname");
      await form.getByLabel("Current school grade").selectOption("6");
      await form.getByRole("textbox", { name: "School district", exact: true }).fill("Synthetic School District");
      await form.getByLabel("Gender", { exact: true }).selectOption("Female");
      const dob = form.getByLabel("Date of birth", { exact: true });
      await dob.fill("2099-01-01");
      await next.click();
      await expect(dob).toHaveAttribute("aria-invalid", "true");
      await expect(dob).toBeFocused();
      await dob.fill(eligibleBirthDate);
      await next.click();
      await form.getByLabel("Parent or guardian name").fill("Synthetic Guardian");
      await form.getByLabel("Parent or guardian email").fill(guardianEmail);
      const phone = form.getByLabel("Parent or guardian phone", { exact: true });
      await phone.fill("123");
      await next.click();
      await expect(phone).toBeFocused();
      await expect(phone).toHaveAttribute("aria-invalid", "true");
      await expect(phone).toHaveAccessibleDescription(/phone|digits/i);
      await phone.fill("412-555-0101");
      await next.click();
      await form.getByLabel("Street address", { exact: true }).fill("123 Synthetic Test Lane");
      await form.getByLabel("City", { exact: true }).fill("Synthetic City");
      await expect(form.getByLabel("State", { exact: true })).toHaveValue("PA");
      await form.getByLabel("ZIP code", { exact: true }).fill("15201");
      await next.click();
      await form.getByLabel("Emergency contact name", { exact: true }).fill("Synthetic Emergency Contact");
      await form.getByLabel("Emergency contact phone", { exact: true }).fill("412-555-0102");
      await form.getByLabel("Relationship to athlete", { exact: true }).fill("Family friend");
      await next.click();
      await expect(form.getByLabel("Age group", { exact: true })).toHaveCount(0);
      await expect(form.getByLabel("Can your athlete attend practices?")).toHaveCount(0);
      await expect(form.getByLabel("Last meet month and year")).toHaveCount(0);
      await form.getByLabel("Previously trained or competed with another track club?").selectOption("Yes");
      await form.getByLabel("Current or most recent club").fill("Synthetic Track");
      const aau = form.getByRole("checkbox", { name: "AAU", exact: true });
      const usatf = form.getByRole("checkbox", { name: "USATF", exact: true });
      const unsure = form.getByRole("checkbox", { name: "Not sure", exact: true });
      await aau.check();
      await usatf.check();
      const lastMeet = form.getByLabel("Last meet month and year", { exact: true });
      await next.click();
      await expect(lastMeet).toBeFocused();
      await expect(lastMeet).toHaveAccessibleDescription(/enter the last meet month and year/i);
      await lastMeet.fill("2022-09");
      await unsure.check();
      await expect(aau).not.toBeChecked();
      await expect(usatf).not.toBeChecked();
      await unsure.uncheck();
      await aau.check();
      await usatf.check();
      await checkLayout(publicPage, form);
      await checkA11y(publicPage, "#apply");
      await next.click();
      await expect(publicPage).toHaveURL(/#apply\/review$/);
      const submit = form.getByRole("button", { name: "Submit application", exact: true });

      // Commit the first attempt normally, but drop its response to simulate a
      // network failure after the SQL save. Only the identical retry may succeed.
      let forwardedStatus = 0;
      let loseFirstReceipt = true;
      await publicPage.route("**" + submitPath, async route => {
        submissionRequests.push(route.request().postDataJSON());
        if (!loseFirstReceipt) return route.continue();
        loseFirstReceipt = false;
        const persisted = await route.fetch();
        forwardedStatus = persisted.status();
        await route.abort("failed");
      });
      await submit.evaluate(button => {
        // Fire both clicks before React has time to dismiss the first one.
        const submitButton = button as HTMLButtonElement;
        submitButton.click();
        submitButton.click();
      });
      const retry = form.getByRole("button", { name: "Retry submission" });
      await expect(retry).toBeVisible();
      expect(forwardedStatus).toBe(201);
      expect(submissionRequests).toHaveLength(1);
      await expect(form.getByRole("button", { name: "Edit guardian", exact: true })).toBeDisabled();
      await retry.click();
      await expect(application.getByRole("heading", { name: "Application received" })).toBeVisible();
      expect(submissionRequests).toHaveLength(2);
      expect(submissionRequests[0]).toEqual(submissionRequests[1]);
      payload = submissionRequests[0] as Record<string, unknown>;
      expect(payload).toMatchObject({ applicationVersion: 3, athleteLastName: "SyntheticSurname", dateOfBirth: eligibleBirthDate,
        schoolDistrict: "Synthetic School District", gender: "Female", state: "PA", lastMeetMonth: "2022-09" });
      expect(payload).not.toHaveProperty("availability");
      expect(payload).not.toHaveProperty("schoolDistrictOther");
      expect(payload).not.toHaveProperty("ageGroup");
      appReference = await application.getByText(referencePattern).innerText();
      expect(appReference).toMatch(referencePattern);
      expect(publicPage.url()).not.toContain(appReference);
      expect(publicPage.url()).not.toContain(guardianEmail);
      const whatNext = application.locator("section").filter({ has: publicPage.getByRole("heading", { name: "What happens next", exact: true }) });
      await expect(whatNext.locator("p")).toHaveText(["The club will follow up with a text, phone call or email."]);
      await expect(application.getByText("This does not reserve a spot.", { exact: true })).toBeVisible();
      await expect(application.getByText("SyntheticSurname", { exact: true })).toHaveCount(0);
      await expect(application.getByText("Synthetic Emergency Contact", { exact: true })).toHaveCount(0);
      await application.getByRole("button", { name: "Copy reference" }).click();
      await expect(application.getByText("Reference copied.", { exact: true })).toBeVisible();
      await expect(publicPage.locator("html")).toHaveAttribute("data-test-clipboard", appReference);
      await checkLayout(publicPage, application.getByRole("heading", { name: "Application received" }));
      await application.getByRole("button", { name: "Apply for another athlete" }).click();
      await expect(form.getByLabel("Athlete’s legal first name")).toBeFocused();

      await choosePath(publicPage, "returning");
      await expect(returning.getByLabel("Parent or guardian email")).toHaveValue(guardianEmail);
      await expect(returning.getByLabel("Parent or guardian name")).toHaveCount(0);
      await expect(returning.getByLabel("Date of birth", { exact: true })).toHaveCount(0);
      await fillReturning(returning, "Morgan");
      await checkLayout(publicPage, returning.locator("form"));
      await checkA11y(publicPage, "#returning");
      await returning.getByRole("button", { name: "Submit check-in" }).click();
      await expect(returning.getByRole("heading", { name: "Check-in received" })).toBeVisible();
      await expect(returning.getByText("Returning athletes don’t need to send paperwork.", { exact: true })).toBeVisible();
      await expect(returning.getByText(/no automatic confirmation email is sent/i)).toBeVisible();
      expect(await returning.getByText(referencePattern).innerText()).toMatch(referencePattern);
      await returning.getByRole("button", { name: "Copy reference" }).click();
      await expect(returning.getByText("Copy the reference above manually.", { exact: true })).toBeVisible();
      expect(await publicPage.evaluate(() => window.getSelection()?.toString())).toMatch(referencePattern);
      await publicPage.unroute("**" + submitPath);

      // The original save, exact retry and returning check-in above must produce
      // one staff alert per mailbox, before any pagination fixtures are submitted.
      await expect.poll(() => applicationAlerts(existingMail), { timeout: 25_000 }).toHaveLength(alertRecipients.length);

      // Direct links should choose the right visible form after hydration.
      await stalePage.goto("/registration#returning");
      await expect(stalePage.locator("#returning form")).toBeVisible();
      await expect(stalePage.locator("#apply")).toBeHidden();
      await fillReturning(stalePage.locator("#returning"), "AfterClosure", "closed-form@example.test");

      // Seed just enough synthetic rows for the staff pagination scenario.
      const records = Array.from({ length: paginationApplications }, (_, i) => ({
        ...payload,
        requestKey: crypto.randomUUID(),
        guardianEmail: "page-test-" + i + "@example.test",
        athleteFirstName: "PageTest" + String(i).padStart(2, "0"),
        priorClub: "No",
        clubName: null,
        affiliations: []
      }));
      for (let start = 0; start < records.length; start += 5) {
        const responses = await Promise.all(records.slice(start, start + 5).map(data => publicPage.request.post(submitPath, { data })));
        expect(responses.map(response => response.status())).toEqual(responses.map(() => 201));
      }
    });

    await test.step("staff can navigate errors, filters, pages and both review flows", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole("navigation", { name: "Admin navigation" })).toHaveCount(0);
      const menu = page.getByRole("button", { name: "Open navigation" });
      await menu.press("Enter");
      await expect(page.getByRole("navigation", { name: "Admin navigation" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("navigation", { name: "Admin navigation" })).toHaveCount(0);
      await expect(menu).toBeFocused();

      await page.route("**" + adminPath + "/queue", route => route.fulfill({ status: 503, json: {
        message: "Synthetic queue outage", referenceId: "ESA-1234567890ABCDEF"
      } }));
      await page.getByRole("button", { name: "Inbox", exact: true }).click();
      await expect(page.getByText(/synthetic queue outage/i)).toBeVisible();
      await expect(page.getByText("ESA-1234567890ABCDEF", { exact: true })).toBeVisible();
      await page.unroute("**" + adminPath + "/queue");
      await page.getByRole("button", { name: "Retry", exact: true }).press("Enter");
      const newestRow = page.getByRole("button", { name: /^Review PageTest\d{2}$/ }).first();
      await expect(newestRow).toContainText("New");
      await expect(page.getByLabel("Status", { exact: true })).toBeHidden();
      const firstRow = await newestRow.boundingBox();
      expect(firstRow!.y + firstRow!.height).toBeLessThan(620);
      await page.getByRole("button", { name: "Filters", exact: true }).click();

      const search = page.getByLabel("Search name, email, or reference");
      const applyFilters = page.getByRole("button", { name: "Apply filters", exact: true });
      const queueHeading = page.getByRole("heading", { name: "New Applications", exact: true });
      await checkLayout(page, queueHeading);
      await checkA11y(page, "main");
      await expect(page.getByRole("link", { name: "Back to dashboard" })).toBeVisible();
      await search.fill("NoSuchAthlete");
      await applyFilters.click();
      await expect(page.getByText(/no matching records/i)).toBeVisible();
      const clearFilters = page.getByRole("button", { name: "Clear filters", exact: true });
      await clearFilters.click();
      await expect(search).toHaveValue("");
      await expect(clearFilters).toBeDisabled();
      await search.fill("PageTest");
      await expect(page.getByLabel("Age group", { exact: true })).toHaveCount(0);
      await page.getByLabel("Status", { exact: true }).selectOption("New");
      await page.getByLabel("Transfer review", { exact: true }).selectOption("NotNeeded");
      await applyFilters.click();
      await expect(page.getByText("Page 1 of 2", { exact: true })).toBeVisible();
      const pagination = page.getByRole("navigation", { name: "Registration queue pages" });
      await pagination.getByRole("button", { name: "Next" }).click();
      await expect(pagination.getByText("Page 2 of 2", { exact: true })).toBeVisible();
      const secondPageRow = page.getByRole("button", { name: /^Review PageTest\d{2}$/ }).last();
      const rowName = await secondPageRow.getAttribute("aria-label");
      expect(rowName).toMatch(/^Review PageTest\d{2}$/);
      await secondPageRow.click();
      await expect(page.getByText("First opened · Needs follow-up", { exact: false })).toBeVisible();
      const headerBack = page.locator(".el1te-staff-shell header").getByRole("button", { name: "Back to queue" });
      await expect(headerBack).toBeVisible();
      await headerBack.click();
      await expect(search).toHaveValue("PageTest");
      await expect(page.getByLabel("Status", { exact: true })).toHaveValue("New");
      await expect(page.getByLabel("Transfer review", { exact: true })).toHaveValue("NotNeeded");
      await expect(pagination.getByText("Page 2 of 2", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: rowName!, exact: true })).toHaveCount(0);
      await expect(queueHeading).toBeFocused();
      const viewedQueue = await page.request.post(adminPath + "/queue", { data: {
        year, kind: "Application", search: rowName!.replace("Review ", ""), bucket: "FollowUp"
      } });
      const viewedId = (await viewedQueue.json()).items[0].id;
      const viewedDetail = await page.request.post(adminPath + "/detail", { data: { id: viewedId } });
      expect((await viewedDetail.json()).history.filter((entry: { firstView?: boolean }) => entry.firstView)).toHaveLength(1);
      await pagination.getByRole("button", { name: "Previous" }).click();
      await expect(pagination.getByText("Page 1 of 2", { exact: true })).toBeVisible();
      await clearFilters.click();
      await search.fill(appReference);
      await applyFilters.click();
      expect(page.url()).not.toContain(appReference);
      const unread = await page.request.post(adminPath + "/queue", { data: { year, kind: "Application", search: appReference, bucket: "New" } });
      const unreadId = (await unread.json()).items[0].id;
      const firstViews = await Promise.all([1, 2].map(() => page.request.put(adminPath + "/first-view", { data: { id: unreadId } })));
      expect(firstViews.map(response => response.ok())).toEqual([true, true]);
      const opened = await page.request.post(adminPath + "/detail", { data: { id: unreadId } });
      const openedRecord = await opened.json();
      expect(openedRecord.status).toBe("FollowUp");
      expect(openedRecord.history.filter((entry: { firstView?: boolean }) => entry.firstView)).toHaveLength(1);
      // Refresh after the separate reviewer requests so row actions use the new revision.
      await applyFilters.click();
      await expect(page.getByRole("button", { name: "Review Jordan", exact: true })).toContainText("Needs follow-up");
      await page.getByRole("button", { name: "Actions for Jordan", exact: true }).click();
      await page.getByRole("button", { name: "Log voicemail", exact: true }).click();
      await expect(page.getByText("Voicemail logged. Still needs follow-up.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Review Jordan", exact: true })).toContainText("Left voicemail");
      await page.getByRole("button", { name: "Actions for Jordan", exact: true }).click();
      await page.getByRole("button", { name: "Mark Jordan interested", exact: true }).click();
      await expect(page.getByText("Moved to Interested. No email was sent.")).toBeVisible();
      const buckets = page.getByRole("combobox", { name: "Application queue", exact: true });
      await expect(buckets).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Application queue" })).toBeHidden();
      await buckets.selectOption("Interested");
      await page.getByRole("button", { name: "Actions for Jordan", exact: true }).click();
      await page.getByRole("button", { name: "Mark Jordan: Not this season", exact: true }).click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByRole("button", { name: "Review Jordan", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Mark Jordan: Not this season", exact: true }).click();
      await page.getByRole("button", { name: "Confirm move" }).click();
      await expect(page.getByText("Moved to Not this season. No email was sent.")).toBeVisible();
      await buckets.selectOption("NotInterested");
      await page.getByRole("button", { name: "Actions for Jordan", exact: true }).click();
      await page.getByRole("button", { name: "Reopen for follow-up" }).click();
      await expect(page.getByText("Moved to Needs follow-up. No email was sent.")).toBeVisible();
      await buckets.selectOption("FollowUp");
      await page.getByRole("button", { name: "Review Jordan", exact: true }).click();

      const applicationStatus = page.getByLabel("Status", { exact: true });
      await expect(page.getByRole("link", { name: "Text", exact: true })).toHaveAttribute("href", /^sms:\+?\d+$/);
      const transfer = page.getByLabel("Transfer review", { exact: true });
      const photoConsent = page.getByLabel("Optional photo consent", { exact: true });
      const ready = page.getByRole("checkbox", { name: "Competition-ready" });
      await expect(page.getByRole("heading", { name: /^Jordan/ })).toBeFocused();
      await expect(page.locator("code").filter({ hasText: appReference })).toBeVisible();
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (value: string) => { document.documentElement.dataset.testClipboard = value; }
      } }));
      await page.getByRole("button", { name: "Copy reference", exact: true }).first().click();
      await expect(page.locator("html")).toHaveAttribute("data-test-clipboard", appReference);
      await expect(page.getByText("Synthetic School District", { exact: true })).toBeHidden();
      await page.getByText("Application details", { exact: true }).click();
      await expect(page.getByText("Synthetic School District", { exact: true })).toBeVisible();
      await expect(page.getByText("Synthetic Emergency Contact", { exact: true })).toBeVisible();
      await expect(page.getByText("2022-09", { exact: true })).toBeVisible();
      await expect(page.getByText("Practice availability", { exact: true })).toHaveCount(0);
      await expect(ready).toBeDisabled();
      await checkLayout(page, page.getByRole("button", { name: "Save review" }));
      await checkA11y(page, "main");

      await applicationStatus.selectOption("Waitlisted");
      await page.getByRole("checkbox", { name: "Added to GameChanger" }).check();
      await saveReview(page);
      await expect(page.locator('[data-tone="AwaitingFamily"]', { hasText: "Awaiting family" })).toBeVisible();
      await expect(page.locator('[data-tone="GameChanger"]')).toHaveText("Added to GameChanger");
      await applicationStatus.selectOption("Offered");
      await saveReview(page);
      await expect(page.getByRole("heading", { name: "Paperwork follow-up for staff" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Print registration summary for signature" })).toBeVisible();
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".registration-signing-copy")).toBeVisible();
      await expect(page.getByRole("button", { name: "Save review" })).toBeHidden();
      await page.emulateMedia({ media: null });
      await expect(page.getByText("Explain paperwork when contacting families after an offer.", { exact: true })).toBeVisible();
      const queueResponse = await page.request.post(adminPath + "/queue", { data: { year, kind: "Application", search: appReference } });
      expect(queueResponse.ok()).toBe(true);
      const queue = await queueResponse.json();
      expect(queue.count).toBe(1);
      for (const key of ["athleteLastName", "dateOfBirth", "schoolDistrict", "streetAddress", "emergencyContactName"])
        expect(queue.items[0]).not.toHaveProperty(key);
      const id = queue.items[0].id as string;
      expect((await publicPage.request.post(adminPath + "/detail", { data: { id } })).status()).toBe(401);
      const detail = async () => (await page.request.post(adminPath + "/detail", { data: { id } })).json();
      const otherReviewer = await detail();
      expect(otherReviewer.history).toEqual(expect.arrayContaining([expect.objectContaining({status:"FollowUp", leftVoicemail:true})]));
      expect((await page.request.put(adminPath + "/triage", { data: {
        id, revision: otherReviewer.revision, status: "FollowUp", leftVoicemail: true
      } })).status()).toBe(400); // Don't silently reopen an offer when logging an outreach attempt.
      expect(otherReviewer).toMatchObject({
        athleteLastName: "SyntheticSurname", dateOfBirth: eligibleBirthDate,
        schoolDistrict: "Synthetic School District", streetAddress: "123 Synthetic Test Lane",
        emergencyContactName: "Synthetic Emergency Contact", lastMeetMonth: "2022-09", availability: null
      });
      expect((await page.request.put(adminPath + "/review", { data: {
        id, revision: otherReviewer.revision, status: "Offered", transfer: "NeedsReview", photoConsent: "Granted", competitionReady: false
      } })).ok()).toBe(true);

      await applicationStatus.selectOption("PaperworkReceived");
      await page.getByRole("button", { name: "Save review" }).click();
      await expect(page.getByText(/another reviewer made a change/i)).toBeVisible();
      await page.getByRole("button", { name: "Reload record" }).click();
      await expect(photoConsent).toHaveValue("Granted");
      await applicationStatus.selectOption("PaperworkReceived");
      await photoConsent.selectOption("Declined");
      await saveReview(page);
      await applicationStatus.selectOption("Enrolled");
      await expect(ready).toBeDisabled();
      await expect(ready).not.toBeChecked();
      await page.getByRole("checkbox", { name: "I verified required paperwork and applicable tuition" }).check();
      await saveReview(page); // Enrollment itself does not depend on photo consent or transfer.
      const unresolved = await detail();
      expect(unresolved).toMatchObject({ status: "Enrolled", transfer: "NeedsReview", photoConsent: "Declined", competitionReady: false, addedToGameChanger: true });
      expect((await page.request.put(adminPath + "/review", { data: {
        id, revision: unresolved.revision, status: "Enrolled", transfer: "NeedsReview", photoConsent: "Declined", competitionReady: true
      } })).status()).toBe(400);
      await transfer.selectOption("Cleared");
      await ready.check();
      await saveReview(page);
      expect(await detail()).toMatchObject({ competitionReady: true, photoConsent: "Declined" });
      await applicationStatus.selectOption("Closed");
      await expect(ready).toBeDisabled();
      await expect(ready).not.toBeChecked();

      await headerBack.click();
      await page.getByRole("button", { name: "Returning Check-Ins", exact: true }).click();
      await page.getByRole("button", { name: "Review Morgan" }).click();
      const returningReference = await page.locator("code").filter({ hasText: referencePattern }).first().innerText();
      await page.getByRole("button", { name: "Copy reference", exact: true }).first().click();
      await expect(page.locator("html")).toHaveAttribute("data-test-clipboard", returningReference);
      const returningStatus = page.getByLabel("Status", { exact: true });
      await returningStatus.selectOption("Offered");
      await saveReview(page);
      await expect(returningStatus.getByRole("option", { name: "Paperwork received" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Paperwork follow-up for staff" })).toHaveCount(0);
      await returningStatus.selectOption("Enrolled");
      await page.getByRole("checkbox", { name: "Confirm enrollment on the season roster" }).check();
      await page.route("**" + adminPath + "/detail", route => route.fulfill({ status: 503, json: { message: "Synthetic follow-up read error" } }));
      await page.getByRole("button", { name: "Save review" }).click();
      await expect(page.getByText(/review saved/i)).toBeVisible();
      const reload = page.getByRole("button", { name: "Reload record" });
      await expect(reload).toBeVisible();
      await page.unroute("**" + adminPath + "/detail");
      await reload.press("Enter");
      await expect(returningStatus).toHaveValue("Enrolled");
      await expect(page.getByRole("heading", { name: "Paperwork follow-up for staff" })).toHaveCount(0);
    });

    await test.step("staff email works without the separate AAU export grant", async () => {
      expect((await page.request.post("/api/admin/club/import-preview", { data: { year } })).status()).toBe(404);
      const rosterResponse = await page.request.get("/api/admin/club/roster");
      const rosterBody = await rosterResponse.text();
      expect(rosterResponse.ok(), rosterBody).toBe(true);
      expect(rosterBody).not.toContain(guardianEmail);
      expect(JSON.parse(rosterBody)).toMatchObject({ total: 2, recipientCount: 1, athletes: expect.arrayContaining([
        expect.objectContaining({ athleteFirstName: "Jordan", kind: "Application", reason: "Enrolled" }),
        expect.objectContaining({ athleteFirstName: "Morgan", kind: "Returning", reason: "Enrolled" })
      ]) });
      const email = { subject: "Synthetic schedule update", body: "The practice gate will open at 5." };
      const ungranted = await page.request.post(adminPath + "/export-preview", { data: { kind: "AthleticRoster" } });
      expect(ungranted.status()).toBe(403);
      const oldPreview = await page.request.post(adminPath + "/update-preview", { data: email });
      expect(oldPreview.ok(), await oldPreview.text()).toBe(true);
      const oldId = (await oldPreview.json()).id;
      const returningQueue = await page.request.post(adminPath + "/queue", { data: { year, kind: "Returning", search: "Morgan" } });
      expect(returningQueue.ok(), await returningQueue.text()).toBe(true);
      const [returningMember] = (await returningQueue.json()).items;
      const setAlternate = (revision: string, secondaryGuardianEmail: string) =>
        page.request.put(adminPath + "/correction", {
          data: { id: returningMember.id, revision, action: "guardian", secondaryGuardianEmail, confirmed: true }
        });
      const revised = await setAlternate(returningMember.revision, "alternate-staff-test@example.test");
      expect(revised.ok(), await revised.text()).toBe(true);
      for (const endpoint of ["/update-email-draft", "/update-send"]) {
        expect((await page.request.post(adminPath + endpoint, { data: { id: oldId } })).status()).toBe(409);
      }
      const restored = await setAlternate((await revised.json()).revision, "");
      expect(restored.ok(), await restored.text()).toBe(true);
      const preview = await page.request.post(adminPath + "/update-preview", { data: email });
      expect(preview.ok(), await preview.text()).toBe(true);
      const { id, count, canOpenDraft, body } = await preview.json();
      expect(count).toBe(1);
      expect(canOpenDraft).toBe(true);
      expect(body).toContain("El1te Spr1nt Athlet1cs · Current-season club update");
      const draft = await page.request.post(adminPath + "/update-email-draft", { data: { id } });
      expect(draft.ok(), await draft.text()).toBe(true);
      expect(draft.headers()["cache-control"]).toContain("no-store");
      const mailto = new URL((await draft.json()).mailto);
      expect(mailto.protocol).toBe("mailto:");
      expect(mailto.pathname).toBe("");
      expect(mailto.searchParams.get("cc")).toBeNull();
      expect(mailto.searchParams.get("to")).toBeNull();
      expect(mailto.searchParams.get("bcc")).toBe(guardianEmail);
      expect(mailto.searchParams.get("subject")).toBe(email.subject);
      expect(mailto.searchParams.get("body")?.replaceAll("\r\n","\n")).toBe(body);
      expect(await (await page.request.get(adminPath + "/updates")).json()).toEqual([]);
      const duplicate = await Promise.all([1,2].map(() => page.request.post(adminPath + "/update-send", { data: { id } })));
      expect(duplicate.map(response => response.status())).toEqual([200,200]);
      const history = await (await page.request.get(adminPath + "/updates")).json();
      expect(history).toEqual([expect.objectContaining({id, simulated:1, queued:0, accepted:0, sentBy:"E2E Admin"})]);
      const files = (await readdir(mailRoot).catch(() => [])).filter(file => file.endsWith(".txt") && !existingMail.has(file));
      const messages = await Promise.all(files.map(file => readFile(path.join(mailRoot, file), "utf8").catch(() => "")));
      expect(messages.some(message => message.includes("Subject: Synthetic schedule update"))).toBe(false);
      const team = await (await page.request.get(adminPath + "/tools-team")).json() as { id: string; name: string }[];
      const staff = team.find(person => person.name === "E2E Admin");
      expect(staff).toBeDefined();
      const grant = async (enabled: boolean) => {
        const response = await page.request.put(adminPath + "/tools-team", { data: { id: staff!.id, enabled } });
        expect(response.ok(), await response.text()).toBe(true);
      };
      await grant(true);
      try {
        const roster = await page.request.post(adminPath + "/export-preview", { data: { kind: "AthleticRoster" } });
        expect(roster.ok(), await roster.text()).toBe(true);
        const { rows } = await roster.json() as { rows: { id: string; name: string; missing: string[] }[] };
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ name: "Jordan SyntheticSurname", missing: [] });
        const selection = { kind: "AthleticRoster", selected: [rows[0].id] };
        expect((await page.request.post(adminPath + "/export-download", { data: selection })).status()).toBe(400);
        const exported = await page.request.post(adminPath + "/export-download",
          { data: { ...selection, guardianAuthorizationVerified: true } });
        expect(exported.ok(), await exported.text()).toBe(true);
        expect(exported.headers()["cache-control"]).toContain("no-store");
        expect((await exported.json()).csv).toContain('"Jordan","SyntheticSurname","F","6"');
        const membership = await page.request.post(adminPath + "/export-download",
          { data: { ...selection, kind: "AauMembership", guardianAuthorizationVerified: true } });
        expect(membership.ok(), await membership.text()).toBe(true);
        const worksheet = (await membership.json()).csv;
        expect(worksheet).toContain(guardianEmail);
        expect(worksheet).not.toContain("Synthetic Emergency Contact");
      } finally {
        await grant(false);
      }
      expect((await page.request.post(adminPath + "/export-preview", { data: { kind: "AthleticRoster" } })).status()).toBe(403);
    });

    await test.step("Boosters have read-only guardian contacts and can rehearse a direct send", async () => {
      const email = `e2e-booster-${crypto.randomUUID()}@example.test`;
      const password = "SyntheticBooster!2027";
      const invite = await page.request.post("/api/admin/invitations", { data: { firstName: "Test", lastName: "Booster", email, role: "Booster" } });
      expect(invite.ok(), await invite.text()).toBe(true);
      const booster = await family.newPage();
      await booster.goto((await invite.json()).invitationUrl);
      await booster.getByLabel("Create password").fill(password);
      await booster.getByLabel("Confirm password").fill(password);
      await booster.getByRole("button", { name: "Accept invitation" }).click();
      await booster.getByRole("link", { name: "Continue to sign in" }).click();
      await booster.getByLabel("Email").fill(email);
      await booster.locator("#password").fill(password);
      await booster.getByRole("button", { name: "Sign in" }).click();
      await expect(booster).toHaveURL(/\/admin\/boosters$/);
      for (const endpoint of ["/api/admin/club/roster", adminPath + "/seasons", "/api/admin/store/dashboard"])
        expect((await booster.request.get(endpoint)).status()).toBe(403);
      const rosterEndpoint = "/api/admin/club/booster-roster";
      const roster = await booster.request.get(rosterEndpoint);
      expect(roster.ok()).toBe(true);
      expect(roster.headers()["cache-control"]).toContain("no-store");
      expect(await roster.json()).toMatchObject({total:2, athletes:expect.arrayContaining([
        expect.objectContaining({athleteFirstName:"Jordan",primary:expect.objectContaining({email:guardianEmail})})
      ])});
      expect((await booster.request.put(rosterEndpoint, {data:{}})).status()).toBe(404);
      expect((await booster.request.put(adminPath + "/correction", {data:{}})).status()).toBe(403);
      expect((await booster.request.post(adminPath + "/update-email-draft", {data:{}})).status()).toBe(403);
      await booster.getByRole("link", {name:"Roster",exact:true}).click();
      await expect(booster.getByText(guardianEmail,{exact:true}).first()).toBeVisible();
      await expect(booster.getByRole("button",{name:/save|edit/i})).toHaveCount(0);
      await booster.goto("/admin/registration");
      await expect(booster).toHaveURL(/\/admin\/boosters$/);
      const announcements = "/api/admin/club/announcements";
      const draft = "/api/admin/club/announcement-draft";
      const action = "/api/admin/club/announcement-action";
      const submitted = await booster.request.put(draft, {data:{subject:"Synthetic Booster notice",body:"A fictional event update.",preview:false}});
      expect(submitted.ok(), await submitted.text()).toBe(true);
      const {id} = await submitted.json();
      const state = async (recipientCount = 1) => {
        const response = await booster.request.get(announcements);
        const raw = await response.text();
        expect(response.ok(), raw).toBe(true);
        expect(raw).not.toContain(guardianEmail);
        expect(raw).not.toContain("second-booster-household@example.test");
        const workspace = JSON.parse(raw);
        expect(workspace.count).toBe(recipientCount);
        expect(workspace.simulated).toBe(true);
        return workspace.announcements.find((row:{ id:string }) => row.id === id);
      };
      let message = await state();
      const send = (revision: string, confirmed = true) => booster.request.put(action, {data:{id,revision,action:"send",confirmed}});
      expect((await send(message.boosterRevision)).status()).toBe(409);
      const preview = (revision: string) => booster.request.put(draft, {data:{id,revision,subject:"Synthetic Booster notice",body:"Edited fictional message.",preview:true}});
      expect((await preview(message.boosterRevision)).ok()).toBe(true);
      message = await state();
      expect(message.previewReady).toBe(true);
      expect((await send(message.boosterRevision,false)).status()).toBe(400);
      const returning = await page.request.post(adminPath + "/queue", { data: { year, kind:"Returning", search:"Morgan" } });
      const [member] = (await returning.json()).items;
      const secondEmail = "second-booster-household@example.test";
      const change = (revision: string, secondaryGuardianEmail: string, confirmed = true) =>
        page.request.put(adminPath + "/correction", {data:{id:member.id,revision,action:"guardian",secondaryGuardianEmail,confirmed}});
      expect((await change(member.revision, secondEmail, false)).status()).toBe(400);
      expect((await change(member.revision, guardianEmail)).status()).toBe(400);
      const saved = await change(member.revision, secondEmail);
      expect(saved.ok(), await saved.text()).toBe(true);
      await state(2);
      expect((await send(message.boosterRevision)).status()).toBe(409);
      expect((await change(member.revision, "")).status()).toBe(409);
      expect((await change((await saved.json()).revision, "")).ok()).toBe(true);
      expect((await send(message.boosterRevision)).status()).toBe(409);
      expect((await preview(message.boosterRevision)).ok()).toBe(true);
      message = await state();
      const sent = await send(message.boosterRevision);
      expect(sent.ok(),await sent.text()).toBe(true);
      expect((await send(message.boosterRevision)).ok()).toBe(true);
      expect(await state()).toMatchObject({simulated:1,queued:0,accepted:0});
      expect(await page.request.get(announcements).then(response => response.json())).toMatchObject({
        announcements:expect.arrayContaining([expect.objectContaining({id,simulated:1,sentBy:"Test Booster"})])
      });
    });

    await test.step("corrections preserve the original receipt and only hide recoverable duplicates", async () => {
      const view = async (search:string, kind:string, bucket="AllActive") => (await (await page.request.post(adminPath + "/queue", {
        data:{year,kind,search,bucket}
      })).json()).items;
      const [jordan] = await view(appReference, "Application");
      const correction = async (id:string,revision:string,details:Record<string,unknown>) => {
        const result = await page.request.put(adminPath + "/correction", {data:{id,revision,confirmed:true,...details}});
        expect(result.ok(), await result.text()).toBe(true);
        return result.json();
      };
      const renamed = await correction(jordan.id,jordan.revision,{action:"name",firstName:"Jordyn"});
      const moved = await correction(jordan.id,renamed.revision,{action:"path",targetKind:"Returning"});
      const [returning] = await view(appReference,"Returning");
      expect(returning).toMatchObject({id:jordan.id,athleteFirstName:"Jordyn",status:"FollowUp",competitionReady:false});
      expect(await view(appReference,"Application")).toHaveLength(0);
      const [duplicate] = await view("PageTest01","Application");
      const marked = await correction(duplicate.id,duplicate.revision,{action:"duplicate",keepReference:appReference});
      expect(await view("PageTest01","Application")).toHaveLength(0);
      expect(await view("PageTest01","Application","Duplicates")).toHaveLength(1);
      await correction(duplicate.id,marked.revision,{action:"restore"});
      expect(await view("PageTest01","Application")).toHaveLength(1);
      const restored = await correction(jordan.id,moved.revision,{action:"path",targetKind:"Application"});
      expect(restored.id).toBe(jordan.id);
    });

    await test.step("closing intake blocks stale forms while saved receipts stay recoverable", async () => {
      await page.getByRole("button", { name: "Season Settings", exact: true }).click();
      await page.getByRole("button", { name: "Close intake", exact: true }).click();
      await expect(page.getByRole("button", { name: "Open intake", exact: true })).toBeVisible();
      const closed = await loadSeason(page.request, year);
      expect(closed).toMatchObject({ isOpen: false, endDate: null });
      await expect(page.getByRole("button", { name: "Remove identifiable intake records" })).toHaveCount(0);
      const closeout = await page.request.post(adminPath + "/closeout", {
        data: { year, revision: closed!.revision, confirmYear: String(year) }
      });
      expect(closeout.status()).toBe(409);
      expect(await closeout.json()).toMatchObject({ message: expect.stringContaining("recorded season end date") });
      const staleReturning = stalePage.locator("#returning");
      await staleReturning.getByRole("button", { name: "Submit check-in" }).click();
      await expect(staleReturning.getByRole("alert")).toContainText(/applications are not open/i);
      await expect(staleReturning.getByRole("button", { name: "Submit check-in" })).toHaveCount(0);
      await staleReturning.getByRole("link", { name: "Check registration status" }).click();
      await expect(stalePage.locator('[data-registration-hub="true"]')).toBeVisible();
      await expect(stalePage.getByRole("heading", { name: "Applications are currently closed" })).toBeVisible();
      expect(payload).toBeDefined();
      const replay = await publicPage.request.post(submitPath, { data: payload });
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toEqual({ reference: appReference });
      const expectedAlertCount = alertRecipients.length * (1 + paginationApplications);
      await expect.poll(() => applicationAlerts(existingMail), { timeout: 25_000 }).toHaveLength(expectedAlertCount);
      const notices = await applicationAlerts(existingMail);
      expect(notices.map(message => /^To: (.+)$/m.exec(message)?.[1]?.trim()).sort())
        .toEqual(alertRecipients.flatMap(address => Array<string>(1 + paginationApplications).fill(address)).sort());
      for (const notice of notices) {
        expect(notice).toContain("/admin/registration");
        for (const privateValue of [guardianEmail, appReference, "Jordan", "SyntheticSurname", "Synthetic Test Lane"])
          expect(notice).not.toContain(privateValue);
      }

      await page.route("**" + adminPath + "/queue", route => route.fulfill({ status: 401, json: { message: "Synthetic expired session" } }));
      await page.getByRole("button", { name: "Inbox", exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/login\?reason=expired$/);
    });
  });
});

test("blank registration downloads stay available and individually named", async ({ page }) => {
  await page.goto("/forms");
  await expect(page.getByText(/the club will explain how to hand it in when we contact you/i)).toBeVisible();
  const directLinks = page.getByRole("link", { name: /download .*(athlete registration|waiver|photo consent)/i });
  await expect(directLinks).toHaveCount(3);
  const hrefs = await directLinks.evaluateAll(items => items.map(item => (item as HTMLAnchorElement).href));
  expect(new Set(hrefs).size).toBe(3);
  for (const href of hrefs) {
    const response = await page.request.get(href);
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect((await response.body()).subarray(0, 4).toString()).toBe("%PDF");
  }
  const downloadEvent = page.waitForEvent("download");
  await directLinks.first().click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  expect(await download.failure()).toBeNull();
  await page.goto("/registration");
  await page.getByRole("navigation", { name: "Registration help" })
    .getByRole("link", { name: "Forms", exact: true }).click();
  await expect(page).toHaveURL(/\/forms$/);
  await expect(directLinks).toHaveCount(3);
  await page.goto("/faqs");
  await page.getByText("How do I register my child?", { exact: true }).click();
  await expect(page.getByText(/returning athletes.*no paperwork is required/i)).toBeVisible();
  await page.getByText("What ages can join?", { exact: true }).click();
  await expect(page.getByText(/athletes must be ages 7–18 on the first practice date/i)).toBeVisible();
  await page.goto("/privacy#registration-privacy");
  await expect(page.getByRole("heading", { name: "Athlete applications and check-ins" })).toBeVisible();
  await expect(page.getByText(/Gender is required; second guardian contact is optional/)).toBeVisible();
});
