"""Run only on a disposable demo using Playwright and a Chromium installation."""
import os
import re
from uuid import uuid4
from playwright.sync_api import sync_playwright

port = os.getenv("TEST_PORT", "18191")
assert port.isdigit()
root = "http://127.0.0.1:" + port
password = os.getenv("DEMO_PASSWORD", "iCode2026!")
user = "bui_" + uuid4().hex[:8]
name = "渠道功能" + user
errors = []


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def login(account, route):
    page = browser.new_page(viewport={"width": 1360, "height": 850})
    page.set_default_timeout(8000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(root + "/login")
    page.get_by_placeholder("输入账号").fill(account)
    page.get_by_placeholder("输入密码").fill(password)
    button(page, "继续").click()
    page.wait_for_url(re.compile(r"/(platform|app)/"))
    page.goto(root + route)
    return page


def check_size(page):
    for width in [1360, 390]:
        page.set_viewport_size({"width": width, "height": 850})
        page.locator(".billing").first.wait_for()
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (page.url, width)
        assert page.evaluate("Array.from(document.querySelectorAll('dialog[open]')).every(e=>e.scrollWidth<=e.clientWidth)")
    page.set_viewport_size({"width": 1360, "height": 850})


with sync_playwright() as app:
    browser = app.chromium.launch(headless=True)
    owner = login("owner", "/platform/billing-catalog")
    request = owner.request
    assert request.get(root + "/api/v2/billing/finance").json()["sandbox"]
    plan_id = next(p["id"] for p in request.get(root + "/api/platform/plans").json() if p["active"])
    company = {"name": user, "code": user, "email": "demo@example.test", "contact": "财务验收", "active": True}
    result = request.post(root + "/api/platform/tenants",
                          data={"company": company, "username": user, "password": password, "planId": plan_id},
                          headers={"X-CSRF-TOKEN": request.get(root + "/api/auth/csrf").json()["token"]})
    assert result.ok, result.text()
    button(owner, "新建商品").click()
    owner.get_by_label("商品名称").fill(name)
    owner.get_by_label("价格（元）").fill("116.55")
    owner.get_by_label("渠道追溯").check()
    owner.get_by_label("单品件数").fill("120")
    button(owner, "保存并上架").click()
    owner.get_by_text(name, exact=True).wait_for()
    check_size(owner)
    print("PASS 销售组合上架")
    buyer = login(user, "/app/billing-shop")
    buyer.locator(".bi-card").filter(has_text=name).get_by_role("button").click()
    button(buyer, "已选").click()
    check_size(buyer)
    button(buyer, "提交订单").click()
    button(buyer, "模拟微信支付付款").click()
    check_size(buyer)
    button(buyer, "确认模拟付款").click()
    buyer.get_by_text("模拟付款已完成").wait_for()
    buyer.goto(root + "/app/billing-assets")
    buyer.get_by_text("120", exact=True).wait_for()
    button(buyer, "额度流水").click()
    buyer.get_by_text("入账", exact=True).wait_for()
    check_size(buyer)
    buyer.goto(root + "/app/billing-orders")
    button(buyer, "详情").click()
    button(buyer, "申请发票").click()
    buyer.get_by_label("纳税人识别号").fill("INV12345678")
    buyer.get_by_label("接收邮箱").fill("demo@example.test")
    button(buyer, "申请电子发票").click()
    buyer.get_by_role("heading", name="发票 · 申请开票").wait_for()
    print("PASS 企业下单、模拟付款、额度与流水、申请开票")
    owner.goto(root + "/platform/billing-finance")
    owner.get_by_label("搜索", exact=True).fill(user)
    button(owner, "查看处理").click()
    button(owner, "上传发票").click()
    owner.get_by_label("发票号码").fill("INV-" + uuid4().hex[:10])
    owner.locator("input[type=file]").set_input_files(
        {"name": "bill.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4\n%%EOF"})
    button(owner, "上传电子发票").click()
    owner.get_by_role("heading", name="发票 · 已开票").wait_for()
    check_size(owner)
    owner.goto(root + "/platform/billing-sales")
    button(owner, "代下单").click()
    owner.locator(".bi-card").filter(has_text=name).get_by_role("button").click()
    button(owner, "已选").click()
    owner.get_by_label("签约企业").select_option(str(result.json()["id"]))
    owner.get_by_label("合同编号").fill("C-" + user)
    owner.get_by_label("协议单价").fill("110.00")
    check_size(owner)
    button(owner, "生成合同订单").click()
    owner.get_by_text("企业可在「我的订单」核对合同商品并付款。").wait_for()
    print("PASS 财务开票、销售代下单、1360px 和 390px 页面宽度")
    buyer.goto(root + "/app/billing-orders")
    button(buyer, "去付款").click()
    button(buyer, "上传汇款凭证").click()
    buyer.get_by_label("付款单位及转账附言").fill(user + " 银行汇款")
    buyer.locator("input[type=file]").set_input_files(
        {"name": "wire.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4\n%%EOF"})
    button(buyer, "提交汇款凭证").click()
    buyer.get_by_text("已提交财务审核").wait_for()
    owner.goto(root + "/platform/billing-finance")
    owner.get_by_label("搜索", exact=True).fill(user)
    owner.get_by_label("状态筛选").select_option("REVIEW")
    button(owner, "查看处理").click()
    button(owner, "登记银行到账").click()
    payment = owner.get_by_role("dialog", name="登记银行到账")
    assert payment.get_by_label("实收金额（元）").input_value() == "110.00"
    trade = "BANK-" + user
    payment.get_by_label("银行流水号").fill(trade)
    button(payment, "登记银行到账").click()
    owner.get_by_text("到账已确认").wait_for()
    owner.goto(root + "/platform/billing-finance")
    button(owner, "核对账单").click()
    dialog = owner.get_by_role("dialog", name="核对账单")
    dialog.get_by_label("对账明细").fill("BANK," + trade + ",110.00")
    button(dialog, "核对账单").click()
    dialog.get_by_text("相符").wait_for()
    buyer.goto(root + "/app/billing-assets")
    buyer.get_by_text("240", exact=True).wait_for()
    print("PASS 企业汇款凭证、财务确认到账、银行流水对账、累计 240 件")
    owner.goto(root + "/platform/billing-catalog")
    owner.locator(".bi-card").filter(has_text=name).get_by_role("button").click()
    owner.get_by_label("上架销售").uncheck()
    button(owner, "保存并下架").click()
    owner.locator(".bi-card").filter(has_text=name).get_by_text("已下架").wait_for()
    assert not errors, errors
    browser.close()
