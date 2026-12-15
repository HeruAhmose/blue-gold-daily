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
          provenance: hero?.querySelector("figcaption")?.innerText.includes("AI-generated concept illustration"),
          links: [...(hero?.querySelectorAll("a") || [])].map(link => link.getAttribute("href")),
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

  const cinematicDesktop = await verifyCinematic("desktop", "assets/cinematic/golden-angle-desktop.webp", 1600, 900, 1440, 1000);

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
  await cdp.eval(`document.querySelector('.nav .links a')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); true`);
  await sleep(150);
  const after = await cdp.eval(`window.__bgAudioProbe.oscillators`);
  if (after <= before) throw new Error(`hover cue missing ${before}->${after}`);

  await cdp.eval(
    `document.querySelector('[data-bluegold-sound]')?.click(); true`
  );
  await sleep(150);
  const mutedBefore = await cdp.eval(`window.__bgAudioProbe.oscillators`);
  await cdp.eval(`document.querySelector('.nav .links a')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); true`);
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

  const cinematicMobile = await verifyCinematic("mobile", "assets/cinematic/golden-angle-mobile.webp", 720, 900, 390, 844);
  async function verifyProduct(name, width, height) {
    const mobile = name === "mobile";
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    await cdp.send("Page.navigate", { url: BASE + "product.html" });
    let ready = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        ready = await cdp.eval('document.readyState === "complete" && !!document.querySelector("[data-product-concept] img") && !!document.querySelector(".trai-v5-launcher")');
      } catch {}
      if (ready) break;
      await sleep(250);
    }
    if (!ready) throw new Error("product DOM readiness");
    await cdp.eval(`(async () => {
      const figure = document.querySelector("[data-product-concept]");
      await figure.querySelector("img").decode();
      figure.scrollIntoView({block:"center",behavior:"instant"});
      return true;
    })()`);
    await sleep(400);
    const state = await cdp.eval(`(() => {
      const figure = document.querySelector("[data-product-concept]");
      const img = figure.querySelector("img");
      const caption = figure.querySelector("figcaption");
      const r = caption.getBoundingClientRect();
      const rect = img.getBoundingClientRect();
      const captionVisible = r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && r.width > 0 && r.height > 0;
      const captionClear = captionVisible && [.1,.5,.9].every(x => [.25,.75].every(y => caption.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height*y))));
      return { source: img.currentSrc, ready: img.complete && img.naturalWidth > 0, width: img.naturalWidth, height: img.naturalHeight, imageWidth: rect.width, imageHeight: rect.height, captionClear, caption: caption.innerText, overflow: Math.max(0, document.documentElement.scrollWidth-document.documentElement.clientWidth), viewportWidth: innerWidth, viewportHeight: innerHeight };
    })()`);
    const png = Buffer.from((await cdp.send("Page.captureScreenshot", { format:"png",fromSurface:true,captureBeyondViewport:false })).data,"base64");
    if (png.length < 10000 || png.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" || png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw new Error("product screenshot dimensions");
    await fs.writeFile("bluegold-product-" + name + ".png",png);
    if (!state.ready || state.source !== new URL("assets/cinematic/blue-gold-product-concept-r19.webp",BASE).href || state.width !== 1672 || state.height !== 941 || Math.abs(state.imageHeight - state.imageWidth * 941 / 1672) > 2 || state.overflow > 1 || !state.captionClear || !state.caption.includes("Not a photograph of a manufactured product or a tested formulation.") || state.viewportWidth !== width || state.viewportHeight !== height) throw new Error("product " + name + " contract " + JSON.stringify(state));
    const veil = await cdp.eval(`(() => {
      const range = document.getElementById("veilRange");
      const layer = document.getElementById("veilLayer");
      const label = document.getElementById("veilPct");
      const prior = range.value;
      range.value = "75";
      range.dispatchEvent(new Event("input",{bubbles:true}));
      const result = label.textContent === "75" && Number(layer.style.opacity) === .75;
      range.value = prior;
      range.dispatchEvent(new Event("input",{bubbles:true}));
      return result;
    })()`);
    if (!veil) throw new Error("product color veil interaction");
    state.veilInteraction = veil;
    console.log("BLUEGOLD_PRODUCT_" + name.toUpperCase() + "=PASS");
    return state;
  }

  const productMobile = await verifyProduct("mobile",390,844);
  const productDesktop = await verifyProduct("desktop",1440,1000);
  const report = {
    cinematicDesktop,
    cinematicMobile,
    productDesktop,
    productMobile,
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
