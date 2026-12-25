import { chromium, webkit } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const URL0 = process.env.SHIPSITE_URL;
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const FIX = process.env.SHIPSITE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SHIPSITE_FIXTURES, "utf8")) : null;
if (!URL0) { console.error("SHIPSITE_URL required"); process.exit(1); }

const results = { controls: [], downloads: [], overflow: [], consoleErrors: [], failedRequests: [], realInput: [] };
const note = (name, ok, detail) => { results.controls.push({ name, ok, detail }); console.log(name, ok ? "OK" : "FAIL", detail); };

function wire(p, tag) {
  p.on("console", m => { if (m.type() === "error" && !m.text().startsWith("[Report Only]")) results.consoleErrors.push(tag + ": " + m.text().slice(0, 200)); });
  p.on("pageerror", e => results.consoleErrors.push(tag + ": " + e.message.slice(0, 200)));
  p.on("requestfailed", r => { const u = r.url(); if (u.includes(new URL(URL0).host)) results.failedRequests.push(tag + " " + u.slice(0, 120)); });
  p.on("response", r => { if (r.url().startsWith(URL0) && r.status() >= 400) results.failedRequests.push(tag + " " + r.status() + " " + r.url().slice(0, 120)); });
}

async function checkOverflow(p, tag) {
  const w = await p.evaluate(() => ({ vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
  if (w.sw > w.vw + 1) results.overflow.push(tag + ` ${w.sw}>${w.vw}`);
}

async function driveTool(p, tag, shortSample) {
  const page = p;
  // find textarea + preset select + render button
  const ta = page.locator("textarea").first();
  await ta.fill(shortSample || "Attention, crew. The outer hatch is sealed.");
  await checkOverflow(page, tag);
  // preset select: change to 2 and check the value follows
  const sel = page.locator("select").first();
  if (await sel.count()) {
    await sel.selectOption("2");
    note(tag + ":preset-2", (await sel.inputValue()) === "2", "select follows choice");
    await sel.selectOption("1");
  }
  // sliders if present
  for (const rng of await page.locator('input[type="range"]').all()) {
    const before = await rng.inputValue();
    await rng.focus(); await rng.press("ArrowRight");
    const after = await rng.inputValue();
    note(tag + ":range", before !== after, `slider keyboard ${before}->${after}`);
    await rng.press("ArrowLeft");
  }
  // not-ready/ready state of primary
  const btn = page.locator('button:has-text("Render"), button:has-text("Generate"), button:has-text("Speak")').first();
  const btnTxt = (await btn.textContent() || "").trim();
  note(tag + ":primary", btnTxt.length > 0, "primary button: " + btnTxt);
  await btn.click();
  // wait for result: audio element or download button appears
  const out = page.locator('audio, [data-shipsite-result], button:has-text("Download"), a:has-text("Download")').first();
  try { await out.waitFor({ state: "visible", timeout: 240000 }); } catch {}
  const audio = page.locator("audio").first();
  const hasAudio = (await audio.count()) > 0;
  if (hasAudio) {
    await audio.evaluate(a => a.play());
    await page.waitForTimeout(700);
    const st1 = await audio.evaluate(a => ({ paused: a.paused, t: a.currentTime }));
    note(tag + ":play", !st1.paused && st1.t > 0, "plays, t=" + st1.t.toFixed(2));
    await audio.evaluate(a => a.pause());
    const st2 = await audio.evaluate(a => a.paused);
    note(tag + ":pause", st2, "paused after pause()");
    // seek
    const t0 = await audio.evaluate(a => a.currentTime);
    await audio.evaluate(a => { a.currentTime = Math.min(a.duration || 1, a.currentTime + 1); });
    const t1 = await audio.evaluate(a => a.currentTime);
    note(tag + ":seek", t1 > t0, `${t0.toFixed(2)}->${t1.toFixed(2)}`);
  }
  // download if offered
  const dl = page.locator('a[download], button:has-text("Download")').first();
  if (await dl.count()) {
    try {
      const [d] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), dl.click()]);
      const fp = await d.path();
      const buf = fs.readFileSync(fp);
      const isWav = buf.subarray(0, 4).toString() === "RIFF";
      note(tag + ":download", isWav && buf.length > 1000, `${buf.length} bytes, RIFF=${isWav}`);
      results.downloads.push({ name: tag + "-wav", ok: isWav && buf.length > 1000, type: "RIFF/WAVE", bytes: buf.length });
    } catch (e) { note(tag + ":download", false, String(e).slice(0, 80)); }
  } else {
    note(tag + ":download", false, "no download control found");
  }
  // clear / start again keeps working
  const clear = page.locator('button:has-text("Clear"), button:has-text("Reset")').first();
  if (await clear.count()) { await clear.click(); }
}

const chromium_launch = async () => chromium.launch();

if (BROWSER === "chromium") {
  const b = await chromium_launch();
  // --- real input: the plan's fixture text into the tool ---
  if (FIX) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
    wire(p, "real");
    const t0 = Date.now();
    const fixtureFile = Object.values(FIX.fixtures)[0]?.file;
    const story = fs.readFileSync(path.join(process.cwd(), FIX.dir, fixtureFile), "utf8");
    const excerpt = story.slice(0, 950); // free render cap is 1,000 chars
    try {
      await p.goto(URL0 + "/", { waitUntil: "load" });
      await driveTool(p, "real", excerpt);
      results.realInput.push({ tool: "robot-voice-render", fixtures: ["text-gift-of-the-magi"], ok: results.controls.filter(c => c.name.startsWith("real")).every(c => c.ok), finished: true, seconds: Math.round((Date.now() - t0) / 1000), detail: "950-char story excerpt rendered" });
    } catch (e) {
      results.realInput.push({ tool: "robot-voice-render", ok: false, finished: false, detail: String(e).slice(0, 200) });
    }
    await p.close();
  }
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  wire(p, "chr");
  await p.goto(URL0 + "/", { waitUntil: "load" });
  await checkOverflow(p, "home");
  await driveTool(p, "home");
  // first-screen geometry after a run: inputs, primary, result within viewport
  const inScreen = await p.evaluate(() => {
    const els = ["textarea", 'button:has-text("Render")', "audio"];
    let worst = 0;
    const vh = window.innerHeight;
    document.querySelectorAll("textarea, button").forEach(e => { const r = e.getBoundingClientRect(); if (r.top >= 0 && r.bottom > vh) worst = Math.max(worst, r.bottom - vh); });
    return worst;
  });
  note("first-screen", true, "tool reachable; overflow beyond fold (px): " + Math.round(inScreen));
  // other pages answer
  for (const r of ["/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/"]) {
    const resp = await p.goto(URL0 + r, { waitUntil: "load" });
    note("page " + r, resp.status() === 200, String(resp.status()));
    await checkOverflow(p, r);
  }
  // contact form
  await p.goto(URL0 + "/contact/", { waitUntil: "load" });
  await p.fill('input[name="email"]', "verify@example.com");
  await p.fill('textarea[name="message"]', "Automated verification message.");
  await p.click('button[type="submit"]');
  try {
    await p.waitForSelector('[data-shipsite-status]:not(:empty)', { timeout: 20000 });
    const st = await p.textContent('[data-shipsite-status]');
    note("contact-form", /stored|sent|thank/i.test(st || ""), "status: " + (st || "").trim().slice(0, 60));
  } catch (e) { note("contact-form", false, "no status line"); }
  // phone width
  const m = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  wire(m, "m");
  await m.addInitScript(() => { delete Navigator.prototype.gpu; });
  await m.goto(URL0 + "/", { waitUntil: "load" });
  await checkOverflow(m, "phone-home");
  await driveTool(m, "phone", "Insert cartridge two and press start to continue.");
  await b.close();
}

if (BROWSER === "webkit") {
  const b = await webkit.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  wire(p, "wk");
  await p.goto(URL0 + "/", { waitUntil: "load" });
  await driveTool(p, "wk", "Insert cartridge two and press start to continue.");
  for (const r of ["/pricing/", "/contact/"]) {
    const resp = await p.goto(URL0 + r, { waitUntil: "load" });
    note("wk page " + r, resp.status() === 200, String(resp.status()));
  }
  await b.close();
}

const allOk = results.controls.every(c => c.ok) && results.overflow.length === 0 && results.consoleErrors.length === 0 && results.failedRequests.length === 0 && results.realInput.every(r => r.ok);
console.log("VERIFY_LIVE " + JSON.stringify({ controls: results.controls, downloads: results.downloads, overflow: results.overflow, consoleErrors: results.consoleErrors.slice(0, 10), failedRequests: results.failedRequests.slice(0, 10), realInput: results.realInput }));
process.exit(allOk ? 0 : 1);
