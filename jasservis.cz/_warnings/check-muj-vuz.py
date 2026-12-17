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


def check_page(page, title):
    expect(page.locator("h1")).to_have_text(title)
    expect(page.locator(".sample")).to_have_text("Ukázková data")
    expect(page.locator(".vin")).to_have_text("TMB••••••••123456")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), title
    assert page.evaluate("Array.from(document.images).every(i => i.naturalWidth > 0)"), title


def check_size(browser, home, width):
    mobile = width < 500
    page = browser.new_page(viewport={"width": width, "height": 820},
                            is_mobile=mobile, has_touch=mobile)
    page.goto(home)
    names = ["Servisní knížka", "Faktury za opravy"]
    check_page(page, "Můj vůz")
    expect(page.locator("a")).to_have_count(2)
    expect(page.locator("nav a strong")).to_have_text(names)
    visits = []
    for index, name in enumerate(names):
        tile = page.locator("nav a").nth(index)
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
    page.close()
    print(f"Můj vůz OK – {width}px, dvě dlaždice, shodné návštěvy a tři PDF")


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
