// Setup and privileged maintenance tests use the normal, password-authenticated session.
export async function openPasswordForm(page) {
  await page.locator('.demo-picker, .login form').first().waitFor()
  if (await page.locator('.demo-picker').isVisible())
    await page.getByRole('button', { name: '使用账号密码登录', exact: true }).click()
}
