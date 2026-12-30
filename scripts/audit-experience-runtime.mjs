import http from "node:http";
import fs from "node:fs/promises";

const BASE = "http://127.0.0.1:4190/";
const CDP_HTTP = "http://127.0.0.1:9240";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function getText(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 2500 }, res => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", chunk => {
        data += chunk;
      });
      res.on("end", () => {
        if ((res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300)
          resolve(data);
        else reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      });
    });
    req.on("timeout", () => req.destroy(new Error(`timeout ${url}`)));
    req.on("error", reject);
  });
}

async function waitFor(url, attempts = 20) {
  for (let i = 0; i < attempts; i++) {
    try {
      return await getText(url);
    } catch {}
    await sleep(250);
  }
  throw new Error(`timeout ${url}`);
}

class CDP {
  constructor(url) {
    this.url = url;
    this.id = 0;
    this.pending = new Map();
  }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", event => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const pending = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error
          ? pending.reject(new Error(JSON.stringify(msg.error)))
          : pending.resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.text || "evaluation failed");
    return result.result.value;
  }
  close() {
    this.ws?.close();
  }
}

await waitFor(BASE);
if (!(await getText(BASE + "shared/trai-portal-sfx-v1.js")).includes("TRAIPortalSFX"))
  throw new Error("Portal sound module missing from Blue-Gold build");

await waitFor(`${CDP_HTTP}/json/version`);
const targets = JSON.parse(await getText(`${CDP_HTTP}/json/list`));
const target = targets.find(item => item.type === "page");
if (!target?.webSocketDebuggerUrl) throw new Error("No Chrome page target");
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.open();
try {
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
    (() => {
      const Native = window.AudioContext || window.webkitAudioContext;
      window.__bgAudioProbe = { contexts: 0, oscillators: 0 };
      if (!Native) return;
      const Wrapped = new Proxy(Native, {
        construct(Target, args) {
          const ctx = new Target(...args);
          window.__bgAudioProbe.contexts++;
          const original = ctx.createOscillator.bind(ctx);
          ctx.createOscillator = (...oscArgs) => {
            window.__bgAudioProbe.oscillators++;
            return original(...oscArgs);
          };
          return ctx;
        }
      });
      window.AudioContext = Wrapped;
      if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;
    })();
  `,
  });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.navigate", { url: BASE });
  await sleep(1000);

  async function verifyCinematic(name, expected, expectedWidth, expectedHeight, width, height) {
    let state;
    for (let i = 0; i < 40; i++) {
      state = await cdp.eval("(" + (() => {
        const image = document.querySelector(".th-art img");
        const hero = document.querySelector("#threshold");
        const caption = hero?.querySelector("figcaption");
        const launcher = document.querySelector(".trai-v5-launcher[data-trai-self='bluegold']");
        const navLinks = document.querySelector(".nav .links");
        const navToggle = document.querySelector(".navtoggle");
        const overlaps = (a,b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return {
          launcherReady: !!launcher,
          captionOccluded: !!overlaps(caption?.getBoundingClientRect(),launcher?.getBoundingClientRect()),
          navClosed: navLinks ? getComputedStyle(navLinks).display === "none" : false,
          navExpanded: navToggle?.getAttribute("aria-expanded"),
          source: image?.currentSrc || "",
          ready: !!image?.complete && image.naturalWidth > 0,
          width: image?.naturalWidth,
          height: image?.naturalHeight,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
          overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          provenance: hero?.querySelector("figcaption")?.innerText.includes("Saffron threads") && !!hero.querySelector('a[href="assets/photography/credits.html#saffron"]') && document.querySelector(".golden-concept figcaption")?.textContent.includes("AI-generated concept illustration"),
          links: [...(hero?.querySelectorAll(".btnrow a") || [])].map(link => link.getAttribute("href")),
          canvases: hero?.querySelectorAll("canvas").length,
          readyState: document.readyState,
        };
      }).toString() + ")()");
      if (state.ready && state.launcherReady && state.source.endsWith(expected) && state.readyState === "complete") break;
      await sleep(250);
    }
    if (!state?.ready || state.source !== new URL(expected, BASE).href ||
        state.width !== expectedWidth || state.height !== expectedHeight ||
        state.viewportWidth !== width || state.viewportHeight !== height ||
        state.overflow > 1 || !state.provenance || state.canvases !== 0 ||
        !state.launcherReady || state.captionOccluded ||
        (name === "mobile" && (!state.navClosed || state.navExpanded !== "false")) ||
        state.links.join(",") !== "product.html,organism.html") {
      throw new Error("cinematic " + name + " contract " + JSON.stringify(state));
    }
    if (name === "mobile") {
      const menu = await cdp.eval(`(() => {
        const toggle = document.querySelector(".navtoggle"), links = document.querySelector(".nav .links");
        toggle.click();
        const opened = toggle.getAttribute("aria-expanded") === "true" && getComputedStyle(links).display === "flex";
        links.querySelector("a").focus();
        links.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
        return {opened,closed:toggle.getAttribute("aria-expanded")==="false"&&getComputedStyle(links).display==="none",focus:document.activeElement===toggle};
      })()`);
      if (!menu.opened || !menu.closed || !menu.focus) throw new Error("mobile menu contract " + JSON.stringify(menu));
      state.menu = menu;
    }
    const screenshot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
    const png = Buffer.from(screenshot.data, "base64");
    if (png.length < 10000 || png.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" ||
        png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
      throw new Error("cinematic screenshot dimensions");
    }
    await fs.writeFile("bluegold-cinematic-" + name + ".png", png);
    console.log("BLUEGOLD_CINEMATIC_" + name.toUpperCase() + "=PASS");
    return state;
  }

  // The saffron photo here is a small credit thumbnail, not the lead artwork.
  const cinematicDesktop = await verifyCinematic("desktop", "assets/photography/saffron-960.webp", 960, 540, 1440, 1000);

  const initial = await cdp.eval(`(() => {
    const button = document.querySelector('[data-bluegold-sound]');
    const cue = document.querySelector('.cue');
    return {
      sound: button?.dataset.bluegoldSound,
      pressed: button?.getAttribute('aria-pressed'),
      probe: window.__bgAudioProbe,
      favicon: document.querySelector('link[rel~="icon"]')?.href || null,
      motion: cue ? getComputedStyle(cue, '::after').animationName : null,
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
    };
  })()`);
  if (
    initial.sound !== "off" ||
    initial.pressed !== "false" ||
    initial.probe.contexts !== 0 ||
    initial.probe.oscillators !== 0 ||
    !initial.favicon?.endsWith("/assets/favicon.svg") ||
    initial.motion !== "drip" ||
    initial.overflow > 1
  ) {
    throw new Error(`initial contract ${JSON.stringify(initial)}`);
  }

  await cdp.eval(
    `document.querySelector('[data-bluegold-sound]')?.click(); true`
  );
  await sleep(220);
  const enabled = await cdp.eval(`(() => ({ sound: document.querySelector('[data-bluegold-sound]')?.dataset.bluegoldSound, probe: window.__bgAudioProbe }))()`);
  if (
    enabled.sound !== "on" ||
    enabled.probe.contexts < 1 ||
    enabled.probe.oscillators < 3
  )
    throw new Error(`opt-in failed ${JSON.stringify(enabled)}`);

  const before = enabled.probe.oscillators;
  await cdp.eval(`document.querySelector('.nav .links a')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); true`);
  await sleep(150);
  const after = await cdp.eval(`window.__bgAudioProbe.oscillators`);
  if (after !== before + 1) throw new Error(`expected one pointer-entry cue: ${before}->${after}`);
  const hoverFiltering = await cdp.eval(`(() => {
    const link = document.querySelector('.nav .links a');
    const before = window.__bgAudioProbe.oscillators;
    link.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
    link.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: link }));
    return window.__bgAudioProbe.oscillators === before;
  })()`);
  if (!hoverFiltering) throw new Error('touch or within-link motion played a duplicate hover cue');

  await cdp.eval(
    `document.querySelector('[data-bluegold-sound]')?.click(); true`
  );
  await sleep(150);
  const mutedBefore = await cdp.eval(`window.__bgAudioProbe.oscillators`);
  await cdp.eval(`document.querySelector('.nav .links a')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); true`);
  await sleep(150);
  const mutedAfter = await cdp.eval(`window.__bgAudioProbe.oscillators`);
  if (mutedAfter !== mutedBefore)
    throw new Error(`mute failed ${mutedBefore}->${mutedAfter}`);

  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await cdp.send("Page.navigate", { url: BASE });
  await sleep(800);
  const reduced = await cdp.eval(`(() => {
    const rv = document.querySelector('.rv');
    return {
      media: matchMedia('(prefers-reduced-motion: reduce)').matches,
      sound: document.querySelector('[data-bluegold-sound]')?.dataset.bluegoldSound,
      rvOpacity: rv ? getComputedStyle(rv).opacity : null,
      cueAnimation: getComputedStyle(document.querySelector(".cue"), "::after").animationName,
      broken: [...document.images].filter(img => img.complete && img.naturalWidth === 0).map(img => img.src),
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
    };
  })()`);
  if (
    !reduced.media ||
    reduced.sound !== "off" ||
    reduced.rvOpacity !== "1" ||
    reduced.cueAnimation !== "none" ||
    reduced.broken.length ||
    reduced.overflow > 1
  ) {
    throw new Error(`reduced-motion/layout failed ${JSON.stringify(reduced)}`);
  }

  const cinematicMobile = await verifyCinematic("mobile", "assets/photography/saffron-960.webp", 960, 540, 390, 844);

  async function verifyProduct(name, width, height) {
    const mobile = name === "mobile";
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await cdp.send("Page.navigate", { url: BASE + "product.html" });
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        ready = await cdp.eval('document.readyState === "complete" && !!document.querySelector(".packaging-caption") && !!document.getElementById("veilRange") && !!document.querySelector("button.trai-v5-launcher")');
      } catch {}
      if (ready) break;
      await sleep(250);
    }
    if (!ready) throw new Error("product document did not become ready");
    const state = await cdp.eval(`(async () => {
      const figure = document.querySelector(".packaging-concept");
      const img = figure.querySelector("img");
      const caption = figure.querySelector("figcaption");
      const hero = document.querySelector('img[data-photo="pour"]');
      const authoredHandoffs = [
        [".thread-head > a", "https://heruahmose.github.io/trai-portfolio/studio/index.html#melange", ""],
        [".mast-plate a[href*='photography/story']", "https://heruahmose.github.io/trai-portfolio/photography/story.html#pour", "_blank"],
        [".packaging-concept .studio-plate", "https://heruahmose.github.io/trai-portfolio/studio/index.html#melange", "_blank"]
      ].every(([selector, href, target]) => {
        const link = document.querySelector(selector);
        if (link?.href !== href || link.target !== target) return false;
        let reachedNativeHandler = false;
        const probe = event => {
          reachedNativeHandler = !event.defaultPrevented;
          event.preventDefault();
        };
        link.addEventListener("click", probe, {once: true});
        link.click();
        link.removeEventListener("click", probe);
        return reachedNativeHandler && !document.querySelector("dialog[open]") &&
          link.href === href && link.target === target;
      });
      await Promise.all([img.decode(), hero.decode()]);
      const photoCredit = hero.closest("figure").querySelector("figcaption");
      const heroRect = hero.getBoundingClientRect(), creditRect = photoCredit.getBoundingClientRect();
      const launcherRect = document.querySelector(".trai-v5-launcher").getBoundingClientRect();
      const creditLinks = [...photoCredit.querySelectorAll("a")];
      const creditOverlapsLauncher = creditRect.left < launcherRect.right && creditRect.right > launcherRect.left &&
        creditRect.top < launcherRect.bottom && creditRect.bottom > launcherRect.top;
      const photoCreditReachable = !creditOverlapsLauncher && creditLinks.length === 2 &&
        creditLinks.every(link => {
          const r = link.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight &&
            r.left >= 0 && r.right <= innerWidth &&
            link.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        });
      const photoCreditClear = creditRect.top >= heroRect.bottom - 1 &&
        creditRect.right <= launcherRect.left - 4 &&
        Math.abs(heroRect.height - heroRect.width * 9 / 16) <= 2 &&
        photoCreditReachable;
      caption.scrollIntoView({block:"center", behavior:"instant"});
      const c = caption.getBoundingClientRect(), i = img.getBoundingClientRect();
      const captionVisible = c.width > 0 && c.height > 0 && c.top >= 0 && c.bottom <= innerHeight &&
        [.15,.5,.85].every(f => caption.contains(document.elementFromPoint(c.left+c.width*f,c.top+c.height/2)));
      const summary = document.querySelector(".packaging-study summary");
      const folded = !summary.parentElement.open;
      summary.click();
      const proposed = summary.parentElement.open && summary.parentElement.innerText.includes("PROPOSED PACKAGING");
      summary.click();
      const range = document.getElementById("veilRange");
      const original = range.value;
      range.value = "75";
      range.dispatchEvent(new Event("input", {bubbles:true}));
      const veil = document.getElementById("veilPct").textContent === "75" &&
        Number(document.getElementById("veilLayer").style.opacity) === .75;
      range.value = original;
      range.dispatchEvent(new Event("input", {bubbles:true}));
      return {
        hero: hero.currentSrc, art: img.currentSrc, artworkHeight: i.height, artworkWidth: i.width,
        caption: caption.innerText, captionVisible, photoCreditClear, photoCreditReachable, authoredHandoffs, folded, proposed, veil,
        overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)
      };
    })()`);
    const screenshot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
    const png = Buffer.from(screenshot.data, "base64");
    if (png.length < 10000 || png.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" ||
        png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height)
      throw new Error("product screenshot dimensions");
    await fs.writeFile("bluegold-product-" + name + ".png", png);
    const expectedHero = "assets/photography/pour-" + (mobile ? "960" : "1920") + ".webp";
    if (state.hero !== new URL(expectedHero, BASE).href ||
        !state.art.startsWith(new URL("assets/studio/melange", BASE).href) ||
        Math.abs(state.artworkHeight - state.artworkWidth * 941 / 1672) > 2 ||
        !state.caption.includes("Not a photograph of a manufactured product or a tested formulation.") ||
        !state.captionVisible || !state.authoredHandoffs || !state.photoCreditReachable || (mobile && !state.photoCreditClear) ||
        !state.folded || !state.proposed || !state.veil || state.overflow > 1)
      throw new Error("product " + name + " contract " + JSON.stringify(state));
    console.log("BLUEGOLD_PRODUCT_" + name.toUpperCase() + "=PASS");
    return state;
  }
  const productMobile = await verifyProduct("mobile", 390, 844);
  const productTablet = await verifyProduct("tablet", 768, 1024);
  const productDesktop = await verifyProduct("desktop", 1440, 1000);

  async function verifyJoinLinks(width, height) {
    const mobile = width < 700;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    async function ready(expression) {
      for (let attempt = 0; attempt < 40; attempt++) {
        try { if (await cdp.eval(expression)) return; } catch {}
        await sleep(250);
      }
      throw new Error("Join navigation did not settle: " + expression);
    }
    const verified = [];
    for (const [id, field] of [["waitForm", "wEmail"], ["partnerForm", "pRole"]]) {
      await cdp.send("Page.navigate", { url: BASE + "layers.html" });
      const selector = "footer a[href='join.html#" + id + "']";
      const quotedSelector = JSON.stringify(selector);
      await ready("location.pathname.endsWith('/layers.html') && !!document.querySelector(" + quotedSelector + ")");
      const point = await cdp.eval(`(() => {
        const link = document.querySelector(${quotedSelector});
        if (!${mobile}) link.focus();
        link.scrollIntoView({ block: "center", behavior: "instant" });
        const r = link.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      if (mobile) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      }
      const fragmentCondition = `location.pathname.endsWith('/join.html') && location.hash === '#${id}' && document.activeElement.id === '${id}'`;
      await ready(fragmentCondition);
      await ready(`(() => {
        const target = document.getElementById('${id}');
        const r = target.getBoundingClientRect();
        return r.top >= 0 && r.top < innerHeight && Number(getComputedStyle(target.parentElement).opacity) === 1;
      })()`);
      if (!mobile) {
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        await ready(`document.activeElement.id === '${field}'`);
      }
      await cdp.send("Page.navigate", { url: "about:blank" });
      await ready("location.href === 'about:blank'");
      await cdp.send("Page.navigate", { url: BASE + "join.html#" + id });
      await ready(fragmentCondition);
      verified.push(id);
    }
    await cdp.send("Page.navigate", { url: BASE + "join.html" });
    await ready("location.pathname.endsWith('/join.html') && !location.hash && document.readyState === 'complete' && !document.activeElement.matches('#waitForm, #partnerForm')");
    const returnPoint = await cdp.eval(`(() => {
      const link = document.querySelector("page-pager a.n");
      if (!link || link.getAttribute("href") !== "index.html" ||
          link.querySelector(".k")?.textContent !== "Return to start →" ||
          link.querySelector(".t")?.textContent !== "Threshold") return null;
      link.scrollIntoView({ block: "center", behavior: "instant" });
      if (!${mobile}) link.focus({ preventScroll: true });
      const r = link.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return link.contains(document.elementFromPoint(x, y)) &&
        (${mobile} || document.activeElement === link) ? { x, y } : null;
    })()`);
    if (!returnPoint) throw new Error("final Join pager does not offer a usable return to Threshold");
    if (mobile) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [returnPoint] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    }
    await ready("location.pathname.endsWith('/index.html') && !location.hash && !!document.querySelector('#threshold')");
    return { width, mobile, verified, returnedToThreshold: true };
  }
  const joinDesktop = await verifyJoinLinks(1440, 1000);
  const joinMobile = await verifyJoinLinks(390, 844);

  async function verifyPortal(width, height) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width, height, deviceScaleFactor: 1, mobile: width < 800,
    });
    await cdp.send("Page.navigate", { url: BASE });
    let portalReady = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        portalReady = await cdp.eval('document.readyState === "complete" && !!document.querySelector(".trai-v5-launcher") && !!document.querySelector("[data-world-id=califia]")');
      } catch {}
      if (portalReady) break;
      await sleep(250);
    }
    if (!portalReady) throw new Error("world portal not initialized");
    const portal = await cdp.eval(`(() => {
      const launcher = document.querySelector(".trai-v5-launcher");
      const initialUrl = location.href;
      launcher.click();
      const dialog = document.querySelector("dialog[open]");
      const select = dialog?.querySelector("[data-world-id=califia]");
      select?.focus({preventScroll:true});
      select?.click();
      const detail = dialog?.querySelector(".trai-v5-detail");
      const primary = dialog?.querySelector(".trai-v5-head .trai-v5-enter");
      const shell = dialog?.querySelector(".trai-v5-shell");
      const newTab = detail?.querySelector("a.trai-v5-newtab[href]");
      const isHittable = () => {
        if (!primary || primary.hidden) return false;
        const r = primary.getBoundingClientRect();
        return r.width > 0 && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight &&
          primary.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      };
      const report = {
        opened: !!dialog,
        selected: detail?.querySelector("h3")?.textContent.includes("Queen Califia"),
        selectionOnly: !!select && document.activeElement === select && location.href === initialUrl,
        briefing: detail?.querySelector("details summary")?.textContent === "Function briefing" && !!detail.querySelector("details p")?.textContent.trim(),
        status: !!detail?.querySelector(".trai-v5-detail__status")?.textContent.trim(),
        navigable: dialog?.querySelectorAll(".trai-v5-enter").length === 1 &&
          primary?.textContent === "Enter Queen Califia" && isHittable() &&
          newTab?.href === "https://heruahmose.github.io/QueenCalifia-CyberAI/" && newTab?.target === "_blank",
        memoryAbsent: !detail?.querySelector(".trai-v5-detail__memory"),
      };
      if (shell) shell.scrollTop = shell.scrollHeight;
      report.scrollPersistent = isHittable();
      report.noHorizontalOverflow = !!shell && shell.scrollWidth <= shell.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth + 1;
      dialog?.querySelector(".trai-v5-close")?.click();
      report.closed = !!dialog && !dialog.open && !isHittable();
      return report;
    })()`);
    if (!Object.values(portal).every(Boolean))
      throw new Error("world portal contract " + width + " " + JSON.stringify(portal));
    return portal;
  }
  const portal = await verifyPortal(1440, 1000);
  const portalMobile = await verifyPortal(390, 844);
  const portalCompact = await verifyPortal(320, 844);
  console.log("BLUEGOLD_WORLD_PORTAL=PASS (320, 390, 1440)");
  const chapterOpenings = [];
  for (const width of [320, 390, 1440]) {
    const mobile = width < 768;
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width, height: mobile ? 844 : 1000, deviceScaleFactor: 1, mobile
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: mobile ? "reduce" : "no-preference" }]
    });
    const pages = width === 320 ? ["organism", "join"] : ["index", "product", "layers", "science", "organism", "mission", "join"];
    for (const page of pages) {
      const url = BASE + page + ".html";
      await cdp.send("Page.navigate", { url });
      let ready = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        try {
          ready = await cdp.eval(`location.href === ${JSON.stringify(url)} &&
            document.readyState === "complete" &&
            !!document.querySelector(".chapter-opening__controls:not([hidden])")`);
        } catch {}
        if (ready) break;
        await sleep(250);
      }
      if (!ready) throw new Error("chapter opening missing: " + page + " " + width);
      const state = await cdp.eval(`(async () => {
        const chapter = document.querySelector("[data-chapter-opening]");
        const controls = [...chapter.querySelectorAll("button")];
        const initial = chapter.querySelector(".chapter-opening__frame img");
        await initial.decode();
        const second = controls[1];
        second.focus({preventScroll:true});
        second.click();
        for (let attempt = 0; attempt < 40 && second.getAttribute("aria-pressed") !== "true"; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        const image = chapter.querySelector(".chapter-opening__frame img");
        const credit = chapter.querySelector(".chapter-opening__credit");
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        return {
          active: controls.length === 3 &&
            controls.filter(button => button.getAttribute("aria-pressed") === "true").length === 1 &&
            second.getAttribute("aria-pressed") === "true",
          photo: image !== initial && image.complete && image.naturalWidth > 0 &&
            image.alt === second.dataset.photoAlt,
          credit: credit.hash === "#" + second.dataset.photoKey,
          focus: document.activeElement === second,
          quiet: window.__bgAudioProbe.contexts === 0,
          motion: reduced ? !chapter.querySelector(".chapter-opening__ghost") :
            !!chapter.querySelector(".chapter-opening__ghost[aria-hidden=true]"),
          contained: (${width} >= 768 || document.documentElement.clientWidth === ${width}) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
        };
      })()`);
      if (!Object.values(state).every(Boolean))
        throw new Error("chapter opening contract " + page + " " + width + " " + JSON.stringify(state));
      chapterOpenings.push({ page, width, ...state });
    }
  }
  console.log("BLUEGOLD_CHAPTER_OPENINGS=PASS (16 route/viewports)");
  const layerAtlas = [];
  const expectedLayerIndexes = ["Φ-1","Φ-0","Φ-2","Φ-3","Φ-5","Φ-8","Φ-13","Veil","Φ-21"];
  for (const width of [320,390,768,1440,3840]) {
    const mobile = width < 500;
    await cdp.send("Emulation.setDeviceMetricsOverride",{width,height:width===320?568:mobile?844:1000,deviceScaleFactor:1,mobile});
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:mobile});
    await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await cdp.send("Page.navigate",{url:BASE+"layers.html"});
    for(let i=0;i<60;i++){
      if(await cdp.eval("location.pathname.endsWith('/layers.html') && document.querySelectorAll('.phi-node').length === 9").catch(()=>false))break;
      await sleep(100);
    }
    const shapes = new Set();
    for(let index=0;index<9;index++){
      const point=await cdp.eval(`(() => {const n=document.querySelectorAll('.phi-node')[${index}];n.focus({preventScroll:true});n.scrollIntoView({block:'center'});const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await sleep(100);
      if(mobile){
        await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
        await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      }else{
        await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32});
        await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
      }
      const state=await cdp.eval(`(() => {const nodes=[...document.querySelectorAll('.phi-node')],a=document.querySelector('.layer-atlas').getBoundingClientRect(),p=[...document.querySelectorAll('.pnl')],n=nodes[${index}];return {
        index:document.querySelector('#phiIndex').textContent.split(' / ')[0],
        name:document.querySelector('#phiName').textContent===n.querySelector('.node-name').textContent,
        cue:document.querySelector('#phiCue').textContent===p[${index}].querySelector('.myth').textContent,
        active:n.getAttribute('aria-pressed')==='true'&&nodes.filter(x=>x.getAttribute('aria-pressed')==='true').length===1,
        expanded:!p[${index}].inert&&p.filter(x=>x.inert).length===8&&p[${index}].previousElementSibling.getAttribute('aria-expanded')==='true',
        fit:nodes.every(b=>{const r=b.getBoundingClientRect(),t=b.querySelector('.node-name');return r.left>=a.left&&r.right<=a.right&&r.top>=a.top&&r.bottom<=a.bottom&&r.height>=44&&t.scrollWidth<=t.clientWidth+1;}),
        overflow:document.documentElement.scrollWidth>innerWidth+1,
        cueVisible:innerWidth>=500||(()=>{const c=document.querySelector('#phiCue').getBoundingClientRect(),h=document.querySelector('.nav').getBoundingClientRect();return c.top>=h.bottom&&c.bottom<=innerHeight+1;})(),
        shape:document.querySelector('#phiInsignia svg').innerHTML
      };})()`);
      if(state.index!==expectedLayerIndexes[index]||!state.name||!state.cue||!state.active||!state.expanded||!state.fit||state.overflow||!state.cueVisible||!state.shape)throw Error("Phi atlas layer "+width+"/"+index+" "+JSON.stringify(state));
      shapes.add(state.shape);
    }
    if(shapes.size!==9)throw Error("Phi atlas distinct vector symbols "+width);
    if(mobile){
      const point=await cdp.eval(`(() => {const b=document.querySelector('#phiChoose');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      if(!await cdp.eval(`(() => {const n=document.querySelectorAll('.phi-node')[8],r=n.getBoundingClientRect(),h=document.querySelector('.nav').getBoundingClientRect();return document.activeElement===n&&r.top>=h.bottom&&r.bottom<=innerHeight+1;})()`))throw Error("Phi atlas choose focus "+width);
    }
    await cdp.eval("document.querySelector('#phiDetail').focus();document.querySelector('#phiDetail').click()");
    if(!await cdp.eval("document.activeElement===document.querySelectorAll('.lyr')[8]"))throw Error("Phi atlas detail focus");
    layerAtlas.push({width,layers:9,uniqueVectors:9,detailFocus:true});
  }
  await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:false});
  console.log("BLUEGOLD_PHI_ATLAS=PASS (45 visual/interaction checks)");
  // Real keyboard events exercise the first skip link on every authored public page.
  const skipLinks = [];
  for (const width of [1440, 390]) {
    for (const path of width === 1440
      ? ["", "product.html", "layers.html", "science.html", "organism.html", "mission.html", "join.html"]
      : [""]) {
      await cdp.send("Emulation.setDeviceMetricsOverride",{width,height:width===390?844:1000,deviceScaleFactor:1,mobile:width===390});
      await cdp.send("Page.navigate",{url:BASE+path});
      let ready = false;
      for (let attempt=0;attempt<40;attempt++) {
        try {
          ready=await cdp.eval(`location.href===${JSON.stringify(BASE+path)} && document.readyState==="complete" && !!document.querySelector('a.sr[href="#main"]')`);
        } catch {}
        if (ready) break;
        await sleep(250);
      }
      if (!ready) throw Error("Skip link page did not settle "+path);
      await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      const focused=await cdp.eval(`(() => {
        const link=document.querySelector('a.sr[href="#main"]'),r=link.getBoundingClientRect(),s=getComputedStyle(link);
        return {focused:document.activeElement===link,visible:link.matches(":focus-visible"),width:r.width,height:r.height,
          inViewport:r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth,
          hit:link.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),
          clip:s.clip,foreground:s.color,background:s.backgroundColor};
      })()`);
      if (!focused.focused||!focused.visible||focused.width<44||focused.height<24||!focused.inViewport||!focused.hit||focused.clip!=="auto"||
          focused.foreground!=="rgb(8, 7, 10)"||focused.background!=="rgb(240, 196, 99)")
        throw Error("Skip link focus visibility "+width+"/"+path+" "+JSON.stringify(focused));
      await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
      await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
      let activated=false;
      for(let attempt=0;attempt<20;attempt++){
        if(await cdp.eval('location.hash==="#main" && !!document.querySelector("main#main")')){activated=true;break;}
        await sleep(50);
      }
      if(!activated) throw Error("Skip link navigation "+width+"/"+path);
      skipLinks.push({width,path,focused,activated});
    }
  }
  console.log("BLUEGOLD_SKIP_LINK_KEYBOARD=PASS ("+skipLinks.length+" page/viewport checks)");
  // Short landscape and tablet credit links must remain pointer-reachable:
  // their caption must not sit in a lower stacking context than the text wrap.
  const mastheadCredits = [];
  for (const [width,height] of [[768,1024],[844,390]]) {
    await cdp.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:true});
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
    for (const path of ["product.html","layers.html","organism.html","science.html","mission.html","join.html"]) {
      await cdp.send("Page.navigate",{url:BASE+path});
      let ready=false;
      for(let attempt=0;attempt<40;attempt++){
        try{ready=await cdp.eval(`location.href===${JSON.stringify(BASE+path)} && document.readyState==="complete" && !!document.querySelector('.mast-plate figcaption a')`);}catch{}
        if(ready)break;
        await sleep(250);
      }
      if(!ready)throw Error("Masthead credits page did not settle "+path);
      const count=await cdp.eval("document.querySelectorAll('.mast-plate figcaption a').length");
      if(count!==(path==="product.html"?2:3))throw Error("Masthead credit coverage "+path);
      for(let index=0;index<count;index++){
        const state=await cdp.eval(`(async()=>{const a=document.querySelectorAll('.mast-plate figcaption a')[${index}];
          a.scrollIntoView({block:'center',inline:'center',behavior:'instant'});a.focus({preventScroll:true});
          await new Promise(ok=>requestAnimationFrame(ok));const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
          window.__mastheadCreditProof=null;
          a.addEventListener('click',event=>{window.__mastheadCreditProof={trusted:event.isTrusted,href:a.href,prevented:event.defaultPrevented};event.preventDefault();},{once:true});
          return{x,y,href:a.href,focused:document.activeElement===a,hit:a.contains(document.elementFromPoint(x,y)),inViewport:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight};
        })()`);
        if(!state.focused||!state.hit||!state.inViewport)throw Error("Masthead credit obstructed "+width+"/"+path+"/"+index+" "+JSON.stringify(state));
        await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:state.x,y:state.y}]});
        await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        await sleep(50);
        const proof=await cdp.eval("window.__mastheadCreditProof");
        if(!proof?.trusted||proof.prevented||proof.href!==state.href)throw Error("Masthead credit activation "+path+"/"+index);
        mastheadCredits.push({width,height,path,index,href:state.href,focused:state.focused,hit:state.hit,trusted:proof.trusted});
      }
    }
  }
  await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:false});
  console.log("BLUEGOLD_MASTHEAD_CREDITS=PASS ("+mastheadCredits.length+" native touch checks)");
  const report = {
    mastheadCredits,
    skipLinks,
    layerAtlas,
    chapterOpenings,
    joinDesktop,
    joinMobile,
    portal,
    portalMobile,
    portalCompact,
    productMobile,
    productTablet,
    productDesktop,
    cinematicDesktop,
    cinematicMobile,
    initial,
    enabled,
    hover: { before, after },
    muted: { before: mutedBefore, after: mutedAfter },
    reduced,
    failures: 0,
  };
  await fs.writeFile(
    "bluegold-experience-audit.json",
    JSON.stringify(report, null, 2)
  );
  console.log("BLUEGOLD_EXPERIENCE_RUNTIME=PASS");
  console.log(JSON.stringify(report));
} finally {
  cdp.close();
}
