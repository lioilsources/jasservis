"""Only the four synthetic fixtures in the demo may be used here."""
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def log_message(self, *_):
        pass


def check_page(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 840})
    page.set_default_timeout(12000)
    unexpected, errors = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: unexpected.append(r.method) if
            r.method != "GET" or not r.url.startswith(origin + "/") else None)
    page.goto(origin + "/sprava-ukazka/")
    page.locator("a[href='import/']").click()
    expect(page.locator("h1")).to_have_text("Kontrola dokladů")
    baseline = page.evaluate("JSON.stringify([localStorage,sessionStorage])")

    def fit():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width

    def demo(case, success):
        page.locator(f'[data-demo="{case}"]').click()
        page.wait_for_function("() => !!document.getElementById('status').className",timeout=25000)
        if success and page.locator("#status").get_attribute("class") != "ok":
            print(page.locator("#status").inner_text(), errors, flush=True)
            page.evaluate("""async () => {
                const {readPDF} = await import(new URL('reader.mjs', location.href).href);
                for (const [file,invoice] of [['faktura',true],['servis',false]]) {
                    const response = await fetch('vzory/'+file+'.pdf',{cache:'no-store',redirect:'error'});
                    await readPDF(new Blob([await response.arrayBuffer()],{type:'application/pdf'}),invoice);
                }
            }""")
        expect(page.locator("#status")).to_have_class("ok" if success else "bad")
        expect(page.locator("#preview")).to_be_hidden()
        fit()

    fit()
    demo("match", True)
    expect(page.locator("#prepare")).to_be_disabled()
    page.locator("#recipient").check()
    page.locator("#prepare").click()
    expect(page.locator("#preview")).to_be_visible()
    expect(page.locator("#preview h3")).to_have_text(["Servisní knížka", "Faktury za opravy"])
    expect(page.locator("#open-book")).to_be_visible()
    fit()
    for case, key in [("vin", "VIN"), ("amount", "K úhradě")]:
        demo(case, False)
        expect(page.locator(".mismatch b")).to_contain_text(key)
        expect(page.locator("#handover")).to_be_hidden()
    # Change only the text layer in memory. A name prefix must not match.
    result = page.evaluate("""async () => {
        const {readPDF} = await import(new URL('reader.mjs', location.href).href);
        const pdf = await readPDF(await (await fetch('vzory/faktura.pdf')).blob(), true);
        pdf.text = pdf.text.replace('firma 52', 'firma 521');
        return ImportCheck.compare(pdf, null, true).issues.map(i => i.key);
    }""")
    assert result == ['recipient'], result
    demo("single", True)
    expect(page.locator("#recipient")).not_to_be_checked()
    page.locator("#recipient").check()
    page.locator("#prepare").click()
    expect(page.locator("#book")).to_have_text("Bez nového záznamu")
    expect(page.locator("#open-book")).to_be_hidden()

    samples = root / "sprava-ukazka/import/vzory"
    page.locator("#invoice").set_input_files(samples / "faktura.pdf")
    expect(page.locator("#preview")).to_be_hidden()
    expect(page.locator("#check-files")).to_be_disabled()
    page.locator("#service").set_input_files(samples / "servis.pdf")
    page.locator("#check-files").click()
    expect(page.locator("#status")).to_have_class("ok")
    expect(page.locator("#handover")).to_be_hidden()
    expect(page.locator("#comparison")).not_to_contain_text("TMBTEST0000000001")
    page.locator("#service").set_input_files(samples / "jiny-vuz.pdf")
    expect(page.locator("#result")).to_be_hidden()
    page.locator("#check-files").click()
    expect(page.locator("#status")).to_have_class("bad")
    page.locator("#without").check()
    expect(page.locator("#service")).to_be_disabled()
    page.locator("#check-files").click()
    expect(page.locator("#status")).to_have_class("ok")
    page.locator("#invoice").set_input_files(samples / "servis.pdf")
    page.locator("#check-files").click()
    expect(page.locator("#status")).to_have_class("bad")
    expect(page.locator("#status")).to_contain_text("ISDOC")
    page.locator("#invoice").set_input_files({"name":"test.pdf","mimeType":"application/pdf","buffer":b"invalid"})
    page.locator("#check-files").click()
    expect(page.locator("#status")).to_have_class("bad")
    expect(page.locator("#result")).to_be_hidden()
    page.locator("#clear").click()
    expect(page.locator("#invoice")).to_have_value("")
    expect(page.locator("#status")).to_be_hidden()
    assert baseline == page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    assert not unexpected, unexpected
    assert not errors, errors
    page.close()
    print(f"Import PDF {width}px OK – shoda, VIN, částka, bez DSP, změna, chybějící ISDOC, vadný soubor", flush=True)


root = Path(os.getenv("ADVISOR_WEBROOT",Path(__file__).resolve().parents[1])).resolve()
engine = sys.argv[1]
with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=str(root))) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()))
            for width in (320,390,1280):
                check_page(browser, f"http://127.0.0.1:{server.server_port}", width)
            browser.close()
    finally:
        server.shutdown()
