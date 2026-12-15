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


def check_home(page, home):
    expect(page).to_have_url(home)
    expect(page.locator("#start nav a strong")).to_have_text(["Rychlá pomoc", "Rady pro řidiče", "Můj vůz"])
    expect(page.locator("#start nav a")).to_have_count(3)
    expect(page.locator("body > header, body > footer, #app-reader")).to_have_count(0)
    expect(page.locator('link[rel="manifest"]')).to_have_attribute("href", "app.webmanifest")
    for choice in page.locator("#start nav a").all():
        box = choice.bounding_box()
        assert box["height"] >= 72 and box["y"] + box["height"] <= 820, box
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def check_reader(page, home, section, active=False):
    page.locator(f'a[href="#{section}"]').click()
    expect(page.locator('#app-reader')).to_be_visible(timeout=12000)
    frame = page.frame_locator('#app-reader')
    expect(frame.locator('body > header')).to_be_hidden()
    expect(frame.locator('body > footer')).to_be_hidden()
    expect(frame.locator('#vyhody-aktivace')).to_be_hidden()
    if section == "pomoc":
        for number in ("112", "1224"):
            expect(frame.locator(f'.urgent-grid a[href="tel:{number}"]')).to_be_visible()
        expect(frame.locator('#kde-stojim')).to_be_visible()
        expect(frame.locator('.warning-symbol-grid .warning-symbol')).to_have_count(6)
    else:
        expect(frame.locator("#warning-query")).to_be_editable()
        frame.locator(".js-assistant").first.click()
        expect(frame.locator("#ask-text")).to_be_editable()
        expect(frame.locator(".advisor-shortcuts")).to_be_hidden()
        if active:
            expect(frame.locator(".js-voice")).to_be_visible()
            assert not frame.locator("body").evaluate("() => !!window.startedMicrophone")
        else:
            expect(frame.locator(".js-voice")).to_have_count(0)
        frame.locator("#advisor .close-advisor").click()
    page.locator(".top a").click()
    check_home(page, home)


def check_page(page, title):
    expect(page.locator("h1:visible")).to_have_text(title)
    expect(page.locator(".sample")).to_have_text("Ukázková data")
    expect(page.locator(".vin")).to_have_text("TMB••••••••123456")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), title
    assert page.evaluate("Array.from(document.images).every(i => i.naturalWidth > 0)"), title


def check_size(browser, home, width):
    mobile = width < 500
    page = browser.new_page(viewport={"width": width, "height": 820},
                            is_mobile=mobile, has_touch=mobile)
    page.set_default_timeout(12000)
    car = urljoin(home, "muj-vuz/")
    calls = []
    page.on("request", lambda r: calls.append(r.url) if r.method == "POST" else None)
    page.add_init_script("""
        Object.defineProperty(window, 'SpeechRecognition', {
            value:class {start() {window.startedMicrophone=true;}}
        });
    """)
    page.goto(home)
    check_home(page, home)
    manifest = page.request.get(urljoin(home, "app.webmanifest")).json()
    assert manifest["start_url"] == manifest["scope"] == manifest["id"] == "./"
    for icon in manifest["icons"]:
        assert page.request.get(urljoin(home, icon["src"])).ok
    check_reader(page, home, "pomoc")
    check_reader(page, home, "rady")
    page.locator(".vehicle").click()
    expect(page).to_have_url(car)
    expect(page.locator("#intro button")).to_have_text("Aktivovat Můj vůz")
    expect(page.locator("#vehicle")).to_be_hidden()
    page.locator("#activate").click()
    expect(page.locator("#vehicle")).to_be_visible()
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
        expect(page).to_have_url(car)
    page.locator(".bar .back").click()
    check_home(page, home)
    expect(page.locator("#access")).to_have_text("Ukázka aktivní")
    check_reader(page, home, "rady", active=True)
    page.locator(".vehicle").click()
    page.locator("#demo-exit").click()
    check_home(page, home)
    expect(page.locator("#access")).to_have_text("Po aktivaci")
    page.goto(urljoin(car, "faktury-za-opravy.html"))
    expect(page).to_have_url(car)
    expect(page.locator("#intro")).to_be_visible()
    assert not calls, calls
    assert not page.evaluate("""async () => (await Promise.all((await caches.keys()).map(async n =>
      (await (await caches.open(n)).keys()).some(r=>r.url.includes('/muj-vuz/'))))).some(Boolean)""")
    page.close()
    print(f"Můj vůz OK – {width}px, tři volby, pomoc bez aktivace, dvě dlaždice, tři PDF, hlas, návrat a ukončení", flush=True)


root = Path(os.getenv("ADVISOR_WEBROOT", Path(__file__).resolve().parents[1])).resolve()
engine = sys.argv[1]
with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(root))) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()))
            for width in (320, 390, 430, 1280):
                check_size(browser, f"http://127.0.0.1:{server.server_port}/aplikace/", width)
            browser.close()
    finally:
        server.shutdown()
