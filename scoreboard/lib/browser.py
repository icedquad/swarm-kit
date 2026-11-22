#!/usr/bin/env python3
"""Look at a page the way a person would: headless system Chrome through Python Playwright.

Used by browser.mjs:   python3 browser.py <job.json>    prints one line of JSON
                       python3 browser.py --check       prints {"available": true|false, "why": "..."}

Job: { "url": "...", "name": "landing", "shotsDir": "/abs/path", "fullPage": false, "waitFor": "css selector",
       "settleMs": 300, "timeoutMs": 15000,
       "viewports": [ {"name": "phone", "width": 390, "height": 844}, {"name": "desktop", "width": 1440, "height": 900} ] }
Result: { "ok": true, "views": [ { "viewport", "shot", "status", "title", "consoleErrors": [], "pageErrors": [],
          "failedRequests": [], "lcp_ms", "cls", "scrollsSideways" } ] }
If Playwright or Chrome is missing: { "ok": false, "unavailable": true, "error": "why" }.
"""
import json, os, shutil, sys

CHROMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
           "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]

METRICS_JS = """
window.__sb = { lcp: 0, cls: 0 };
try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__sb.lcp = Math.max(window.__sb.lcp, e.renderTime || e.loadTime || e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__sb.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
"""


def out(obj):
    print(json.dumps(obj))
    sys.exit(0)


ARGS = ["--disable-background-networking", "--no-first-run", "--disable-component-update"]


def launch(p):
    errors = []
    try:
        return p.chromium.launch(channel="chrome", headless=True, args=ARGS)
    except Exception as e:
        errors.append(str(e).split("\n")[0])
    for c in CHROMES:
        path = c if os.path.isabs(c) else shutil.which(c)
        if path and os.path.exists(path):
            try:
                return p.chromium.launch(executable_path=path, headless=True, args=ARGS + ["--no-sandbox"])
            except Exception as e:
                errors.append(str(e).split("\n")[0])
    try:
        return p.chromium.launch(headless=True, args=ARGS)
    except Exception as e:
        errors.append(str(e).split("\n")[0])
    raise RuntimeError("no Chrome could be started: " + "; ".join(errors)[:300])


def main():
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        out({"ok": False, "unavailable": True, "available": False, "error": "Python Playwright is not installed (pip install playwright)", "why": "Python Playwright is not installed (pip install playwright)"})
    if len(sys.argv) < 2:
        out({"ok": False, "error": "usage: browser.py <job.json> | --check"})
    with sync_playwright() as p:
        try:
            browser = launch(p)
        except Exception as e:
            out({"ok": False, "unavailable": True, "available": False, "error": str(e), "why": str(e)})
        if sys.argv[1] == "--check":
            browser.close()
            out({"available": True, "why": ""})
        job = json.load(open(sys.argv[1]))
        views = []
        for vp in job.get("viewports") or [{"name": "desktop", "width": 1440, "height": 900}]:
            ctx = browser.new_context(viewport={"width": vp["width"], "height": vp["height"]}, device_scale_factor=vp.get("scale", 1),
                                      is_mobile=bool(vp.get("mobile", vp["width"] < 600)), has_touch=bool(vp.get("mobile", vp["width"] < 600)))
            ctx.add_init_script(METRICS_JS)
            page = ctx.new_page()
            v = {"viewport": vp.get("name") or f'{vp["width"]}x{vp["height"]}', "shot": None, "status": 0, "title": "", "consoleErrors": [], "pageErrors": [], "failedRequests": [], "lcp_ms": None, "cls": None, "scrollsSideways": False}
            page.on("console", lambda m, v=v: v["consoleErrors"].append(m.text[:200]) if m.type == "error" else None)
            page.on("pageerror", lambda e, v=v: v["pageErrors"].append(str(e)[:200]))
            page.on("response", lambda r, v=v: v["failedRequests"].append(f"{r.status} {r.url[:120]}") if r.status >= 400 and r.url != job["url"] else None)
            try:
                resp = page.goto(job["url"], wait_until="load", timeout=job.get("timeoutMs", 15000))
                v["status"] = resp.status if resp else 0
                if job.get("waitFor"):
                    page.wait_for_selector(job["waitFor"], timeout=job.get("timeoutMs", 15000))
                page.wait_for_timeout(job.get("settleMs", 300))
                v["title"] = page.title()
                m = page.evaluate("() => ({ lcp: window.__sb ? window.__sb.lcp : 0, cls: window.__sb ? window.__sb.cls : 0, wide: document.documentElement.scrollWidth > window.innerWidth + 1 })")
                v["lcp_ms"] = round(m["lcp"]) if m["lcp"] else None
                v["cls"] = round(m["cls"], 4)
                v["scrollsSideways"] = bool(m["wide"])
                if job.get("shotsDir"):
                    os.makedirs(job["shotsDir"], exist_ok=True)
                    shot = os.path.join(job["shotsDir"], f'{job.get("name", "page")}-{v["viewport"]}.png')
                    page.screenshot(path=shot, full_page=bool(job.get("fullPage")))
                    v["shot"] = shot
            except Exception as e:
                v["error"] = str(e).split("\n")[0][:300]
            views.append(v)
            ctx.close()
        browser.close()
        out({"ok": True, "views": views})


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        out({"ok": False, "error": str(e)[:300]})
