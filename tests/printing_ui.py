"""Browser checks against disposable demo data. Requires frontend npm ci, Playwright, Pillow and pdftoppm."""
import base64
import csv
import io
import os
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

from PIL import Image
from playwright.sync_api import sync_playwright

PORT = os.getenv("TEST_PORT", "18191")
assert PORT.isdigit()
ROOT = "http://127.0.0.1:" + PORT


def button(page, text):
    return page.get_by_role("button", name=text, exact=True)


def login(page):
    page.goto(ROOT + "/login")
    page.get_by_placeholder("输入账号").fill("admin")
    page.get_by_placeholder("输入密码").fill(os.getenv("DEMO_PASSWORD", "iCode2026!"))
    button(page, "继续").click()
    page.wait_for_url(re.compile(r"/app/"))


def fits(page, selector):
    page.locator(selector).first.wait_for()
    for width in (390, 1360):
        page.set_viewport_size({"width": width, "height": 850})
        page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (page.url, width)
        assert page.evaluate("[...document.querySelectorAll('dialog[open]')].every(e=>e.scrollWidth<=e.clientWidth)")


def raster(pdf):
    assert pdf.startswith(b"%PDF-")
    data = subprocess.run(["pdftoppm", "-singlefile", "-png", "-r", "200", "-"], input=pdf,
                          stdout=subprocess.PIPE, check=True).stdout
    return Image.open(io.BytesIO(data))


def decode(page, img):
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    return page.evaluate("""async src => {
      const img = new Image()
      img.src = 'data:image/png;base64,'+src
      await img.decode()
      const canvas=document.createElement('canvas')
      canvas.width=img.width
      canvas.height=img.height
      canvas.getContext('2d').drawImage(img,0,0)
      const bitmap=new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(canvas)))
      return new ZXing.QRCodeReader().decode(bitmap).getText()
    }""", base64.b64encode(buffer.getvalue()).decode("ascii"))


def retrieve(page, kind):
    button(page, "打印与导出").click()
    page.get_by_label("输出格式").select_option(kind)
    if kind != "CSV":
        page.get_by_label("数量（最多").fill("1")
    with page.expect_download(timeout=15000) as export:
        button(page, "下载文件").click()
    button(page, "打印与导出").wait_for()
    return export.value.path().read_bytes()


def verify():
    errors = []
    with sync_playwright() as engine:
        browser = engine.chromium.launch(headless=True)
        p = browser.new_page(viewport={"width": 1360, "height": 850})
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.set_default_timeout(10000)
        login(p)
        reader = browser.new_page()
        reader.add_script_tag(path=Path(__file__).resolve().parents[1] / "frontend/node_modules/@zxing/library/umd/index.min.js")
        for slug, selector in [("batches", ".pentry"), ("replace", ".pentry"), ("labels", ".board img")]:
            p.goto(ROOT + "/app/print-" + slug)
            fits(p, selector)
        target = p.locator('.board button[title="产品名称"]')
        rect = target.bounding_box()
        x, y = rect["x"] + 28, rect["y"] + 8
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x, y - 16, steps=10)
        p.mouse.up()
        assert target.bounding_box()["y"] < rect["y"]
        print("PASS responsive pages and label designer drag")
        p.goto(ROOT + "/app/print-jobs")
        fits(p, ".pentry")
        p.get_by_label("检索印刷记录").fill("DEMO-001")
        p.get_by_label("检索印刷记录").press("Enter")
        p.locator(".pentry").filter(has_text="样单").filter(has_text="DEMO-001").first.click()
        fits(p, ".psingle")
        original = p.locator(".psingle small").first.inner_text()
        data = list(csv.reader(io.StringIO(retrieve(p, "CSV").decode("utf-8-sig"))))
        assert len(data) == 13
        outer, inner = data[1][4:6]
        assert outer.endswith("/s/" + original) and "/i/" in inner
        for kind in ("PNG", "SVG"):
            with ZipFile(io.BytesIO(retrieve(p, kind))) as archive:
                for side, expected in (("outer", outer), ("inner", inner)):
                    path = next(n for n in archive.namelist() if n.endswith("-" + side + "." + kind.lower()))
                    raw = archive.read(path)
                    if kind == "SVG":
                        encoded = reader.evaluate("""async svg => {
                          const img=new Image()
                          img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
                          await img.decode()
                          const c=document.createElement('canvas')
                          c.width=840;c.height=480
                          c.getContext('2d').drawImage(img,0,0,840,480)
                          return c.toDataURL().split(',')[1]
                        }""", raw.decode())
                        raw = base64.b64decode(encoded)
                    assert decode(reader, Image.open(io.BytesIO(raw))) == expected
            print("PASS decoded", kind, "outer and inner match manifest")
        for output in ("PDF", "PRINT"):
            if output == "PDF":
                content = retrieve(p, "PDF")
            else:
                # Capture Chromium's print media rather than a platform printer dialogue.
                p.evaluate("window.print=()=>{}")
                button(p, "打印与导出").click()
                p.get_by_label("输出格式").select_option("PRINT")
                p.get_by_label("数量（最多").fill("1")
                button(p, "打开打印窗口").click()
                p.locator("#icode-print-sheet").wait_for(state="attached")
                content = p.pdf(prefer_css_page_size=True)
            sheet = raster(content)
            f = sheet.width / 210
            for offset, expected in ((7, outer), (79, inner)):
                image = sheet.crop((offset*f, 7*f, (offset+70)*f, 47*f))
                assert decode(reader, image) == expected
            print("PASS decoded", output, "outer and inner match manifest")
        browser.close()
    assert not errors, errors


if __name__ == "__main__":
    verify()
