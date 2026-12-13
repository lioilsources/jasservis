"""Check the two vehicle tiles, visit records and fictional documents."""
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def check_manifest(page):
    link = page.locator('link[rel="manifest"]')
    expect(link).to_have_attribute("crossorigin", "use-credentials")
    assert urljoin(page.url, link.get_attribute("href")) == urljoin(page.url, "../pomoc/rychla-pomoc.webmanifest")


def check_page(page, title):
    check_manifest(page)
    expect(page.locator("h1")).to_have_text(title)
    expect(page.locator(".sample")).to_have_text("Ukázková data")
    expect(page.locator(".vin")).to_have_text("TMB••••••••123456")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), title
    assert page.evaluate("Array.from(document.images).every(i => i.naturalWidth > 0)"), title


def check_size(browser, home, width):
    mobile = width < 500
    page = browser.new_page(viewport={"width": width, "height": 820},
                            is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(12000)
    hub = urljoin(home, "../kontrolky-a-vystrazna-hlaseni/")
    help_url = urljoin(home, "../pomoc/")
    activation = help_url + "#vyhody-aktivace"
    calls = []
    page.on("request", lambda r: calls.append(r.url) if r.method == "POST" else None)
    page.add_init_script("""
        Object.defineProperty(window, 'SpeechRecognition', {
            value:class {start() {window.startedMicrophone=true;}}
        });
    """)
    page.goto(hub + "?app-test=1", wait_until="domcontentloaded")
    check_manifest(page)
    expect(page.locator(".app-switch a")).to_have_text(["Rady pro řidiče","Můj vůz"])
    expect(page.locator(".app-switch [data-car-link]")).to_have_attribute("href", activation)
    if width == 390:
        page.locator(".js-assistant").first.click()
        expect(page.locator(".js-voice")).to_have_count(0)
        expect(page.locator("#ask-text")).to_be_editable()
        page.locator("#preview-activation-link").click()
    else:
        page.locator(".app-switch [data-car-link]").click()
    expect(page).to_have_url(activation)
    check_manifest(page)
    expect(page.locator("#demo-code")).to_have_value("JS-DEMO")
    expect(page.locator('#demo-access button')).to_be_visible()
    expect(page.locator('.urgent-grid a[href="tel:112"]')).to_be_visible()
    expect(page.locator('.urgent-grid a[href="tel:1224"]')).to_be_visible()
    page.locator("#demo-code").fill("BAD")
    page.locator("#demo-access button").click()
    expect(page.locator("#demo-status")).to_contain_text("JS-DEMO")
    expect(page).to_have_url(activation)
    page.locator("#demo-code").fill("JS-DEMO")
    page.locator("#demo-access button").click()
    expect(page).to_have_url(home)
    page.reload()
    expect(page.locator(".vehicle-stk")).to_contain_text("18. 10. 2027")
    names = ["Servisní knížka", "Faktury za opravy"]
    check_page(page, "Můj vůz")
    expect(page.locator(".tiles a")).to_have_count(2)
    expect(page.locator(".tiles a strong")).to_have_text(names)
    visits = []
    for index, name in enumerate(names):
        tile = page.locator(".tiles a").nth(index)
        box = tile.bounding_box()
        assert box["height"] >= 48 and box["y"] + box["height"] <= 820, box
        tile.tap() if mobile else tile.click()
        page.wait_for_load_state()
        check_page(page, name)
        dates = page.locator("article time").all_text_contents()
        assert len(dates) == 2
        if index == 0:
            visits = dates
        else:
            assert visits == dates
        actions = page.locator(".actions")
        expect(actions).to_have_count(index + 1)
        for group in actions.all():
            href = group.locator('a[target="_blank"]').get_attribute("href")
            assert href.startswith("ukazka-faktura-" if index else "ukazka-plan")
            expect(group.locator("a[download]")).to_have_attribute("href", href)
            response = page.request.get(urljoin(page.url, href))
            assert response.ok and response.body().startswith(b"%PDF-")
        page.get_by_role("link", name="Můj vůz").click()
        expect(page).to_have_url(home)
    page.locator(".app-switch a").first.click()
    expect(page).to_have_url(hub)
    expect(page.locator(".app-switch [data-car-link]")).to_have_attribute("href", home)
    page.locator(".js-assistant").first.click()
    expect(page.locator(".js-voice")).to_be_visible()
    assert not page.evaluate("!!window.startedMicrophone")
    page.locator("#advisor .close-advisor").click()
    page.locator(".app-switch [data-car-link]").click()
    expect(page).to_have_url(home)
    page.locator('.demo-controls a').click()
    expect(page).to_have_url(help_url)
    expect(page.locator('#demo-access [data-start]')).to_be_hidden()
    page.locator(".app-switch [data-car-link]").click()
    expect(page).to_have_url(home)
    page.locator("#demo-exit").click()
    expect(page).to_have_url(activation)
    expect(page.locator("#demo-code")).to_be_visible()
    assert not calls, calls
    assert not page.evaluate("""async () => (await Promise.all((await caches.keys()).map(async n =>
      (await (await caches.open(n)).keys()).some(r=>r.url.includes('/muj-vuz/'))))).some(Boolean)""")
    page.close()
    print(f"Můj vůz OK – {width}px, aktivace, dvě dlaždice, tři PDF, hlas, návrat a ukončení", flush=True)


root = Path(os.getenv("ADVISOR_WEBROOT", Path(__file__).resolve().parents[1])).resolve()
engine = sys.argv[1]
with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(root))) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()))
            for width in (320, 390, 430, 1280):
                check_size(browser, f"http://127.0.0.1:{server.server_port}/muj-vuz/", width)
            browser.close()
    finally:
        server.shutdown()
