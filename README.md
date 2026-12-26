# iCode · 多租户产品追溯与扫码营销平台

**[在线演示 · https://101.43.91.10/login](https://101.43.91.10/login)**　·　**[消费者扫码示例](https://101.43.91.10/s/HG2Q8LGP7DHYEVTU7PMREZU53M)**　·　[操作手册](docs/iCode_操作手册.pdf)　·　[功能说明](docs/iCode_功能说明.pdf)　·　[完整交付文档](docs/iCode_完整交付文档.pdf)

iCode 使用 Java 21、Spring Boot、Vue 3、TypeScript 和 MySQL 8.4。平台管理企业与订阅，厂家生成标签，经销商和门店记录流转，消费者扫码查看商品与优惠。

**免密体验**　打开演示站，点击 15 个角色中的任意一个即可进入。点击页头的 **切换角色** 返回选角页。消费者无需登录。

## 跟踪一件商品

以「杉雨藤条香薰」为例，按同一批号核对不同角色看到的商品信息。

1. **厂家**　选择「松屿 · 管理员」，进入「产品与二维码」，搜索 `D26`。点击「查看二维码」，展开批次 `SY-D26-01-02`，打开消费者页面。
2. **经销商**　切换至「远川 · 经销商」，在「追溯查询」输入上述批号，查看商品的发货与签收记录。
3. **门店**　切换至「门店 · 湖滨一店」，在「库存与售出」按批号查看库存，在「到店核销」查看核销记录。
4. **消费者**　打开[香薰外码示例](https://101.43.91.10/s/HG2Q8LGP7DHYEVTU7PMREZU53M)，查看生产批次、流转记录、优惠与适用门店。打开外码会计入扫码次数。领券需使用配对内码或刮层验证码。

[平台工作台](docs/screens/owner-home.png) · [厂家页面装修](docs/screens/admin-studio.png) · [消费者手机页](docs/screens/qr-preview.png) · [厂家数据大屏](docs/screens/admin-dashboard.png)

## 免密角色

点击表格中的角色名称，选角页会定位到对应角色，再点一次即可进入。若已登录，请先点击「切换角色」。

| 工作空间 | 演示角色 | 建议查看 |
| --- | --- | --- |
| 平台 | [平台所有者](https://101.43.91.10/login?demo=owner) | 工作台、企业订阅、经营数据和系统运行状态 |
| 平台 | [平台运营员](https://101.43.91.10/login?demo=platform) | 企业管理、套餐管理、销售组合 |
| 平台 | [销售专员](https://101.43.91.10/login?demo=sales) | 销售订单、合同代下单和开通进度 |
| 平台 | [财务专员](https://101.43.91.10/login?demo=finance) | 收款与售后、退款、开票和财务报表 |
| 平台 | [支持专员](https://101.43.91.10/login?demo=support) | 分配给自己的工单、企业授权范围和有效期 |
| 厂家 | [松屿 · 管理员](https://101.43.91.10/login?demo=admin) | 产品、批次、页面装修、优惠活动和数据大屏 |
| 厂家 | [云川 · 管理员](https://101.43.91.10/login?demo=admin_b) | 查看另一厂家的产品与批次，对比企业数据隔离 |
| 厂家 | [松屿 · 业务员工](https://101.43.91.10/login?demo=editor) | 产品维护与基础二维码生成 |
| 厂家 | [松屿 · 只读员工](https://101.43.91.10/login?demo=viewer) | 查看产品和二维码，对比业务员工的编辑权限 |
| 厂家 | [松屿 · 印刷专员](https://101.43.91.10/login?demo=printer) | 标签设计、印刷工单、补印与换码 |
| 经销商 | [远川 · 经销商](https://101.43.91.10/login?demo=dealer) | 多厂家合作、装箱组托、收发货和库存盘点 |
| 经销商 | [远川 · 仓管甲](https://101.43.91.10/login?demo=keeper) | 可收发松屿商品，对云川商品只读 |
| 经销商 | [远川 · 仓管乙](https://101.43.91.10/login?demo=keeper_b) | 可收发松屿和云川两家厂家的商品 |
| 门店 | [门店 · 湖滨一店](https://101.43.91.10/login?demo=shop1) | 到货验收、库存、售出与到店核销 |
| 门店 | [门店 · 云栖二店](https://101.43.91.10/login?demo=shop2) | 对比不同门店的库存、收货和核销记录 |

消费者也可打开[查询产品编号](https://101.43.91.10/check)，输入标签编号或扫码链接。批号用于后台追溯。

> 演示数据由访客共享，请勿录入真实资料或实际转账。免密会话可以体验业务操作。企业开通、启停、账号权限和全局设置的修改需使用密码登录。

## 项目文档

| PDF | 页数 | 内容 |
| --- | ---: | --- |
| [完整交付文档](docs/iCode_完整交付文档.pdf) | 10 | 全部六个部分，首页目录可跳转 |
| [笔试合订本](docs/iCode_企业级SaaS平台管理系统交付文档.pdf) | 6 | 需求与设计、测试、商业化方案、AI 使用记录 |
| [操作手册](docs/iCode_操作手册.pdf) | 2 | 免密体验、制码打印、仓储流转和核销 |
| [功能说明](docs/iCode_功能说明.pdf) | 2 | 17 个菜单分组、42 个后台入口及消费者查询页 |
| [业务需求与技术设计](docs/iCode_业务需求与技术设计.pdf) | 2 | 租户隔离、权限、订阅额度、系统架构与数据库 |
| [功能与安全验证报告](docs/iCode_功能与安全验证报告.pdf) | 2 | 各版本实测结果、并发、权限及恢复验证 |
| [商业化落地方案](docs/iCode_商业化落地方案.pdf) | 1 | 试点、工作量估算和上线条件 |
| [AI 工具及资源使用情况](docs/iCode_AI工具及资源使用情况.pdf) | 1 | 工具、模型、分阶段用时、资源用量与开发分工 |

[登录页预览](docs/screens/login.png) · [云端部署](docs/05-云端部署.md) · [交易配置](docs/05-交易配置.md) · [演示与答辩](docs/06-演示与答辩.md) · [演示数据和复验](docs/07-演示数据和复验.md)

## 启动

本地使用 Docker Engine 和 Docker Compose v2 运行 Linux 容器。构建时需要访问镜像源、Maven 和 npm。若要复现云端选角页，在项目根目录的 `.env` 中设置以下三项。

```dotenv
DEMO_ENABLED=true
DEMO_QUICK_LOGIN=true
BILLING_SANDBOX=true
```

```sh
docker compose up -d --build --wait
docker compose ps
```

打开[本地工作台](http://127.0.0.1:18080)。本地默认关闭免密入口，回环地址的演示模式可自动填入默认演示密码。已有数据库卷保留原密码。云端 `D26` 样品需按[演示数据说明](docs/07-演示数据和复验.md)另行初始化。

本地可用松屿管理员在「印刷工单」查看生产批号为 `DEMO-001` 的样单。手机实扫前将 `PUBLIC_BASE_URL` 设置为手机可访问的 HTTPS 地址，再生成标签。

`docker compose down` 停止服务并保留数据卷。正式部署请关闭演示数据、免密登录和模拟支付，设置独立的 `INITIAL_OWNER`、`DB_PASSWORD`，并在构建前端前设置 `VITE_DEMO_USERS=false`。关闭初始化开关不会删除已有数据。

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
