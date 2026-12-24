// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test for placing a colour spot by holding the button on the
// model: the palette opens above the press, letting go on a colour sets the
// spot in it, and a click, a drag, letting go elsewhere and Escape each do
// what they should. Makes its own block to place them on.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node plugins/colorize/scripts/e2e-spot-hold.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { writeFileSync } from 'node:fs'
import { canvasRect, check, click, finish, launchApp, loadScan, pixelDiff, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'

/** A 40 × 30 × 20 block as an ASCII STL. */
function block() {
  const [X, Y, Z] = [40, 30, 20]
  const v = (i) => [i & 1 ? X : 0, i & 2 ? Y : 0, i & 4 ? Z : 0].join(' ')
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
  const tris = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]])
  return `solid block\n${tris.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${v(i)}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid block\n`
}

const { browser, page, consoleErrors } = await launchApp()
const stl = shotPath('spot-hold-block.stl')
writeFileSync(stl, block())
await loadScan(page, stl)
await click(page, '[data-test="workspace-colorize"]')
await page.waitForSelector('[data-test="colorize-spots-place"]:not([disabled])')
await click(page, '[data-test="colorize-spots-place"]')

const rect = await canvasRect(page)
const at = [rect.x + rect.w / 2, rect.y + rect.h / 2]
const PALETTE = '[data-test="colorize-hold-palette"]'
const spots = () => page.$$eval('[data-test^="colorize-spot-colour-"]', (els) => els.map((e) => getComputedStyle(e).backgroundColor))
const hold = async () => {
  await page.mouse.move(...at)
  await sleep(100)
  await page.mouse.down()
  await sleep(500)
}
const middle = (sel) =>
  page.$eval(sel, (e) => {
    const r = e.getBoundingClientRect()
    return [r.x + r.width / 2, r.y + r.height / 2, getComputedStyle(e).backgroundColor]
  })
const letGo = async () => {
  await page.mouse.up()
  await sleep(200)
}

await page.mouse.click(...at)
await sleep(200)
check((await spots()).length === 1 && !(await page.$(PALETTE)), 'a click sets a spot, with no palette')

await hold()
const box = await page.$eval(PALETTE, (e) => e.getBoundingClientRect().toJSON()).catch(() => null)
check(box !== null && box.bottom < at[1], 'holding opens the palette above the press')
const [x, y, colour] = await middle('[data-test="colorize-hold-colour-2"]')
await page.mouse.move(x, y, { steps: 6 })
await sleep(100)
check((await page.$eval('[data-test="colorize-hold-colour-2"]', (e) => e.getAttribute('aria-selected'))) === 'true', 'the colour under the pointer is lit')
await page.screenshot({ path: shotPath('spot-hold.png') })
await letGo()
check((await spots())[1] === colour, `letting go on a colour sets the spot in it (${colour})`)
check(!(await page.$(PALETTE)), 'and the palette closes')
check((await page.$eval('[data-test="colorize-swatch-2"]', (e) => e.getAttribute('aria-checked'))) === 'true', 'and the colour is in hand')

await hold()
await page.mouse.move(at[0], at[1] + 80, { steps: 4 })
await letGo()
check((await spots()).length === 2 && !(await page.$(PALETTE)), 'letting go off the palette sets nothing')

await hold()
await page.keyboard.press('Escape')
await letGo()
check((await spots()).length === 2 && !(await page.$(PALETTE)), 'Escape closes the palette and sets nothing')
check((await page.$('[data-test="colorize-spots-stop"]')) !== null, 'and placing goes on')

await hold()
await letGo()
check((await spots()).length === 3, 'held and let go in place, the spot is set in the colour in hand')

// The camera: still while the palette is up, turned by a drag as ever.
const clip = { x: at[0] - 250, y: at[1] + 20, width: 500, height: 200 }
const shot = () => page.screenshot({ clip, encoding: 'base64' })
await page.mouse.move(rect.x + 30, rect.y + rect.h - 200)
await sleep(300)
const before = await shot()
await hold()
await page.mouse.move(at[0] + 120, at[1] - 150, { steps: 8 })
await letGo()
await page.mouse.move(rect.x + 30, rect.y + rect.h - 200)
await sleep(300)
const still = await pixelDiff(page, before, await shot())
check(still < 1, `the view stands still while the palette is up (${still.toFixed(2)}% changed)`)
await page.mouse.move(...at)
await page.mouse.down()
await page.mouse.move(at[0] + 120, at[1] - 90, { steps: 8 })
await sleep(500)
const opened = await page.$(PALETTE)
await letGo()
const turned = await pixelDiff(page, before, await shot())
check(opened === null && turned > 5, `a drag still turns the view (${turned.toFixed(2)}% changed)`)
check((await spots()).length === 3, 'and sets nothing')

await finish(browser, consoleErrors)
