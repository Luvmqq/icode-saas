# iCode · 多租户企业服务管理原型

PI 平台为企业开通数字身份服务，企业管理员分配席位，员工为商品生成模拟二维码。通过两个企业、四类角色和三类资源验证租户隔离、后端授权及套餐额度。适用于本地笔试演示。

## 运行

需要能运行 Linux 容器的 Docker Engine 与 Docker Compose v2 或更高版本。首次构建需联网访问镜像仓库、Maven 和 npm。Java、Node.js、MySQL 均随容器提供。在含有 `compose.yaml` 的项目根目录运行以下命令。

```sh
docker compose up -d --build --wait
```

打开 [http://127.0.0.1:18080](http://127.0.0.1:18080)。选择任一演示账号，点“继续”。两个企业同时登录请使用不同浏览器或普通窗口和隐私窗口，同一浏览器标签页共享登录状态。

|账号|身份|操作入口|
|---|---|---|
|platform|PI 平台运营员|开通企业、服务状态、动态套餐和订阅变更|
|admin|松屿生活 · 企业管理员|员工与席位、产品与码、订阅与用量|
|editor|松屿生活 · 业务员工|新增产品、查看及生成模拟码|
|viewer|松屿生活 · 只读员工|查看产品及模拟码|
|admin_b|云川户外 · 企业管理员|在另一企业核对数据隔离|

演示密码统一为 `iCode2026!`，只用于本地模拟数据。默认仅向本机开放 18080 端口。可在首次启动前复制 `.env.example` 为 `.env` 自定义端口、演示密码、数据库密码和依赖源。修改演示密码后请手动输入，登录页快捷填充仍使用默认值。已有数据卷保留原账号和密码，不会重复初始化。

- 检查环境可运行 `docker info`、`docker compose version`。Windows 需启用 Docker Desktop 的 Linux 容器引擎。
- 观察启动状态可运行 `docker compose ps` 和 `docker compose logs --tail 80 api db web`。三个服务均应为 healthy。端口冲突可修改 WEB_PORT 后重新创建。
- 停止并保留数据可运行 `docker compose down`。再次运行启动命令可恢复。不要把真实数据或实际密码放入演示环境。
- 需要一套独立数据时，在另一个终端为 Compose 设置不同的项目名和主机端口，见下方测试步骤。

## 5 分钟演示

1. 用 **platform** 进入套餐管理。新建试用套餐，二维码上限 2、管理员 1、普通员工 5。用“开通企业”登记一家公司并分配套餐。已使用的套餐可以停售，未使用的可直接删除。
2. 用 **admin** 打开“产品与二维码”。初始数据中松屿生活已用 1/2。选一个产品，生成一个码达到 2/2。展开码记录可查看本地渲染的二维码，扫码内容仅为模拟编号。再次生成将收到服务端额度不足提示。
3. 回到 **platform**，从松屿生活的“管理”进入“变更套餐”，应用专业版。已有记录不清零。**admin** 再次生成后应为 3/5。跨窗口操作后用右上角刷新按钮更新数据。
4. 平台切回基础版，变更前可看到预计超额。企业的“订阅与用量”显示 3/2，三个码仍有效，员工席位独立。作废一个码后仍为满额，再作废一个才可新增。
5. 编辑基础版上限为 6，回到企业详情查看原有快照。重新应用同一套餐后额度才会更新。切换 **viewer** 核对只读权限，切换 **admin_b** 核对云川户外独立的产品。
6. 用户与套餐模板名称可按实际修改。开通企业时联系人兼任首个管理员，登录账号全局唯一。演示中避免停用还需要使用的账号。

## 工程与验证

- `backend/` 包含 Java 21、Spring Boot 3、Spring Security、MyBatis-Plus、Spring JDBC、Flyway 和 JUnit 测试。
- `frontend/` 使用 Vue 3、TypeScript、Vite、Vue Router、Lucide 和 qrcode.vue。外观采用独立样式，支持浅色、深色和窄屏导航。
- `deploy/` 包含 Nginx 代理。Compose 管理 web、api、db 及 MySQL 8.4 命名卷。命令行测试独立于浏览器运行。
- `tests/` 包含 Node.js 接口验收和 Playwright 浏览器测试。构建后端镜像时 Maven 执行 Java 单元测试。前端构建时先运行类型检查。

### 在独立环境复测

以下 PowerShell 在单独终端使用。脚本会新增测试企业及产品、修改模拟账号的使用量，请在独立项目和独立端口运行。接口测试需要主机 Node.js 22 或更高版本。只运行系统无需主机 Node.js。

```powershell
$env:WEB_PORT = '18081'
$env:TEST_PORT = '18081'
$env:COMPOSE_PROJECT_NAME = 'icode-check'
docker compose up -d --build --wait
node tests/acceptance.mjs
node tests/session.mjs
```

浏览器测试额外需要 Playwright 和浏览器，以下示例使用本机 Edge。在同一测试终端执行，默认演示数据应保持可用。

```powershell
npm install --prefix ./tests --no-save --package-lock=false playwright
$env:BROWSER_CHANNEL = 'msedge'
node tests/browser.cjs
node tests/downgrade.cjs
docker compose down
```

## 文档

- [完整交付文档 PDF（6 页）](docs/iCode_企业级SaaS平台管理系统交付文档.pdf)
- [业务需求与技术设计 PDF](docs/iCode_业务需求与技术设计.pdf) · [商业化落地方案 PDF](docs/iCode_商业化落地方案.pdf)
- [功能与安全验证报告 PDF](docs/iCode_功能与安全验证报告.pdf) · [AI 工具及资源使用情况 PDF](docs/iCode_AI工具及资源使用情况.pdf)
- [业务分析、角色、架构、数据库与接口](docs/01-业务与技术设计.md)
- [验证结果、已知限制与功能完成情况](docs/02-测试与范围.md)
- [商业化实施计划、投入与阶段验收](docs/03-商业化实施计划.md)
- [AI 辅助开发与资源记录](docs/04-AI辅助开发记录.md)
- [云端部署、证书与运维](docs/05-云端部署.md)
- [演示与技术答辩提纲](docs/06-演示与答辩.md)
- [前端依赖许可说明](docs/前端依赖许可.md)

## 使用边界

仅使用模拟企业与模拟码。当前没有消费者追溯站、支付网关、真实邮件、自动续费或生产级运维。生产上线前须移除演示账号与自动填充，并落实密钥、TLS、审计、备份恢复及授权审查。
