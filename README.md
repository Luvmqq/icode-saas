# iCode · 多租户产品追溯与扫码营销平台

PI 平台管理企业、套餐、交易和平台人员。厂家从生产批次生成印刷标签，经销商按箱或托盘配送，门店收货并核销优惠券。消费者扫码即可查产品、批次和优惠。

[笔试交付文档](docs/iCode_企业级SaaS平台管理系统交付文档.pdf) · [测试结果](docs/02-测试与范围.md) · [云端部署](docs/05-云端部署.md) · [交易配置](docs/05-交易配置.md) · [演示数据和复验](docs/07-演示数据和复验.md)

[平台工作台](docs/screens/owner-home.png) · [扫码页装修](docs/screens/admin-studio.png) · [消费者页面](docs/screens/qr-preview.png) · [经营大屏](docs/screens/admin-dashboard.png)

## 启动

使用 Docker Engine 与 Docker Compose v2 运行 Linux 容器。构建需要访问容器镜像源、Maven 和 npm。首次启动前可复制 `.env.example` 为 `.env`，按需设置端口、依赖源和本地演示密码。

```sh
docker compose up -d --build --wait
docker compose ps
```

云端演示站提供 15 个免密入口。点击角色进入工作空间，点击页头「切换角色」退出并重新选择。消费者点击「查询产品编号」或扫描产品码，无需登录。演示数据由访客共享，请勿录入真实资料。

[本地工作台](http://127.0.0.1:18080) 默认仅在回环地址自动填入本地演示密码 `iCode2026!`。在独立演示库中设置 `DEMO_QUICK_LOGIN=true`，保留演示模式和支付沙箱，重建 API 容器即可启用免密入口。已有数据库卷保留原密码。

|本地账号|身份|操作入口|
|---|---|---|
|owner|平台所有者|经营统计、系统设置、全局菜单、平台人员、运行监控|
|platform|运营员|开通企业、订阅变更、套餐管理|
|sales、finance、support|销售、财务、支持|合同代下单、审核收款、按授权排查问题|
|admin、admin_b|松屿、云川管理员|生产批次、制码、渠道、装修、营销、报表和员工|
|editor、viewer、printer|松屿员工|产品编辑、只读查询、印刷文件和换码申请|
|dealer|远川商贸管理员|多厂家合作、仓库、组托、收发货及盘点|
|keeper、keeper_b|远川仓管甲、乙|仓管甲对松屿可收发、对云川只读。仓管乙可收发两厂商品|
|shop1、shop2|湖滨一店、云栖二店|验收、销售、退货、核销|

`docker compose down` 停止服务并保留数据卷。升级前请备份原库并验证恢复。使用演示数据时保持 `DEMO_ENABLED=true`。全新业务库应关闭演示和模拟支付，设置独立的 `INITIAL_OWNER`、`DB_PASSWORD`，并在构建前端时设置 `VITE_DEMO_USERS=false`。初始化开关不会清除已有模拟数据。

## 核对一件商品

1. 以 **admin** 进入「赋码管理 / 印刷工单」，打开松屿 DEMO-001 样单的「打印与导出」。查看同一件商品的外码和隐藏内码。样单支持重复预览，实际工单交付后限制再次下载。
2. 在「扫码页面 / 页面装修」选择对应产品，拖动卡片，设置品牌色和公开资料后发布。打开外码查看资料。默认本地链接只能在同一台电脑访问，手机实扫需把 `PUBLIC_BASE_URL` 设为手机可访问的 HTTPS 地址并重新制码。
3. 用内码主动领券，保存独立券码。用 **shop1** 在「营销管理 / 到店核销」扫码或手动输入。换 **shop2** 再次核销应被拒绝。
4. 回到厂家「数据中心 / 业务报表」，对照外码查询、单品去重、活动领券和核销记录。选择指标后可下钻、导出或加入大屏。
5. 新客户需先由平台开通企业。基础套餐管理有效编号和席位，批量印刷使用独立的单品与物流余额。按需在套餐商城购买追溯、营销、报表等权益。实时收款需另行配置商户。

## 工程

|目录|内容|
|---|---|
|`backend/`|Java 21、Spring Boot 3、Spring Security、MyBatis-Plus、Spring JDBC、Flyway、JUnit|
|`frontend/`|Vue 3、TypeScript、Vite、ECharts、扫码及标签导出|
|`backend/src/main/resources/db/migration/`|MySQL 8.4 增量迁移脚本|
|`deploy/`|Nginx、独立 API 与任务服务、HTTPS 及证书续期|
|`tests/`|本地业务、权限、交易、印刷、仓储、扫码营销、报表和浏览器验证|

## 独立环境复验

脚本会创建测试企业、订单和标签，并更改模拟数据。在新建的隔离项目中运行。默认接口使用本地端口，测试客户端建议使用 Node.js 24。浏览器验证还需安装 Playwright、Pillow、Chromium 和 Poppler 的 pdftoppm。

```powershell
$env:WEB_PORT = '18191'
$env:TEST_PORT = '18191'
$env:BROWSER_CHANNEL = 'msedge'
docker compose -p icode-v2 up -d --build --wait
npm ci --prefix frontend
npm install --prefix tests --no-save --package-lock=false playwright
python -m pip install playwright Pillow
python -m playwright install chromium
foreach ($suite in 'acceptance','session','portal','activation','billing','printing','stocktake','flow','marketing','partnership','reports','journey') {
    node "tests/$suite.mjs"
    if ($LASTEXITCODE -ne 0) { throw $suite }
}
node tests/browser.cjs
node tests/downgrade.cjs
node tests/commercial.cjs
node tests/flow_ui.mjs
python tests/printing_ui.py
python tests/billing_ui.py
python tests/reports_ui.py
python tests/recovery.py
```

未安装 Microsoft Edge 时可用 `npx --prefix tests playwright install chromium` 安装浏览器，并移除 BROWSER_CHANNEL 环境变量。到期夹具只用于上述隔离实例，见 [交易与跨角色验收](tests/billing.md)。性能测试使用额外项目和数据卷，详见 [复验说明](docs/06-演示与答辩.md)。
