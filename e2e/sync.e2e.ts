import { execFileSync } from 'node:child_process'
import { type Browser, expect, type Page, test } from '@playwright/test'

// What only a browser against the built image can show: the client stays on
// one connection, two people see each other's drawing, and the drawing is
// still there after the container restarts with its deployed hardening.

declare global {
  interface Window {
    __socketsOpened: number
  }
}

function uniqueRoom(name: string) {
  return `e2e-${name}-${Date.now()}`
}

async function openRoom(browser: Browser, room: string) {
  const context = await browser.newContext()
  await context.addInitScript(() => {
    window.__socketsOpened = 0
    const NativeWebSocket = window.WebSocket
    window.WebSocket = class extends NativeWebSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args)
        window.__socketsOpened += 1
      }
    }
  })
  const page = await context.newPage()
  await page.goto(`/${room}`)
  await expect(page.locator('.tl-canvas')).toBeVisible()
  return page
}

async function drawRectangle(page: Page, x: number, y: number) {
  await page.keyboard.press('Escape')
  await page.keyboard.press('r')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 90, y + 70, { steps: 6 })
  await page.mouse.up()
}

const shapes = (page: Page) => page.locator('.tl-shape')

test('the client keeps one connection while the room is idle', async ({ browser }) => {
  const page = await openRoom(browser, uniqueRoom('idle'))
  await page.waitForTimeout(4000)

  // The asset store was rebuilt on every render, and useSync reconnects when
  // it changes: dozens of sockets in a few seconds. A fresh load opens one;
  // React may replace a socket that has not opened yet, hence two at most.
  expect(await page.evaluate(() => window.__socketsOpened)).toBeLessThanOrEqual(2)
  await page.context().close()
})

test('two people in a room see each other draw', async ({ browser }) => {
  const room = uniqueRoom('pair')
  const first = await openRoom(browser, room)
  const second = await openRoom(browser, room)

  await drawRectangle(first, 300, 300)
  await expect(shapes(second)).toHaveCount(1)

  await drawRectangle(second, 600, 300)
  await expect(shapes(first)).toHaveCount(2)

  await first.context().close()
  await second.context().close()
})

test('a drawing survives the container restarting', async ({ browser }) => {
  const container = process.env.E2E_CONTAINER
  test.skip(!container, 'set E2E_CONTAINER to the container to restart')

  const room = uniqueRoom('restart')
  const page = await openRoom(browser, room)
  await drawRectangle(page, 300, 300)
  await drawRectangle(page, 600, 300)
  await expect(shapes(page)).toHaveCount(2)
  // The server has the change once a second browser sees it.
  const witness = await openRoom(browser, room)
  await expect(shapes(witness)).toHaveCount(2)
  await page.context().close()
  await witness.context().close()

  execFileSync('docker', ['restart', container as string], { stdio: 'inherit' })
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(new URL('/healthz', test.info().project.use.baseURL))).status
        } catch {
          return 0
        }
      },
      { timeout: 30_000 }
    )
    .toBe(200)

  const afterRestart = await openRoom(browser, room)
  await expect(shapes(afterRestart)).toHaveCount(2)
  await afterRestart.context().close()
})
