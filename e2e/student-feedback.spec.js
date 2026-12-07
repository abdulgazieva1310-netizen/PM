const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');

const runId = randomUUID();
const firstFeedback = `The library is too cold. E2E ${runId}`;
const secondFeedback = `The library needs more quiet study spaces. E2E ${runId}`;
const dashboardDataTimeout = 30_000;
const readCount = async locator => Number((await locator.innerText()).replace(/\D/g, ''));

async function submitFeedback(page, text) {
  await page.goto('/');
  await page.locator('#topic').selectOption({ label: 'Library' });
  await page.locator('#feedback').fill(text);
  const submissionResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/feedback'
  );
  await page.locator('#submit-button').click();
  const response = await submissionResponse;
  expect(response.status()).toBe(201);
  const result = await response.json();
  expect(result.id).toBeTruthy();
  await expect(page.locator('#message')).toBeVisible();
  await expect(page.locator('#message')).toContainText(
    'Your feedback has been submitted successfully!'
  );
  return result.id;
}

test('student submissions appear in admin and update live activity', async ({ browser }) => {
  // Each context has its own cookies, so the student and admin use separate sessions.
  const studentContext = await browser.newContext();
  const adminContext = await browser.newContext();
  const studentPage = await studentContext.newPage();
  const adminPage = await adminContext.newPage();

  try {
    const firstFeedbackId = await submitFeedback(studentPage, firstFeedback);

    const feedbackListResponse = adminPage.waitForResponse(response =>
      response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/feedback'
    );
    await adminPage.goto('/login.html');
    await adminPage.locator('#username').fill(process.env.E2E_ADMIN_USERNAME || 'admin');
    await adminPage.locator('#password').fill(process.env.E2E_ADMIN_PASSWORD || 'admin123');
    await adminPage.locator('#login-button').click();
    await expect(adminPage).toHaveURL(/\/admin$/);
    await expect.poll(() => readCount(adminPage.locator('#total')), { timeout: dashboardDataTimeout })
      .toBeGreaterThan(0);
    await adminPage.waitForSelector('#feedback-rows tr', {
      state: 'attached',
      timeout: dashboardDataTimeout
    });
    const listedFeedback = await (await feedbackListResponse).json();
    expect(listedFeedback.some(item => String(item.id) === String(firstFeedbackId))).toBe(true);
    const firstFeedbackRow = adminPage.locator('#feedback-rows tr').filter({ hasText: firstFeedback });
    await expect(firstFeedbackRow).toBeVisible({ timeout: dashboardDataTimeout });
    await expect(firstFeedbackRow).toContainText(firstFeedback);

    const totalAfterFirstSubmission = await readCount(adminPage.locator('#total'));
    expect(totalAfterFirstSubmission).toBeGreaterThan(0);

    // Wait until the authenticated Socket.IO connection is ready before the next submission.
    await expect(adminPage.locator('#live-status')).toHaveClass(/connected/);
    await expect(adminPage.locator('#live-activity-count')).toHaveText('0');

    const secondFeedbackId = await submitFeedback(studentPage, secondFeedback);

    // The event updates this counter in place, without navigating or reloading the dashboard.
    await expect(adminPage.locator('#live-activity-count')).toHaveText('1');
    await expect.poll(() => readCount(adminPage.locator('#total')), { timeout: dashboardDataTimeout })
      .toBe(totalAfterFirstSubmission + 1);
    expect(secondFeedbackId).not.toBe(firstFeedbackId);
    const secondFeedbackRow = adminPage.locator('#feedback-rows tr').filter({ hasText: secondFeedback });
    await expect(secondFeedbackRow).toBeVisible({ timeout: dashboardDataTimeout });
    expect(new URL(adminPage.url()).pathname).toBe('/admin');
  } finally {
    await Promise.all([studentContext.close(), adminContext.close()]);
  }
});
