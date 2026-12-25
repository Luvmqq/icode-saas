"""Run against a disposable demo. Same requirements as printing_ui.py."""
import io
from xml.etree import ElementTree as ET
from uuid import uuid4
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
from printing_ui import ROOT, button, fits, login, raster


def export(page, text):
    with page.expect_download(timeout=15000) as file:
        button(page, text).click()
    return file.value.path().read_bytes()


def verify():
    errors = []
    with sync_playwright() as engine:
        browser = engine.chromium.launch(headless=True)
        p = browser.new_page(viewport={"width": 1360, "height": 850})
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.set_default_timeout(12000)
        login(p)
        p.goto(ROOT + "/app/reports")
        fits(p, ".rtable tbody tr")
        first = p.locator(".rtable tbody tr").first.locator("td").nth(1).inner_text()
        with ZipFile(io.BytesIO(export(p, "Excel"))) as wb:
            for part in wb.infolist():
                if not part.is_dir():
                    ET.fromstring(wb.read(part))
            ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
            doc = ET.fromstring(wb.read("xl/worksheets/sheet1.xml"))
            rows = doc.findall(f"{ns}sheetData/{ns}row")
            assert len(rows) >= 2 and first in "".join(rows[1].itertext())
            assert not doc.findall(f".//{ns}f")
        sheet = raster(export(p, "PDF")).convert("L")
        assert sheet.width > sheet.height and sheet.crop((100, 350, sheet.width - 100, 520)).getextrema()[0] < 100
        print("PASS Excel worksheet content and PDF rendered detail")
        p.get_by_label("搜索记录").fill(first)
        button(p, "查询").click()
        p.locator(".rtable tbody tr").first.wait_for()
        assert first in p.locator(".rtable tbody tr").first.inner_text()
        button(p, "区域分布").click()
        p.get_by_text("区域分布示意", exact=False).wait_for()
        print("PASS report filters and geographic chart")
        p.goto(ROOT + "/app/dashboard")
        fits(p, ".rgrid canvas")
        p.get_by_title("查看明细").first.click()
        p.locator(".rtable tbody tr").first.wait_for()
        button(p, "返回大屏").click()
        p.get_by_title("全屏展示").click()
        p.locator(".rwide").wait_for()
        p.get_by_title("退出全屏").click()
        p.locator(".rwide").wait_for(state="detached")
        button(p, "自定义大屏").click()
        tiles = p.locator(".rgrid article")
        size = tiles.count()
        old = tiles.first.locator("strong").inner_text()
        tiles.first.drag_to(tiles.nth(1))
        assert tiles.nth(1).locator("strong").inner_text() == old
        p.get_by_label("新增指标").select_option("print")
        button(p, "添加图表").click()
        tiles.last.get_by_label("宽度").select_option("2")
        tiles.last.get_by_label("组件类型").select_option("map")
        board = "测试大屏" + uuid4().hex[:8]
        p.get_by_label("大屏名称").fill(board)
        p.get_by_label("发布至本工作空间").check()
        button(p, "保存").click()
        button(p, "编辑布局").wait_for()
        assert tiles.count() == size + 1
        p.reload()
        option = p.locator("option").filter(has_text=board)
        option.wait_for(state="attached")
        p.get_by_label("大屏布局").select_option(option.get_attribute("value"))
        assert tiles.count() == size + 1
        assert tiles.nth(1).locator("strong").inner_text() == old
        assert "rw2" in tiles.last.get_attribute("class")
        tiles.last.get_by_text("区域分布示意", exact=False).wait_for()
        button(p, "编辑布局").click()
        p.once("dialog", lambda d: d.accept())
        p.get_by_label("删除大屏").click()
        button(p, "自定义大屏").wait_for()
        assert not p.locator("option").filter(has_text=board).count()
        print("PASS dashboard drilldown, fullscreen, drag, resize, publish, reload and delete")
        browser.close()
    assert not errors, errors


if __name__ == "__main__":
    verify()
