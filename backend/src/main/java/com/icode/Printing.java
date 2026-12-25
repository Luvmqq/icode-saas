package com.icode;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.time.LocalDate;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile("!worker")
@RequestMapping("/api/v2/print")
public class Printing {

    private final Store store;
    private final JdbcTemplate db;
    private final Gate gate;
    private final BillingLedger ledger;
    private final ObjectMapper mapper;
    private final PrintEngine engine;
    private final String configuredSite;

    Printing(
        Store store,
        Gate gate,
        BillingLedger ledger,
        ObjectMapper mapper,
        PrintEngine engine,
        @Value("${PUBLIC_BASE_URL:}") String site
    ) {
        this.store = store;
        this.db = store.db;
        this.gate = gate;
        this.ledger = ledger;
        this.mapper = mapper;
        this.engine = engine;
        this.configuredSite = site.trim();
    }

    private static Failure invalid(String reason) {
        return new Failure(400, reason);
    }

    private Account authorize(String permission) {
        Account a = gate.require(permission);
        if (a.tenantId == null) throw Failure.missing();
        // A label belongs to the issuing company, before warehouse and store assignment.
        if (!gate.allowed(a, permission, a.tenantId, -1, -1)) throw Gate.forbidden();
        return a;
    }

    private Account write(String permission) {
        Account a = authorize(permission);
        store.lockTenant(a.tenantId);
        return authorize(permission);
    }

    private long tenant() {
        return authorize("print.read").tenantId;
    }

    private void requireMaker(long tenant) {
        if (
            !"MAKER".equals(db.queryForObject("SELECT kind FROM tenant WHERE id=?", String.class, tenant))
        ) throw Gate.forbidden();
    }

    private Map<String, Object> lock(long tenant, long id) {
        return store.one("SELECT * FROM print_order WHERE tenant_id=? AND id=? FOR UPDATE", tenant, id);
    }

    private static void check(Map<String, Object> order, String... allowed) {
        if (!Arrays.asList(allowed).contains(order.get("status"))) throw Failure.conflict(
            "工单状态已变化，请刷新后重试"
        );
    }

    record ProfileData(
        @NotNull @Pattern(regexp = "SINGLE|INNER|SCRATCH") String mode,
        @Size(max = 80) String brand,
        @Size(max = 120) String spec,
        @Size(max = 500) String ingredients,
        @Size(max = 1000) String description
    ) {}

    record Batch(
        @Positive long productId,
        @NotBlank @Size(max = 48) String batchNo,
        @NotNull LocalDate producedOn,
        LocalDate expiresOn,
        @Size(max = 120) String origin,
        @Size(max = 500) String materials,
        @Size(max = 500) String quality
    ) {}

    record Element(
        @NotNull @Pattern(regexp = "qr|name|serial|code|batch|date|text|barcode|logo") String type,
        @DecimalMin("0") double x,
        @DecimalMin("0") double y,
        @DecimalMin("1") double w,
        @DecimalMin("1") double h,
        @Size(max = 120) String text,
        @Size(max = 60000) String image
    ) {}

    record Layout(
        @Min(20) @Max(200) int width,
        @Min(20) @Max(250) int height,
        @NotNull @Pattern(regexp = "A4|ROLL") String paper,
        @Min(0) @Max(35) int margin,
        @Min(0) @Max(20) int gap,
        @NotEmpty @Size(max = 20) List<@Valid @NotNull Element> parts
    ) {}

    record Template(Long id, Integer version, @NotBlank @Size(max = 80) String name, @NotNull @Valid Layout layout) {}

    record Submit(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{8,64}") String requestKey,
        Long batchId,
        @Min(0) @Max(100000) int units,
        @Min(0) @Max(100000) int cartons,
        @Min(0) @Max(100000) int pallets,
        Long templateId,
        @Size(max = 240) String site
    ) {}

    record Finish(@NotNull @Size(max = 10000) Set<@NotNull @Positive Integer> lost, @Size(max = 240) String reason) {}

    record Change(
        @Pattern(regexp = "REPLACE|REPRINT") @NotNull String action,
        @NotBlank @Size(max = 240) String reason,
        boolean recovered,
        boolean intact
    ) {}

    record Review(@NotNull Boolean approve) {}

    record Export(
        @NotNull @Pattern(regexp = "PDF|PNG|SVG|CSV|PRINT") String format,
        @Positive int start,
        @Min(1) @Max(250) int count
    ) {}

    @GetMapping("/catalog")
    Map<String, Object> catalog() {
        long t = tenant();
        return Map.of(
            "products",
            db.queryForList(
                """
                SELECT p.id,p.name,p.sku,COALESCE(d.mode,'SINGLE') mode,d.brand,d.spec,d.ingredients,d.description
                  FROM product p LEFT JOIN print_product d ON d.product_id=p.id AND d.tenant_id=p.tenant_id
                  WHERE p.tenant_id=? ORDER BY p.id DESC
                """,
                t
            ),
            "batches",
            db.queryForList(
                """
                SELECT b.id,b.product_id AS productId,b.batch_no AS batchNo,b.produced_on AS producedOn,
                  b.expires_on AS expiresOn,b.origin,b.quality,b.materials,p.name,p.sku,COALESCE(d.mode,'SINGLE') mode,
                  (SELECT COUNT(*) FROM item i WHERE i.tenant_id=b.tenant_id AND i.batch_id=b.id AND i.status='ACTIVE') activeCount
                  FROM production_batch b JOIN product p ON b.product_id=p.id
                  LEFT JOIN print_product d ON d.product_id=p.id AND d.tenant_id=p.tenant_id
                  WHERE b.tenant_id=? ORDER BY b.id DESC
                """,
                t
            ),
            "templates",
            db.queryForList(
                """
                SELECT id,name,CAST(layout AS CHAR) layout,version,updated_at AS updatedAt FROM print_template
                  WHERE tenant_id=? ORDER BY updated_at DESC,id DESC
                """,
                t
            ),
            "site",
            configuredSite
        );
    }

    @PutMapping("/products/{id}")
    @Transactional
    public void profile(@PathVariable long id, @Valid @RequestBody ProfileData p) {
        long t = write("print.write").tenantId;
        requireMaker(t);
        store.one("SELECT id FROM product WHERE tenant_id=? AND id=?", t, id);
        db.update(
            """
            INSERT INTO print_product(tenant_id,product_id,mode,brand,spec,ingredients,description)
            VALUES(?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE mode=?,brand=?,spec=?,ingredients=?,description=?
            """,
            t,
            id,
            p.mode,
            p.brand,
            p.spec,
            p.ingredients,
            p.description,
            p.mode,
            p.brand,
            p.spec,
            p.ingredients,
            p.description
        );
    }

    @PostMapping("/batches")
    @Transactional
    public Map<String, Long> batch(@Valid @RequestBody Batch b) {
        long t = write("print.write").tenantId;
        requireMaker(t);
        store.one("SELECT id FROM product WHERE tenant_id=? AND id=?", t, b.productId);
        if (b.expiresOn != null && b.expiresOn.isBefore(b.producedOn)) throw invalid("有效期不能早于生产日期");
        return Map.of(
            "id",
            store.insert(
                """
                INSERT INTO production_batch(tenant_id,product_id,batch_no,produced_on,expires_on,origin,materials,quality)
                VALUES(?,?,?,?,?,?,?,?)
                """,
                t,
                b.productId,
                b.batchNo.strip(),
                b.producedOn,
                b.expiresOn,
                b.origin,
                b.materials,
                b.quality
            )
        );
    }

    private String layout(Layout v) {
        if (v.paper.equals("A4") && (v.width + 2 * v.margin > 210 || v.height + 2 * v.margin > 297)) throw invalid(
            "A4 页面放不下标签，请减小尺寸或页边距"
        );
        int codes = 0;
        for (var e : v.parts) {
            if (!Double.isFinite(e.x + e.y + e.w + e.h)) throw invalid("组件尺寸不正确");
            if (e.x + e.w > v.width + 0.001 || e.y + e.h > v.height + 0.001) throw invalid("组件超出标签范围");
            if (e.type.equals("qr")) {
                codes++;
                if (Math.min(e.w, e.h) < 16) throw invalid("二维码至少需要 16 × 16 毫米");
                for (var p : v.parts) {
                    if (
                        p != e && p.x < e.x + e.w && p.x + p.w > e.x && p.y < e.y + e.h && p.y + p.h > e.y
                    ) throw invalid("组件与二维码重叠，请移开后继续");
                }
            }
            if (e.type.equals("logo") && e.image == null) throw invalid("请上传品牌图标");
            if (e.image != null && !e.image.matches("data:image/(png|jpeg);base64,[a-zA-Z0-9+/=]+")) throw invalid(
                "请使用 PNG 或 JPEG 图片"
            );
        }
        if (codes != 1) throw invalid("每张标签需保留一个二维码");
        try {
            String json = mapper.writeValueAsString(v);
            if (json.length() > 80000) throw invalid("模板过大，请缩小标志图片");
            return json;
        } catch (JsonProcessingException e) {
            throw invalid("模板格式错误");
        }
    }

    @PostMapping("/templates")
    @Transactional
    public Map<String, Long> template(@Valid @RequestBody Template v) {
        long t = write("print.write").tenantId;
        String layout = layout(v.layout);
        if (v.id == null) return Map.of(
            "id",
            store.insert("INSERT INTO print_template(tenant_id,name,layout) VALUES(?,?,?)", t, v.name.strip(), layout)
        );
        if (
            db.update(
                """
                UPDATE print_template SET name=?,layout=?,version=version+1 WHERE tenant_id=? AND id=? AND version=?
                """,
                v.name.strip(),
                layout,
                t,
                v.id,
                v.version
            ) !=
            1
        ) throw Failure.conflict("模板已被更改，请刷新后重试");
        return Map.of("id", v.id);
    }

    @DeleteMapping("/templates/{id}")
    @Transactional
    public void deleteTemplate(@PathVariable long id) {
        long t = write("print.write").tenantId;
        if (db.update("DELETE FROM print_template WHERE tenant_id=? AND id=?", t, id) != 1) throw Failure.missing();
    }

    private String site(String requested, String host) {
        String value = configuredSite.isBlank() ? requested : configuredSite;
        if (value == null || !value.matches("https?://[a-zA-Z0-9.:-]+/?")) throw invalid("缺少有效扫码地址");
        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException ex) {
            throw invalid("扫码地址不正确");
        }
        if (uri.getHost() == null || uri.getPort() > 65535) throw invalid("扫码地址不正确");
        if (configuredSite.isBlank() && !uri.getAuthority().equalsIgnoreCase(host)) throw invalid(
            "扫码地址必须与当前系统一致"
        );
        if (
            !uri.getScheme().equals("https") && !Set.of("localhost", "127.0.0.1").contains(uri.getHost())
        ) throw invalid("正式扫码地址应使用 HTTPS");
        return value.replaceFirst("/+$", "");
    }

    @PostMapping("/orders")
    @Transactional
    public Map<String, Long> submit(@Valid @RequestBody Submit s, @RequestHeader("Host") String host) {
        Account a = write("print.write");
        long t = a.tenantId;
        int sum = s.units + s.cartons + s.pallets;
        if (sum < 1 || sum > 100000) throw invalid("每张工单合计 1 至 100000 套");
        var found = db.queryForList(
            "SELECT id,actor,batch_id,units,cartons,pallets FROM print_order WHERE tenant_id=? AND request_key=?",
            t,
            s.requestKey
        );
        if (!found.isEmpty()) {
            var old = found.getFirst();
            if (
                !Objects.equals(a.id, old.get("actor")) ||
                !Objects.equals(old.get("batch_id"), s.batchId) ||
                (int) old.get("units") != s.units ||
                (int) old.get("cartons") != s.cartons ||
                (int) old.get("pallets") != s.pallets
            ) throw Failure.conflict("重复提交的工单内容已变化，请重新建立工单");
            return Map.of("id", (Long) old.get("id"));
        }
        String mode = "SINGLE",
            template = null;
        if (s.units > 0 && s.batchId == null) throw invalid("需要选择生产批次");
        if (s.batchId != null) {
            requireMaker(t);
            var data = store.one(
                """
                SELECT COALESCE(p.mode,'SINGLE') mode FROM production_batch b
                LEFT JOIN print_product p ON b.tenant_id=p.tenant_id AND b.product_id=p.product_id
                WHERE b.id=? AND b.tenant_id=?
                """,
                s.batchId,
                t
            );
            if (s.units > 0) mode = (String) data.get("mode");
        }
        if (s.templateId != null) template = (String) store
            .one(
                """
                SELECT CAST(layout AS CHAR) layout FROM print_template WHERE tenant_id=? AND id=?
                """,
                t,
                s.templateId
            )
            .get("layout");
        long id = engine.create(
            t,
            a.id,
            s.requestKey,
            s.batchId,
            mode,
            s.units,
            s.cartons,
            s.pallets,
            site(s.site, host),
            template
        );
        ledger.hold(t, id, s.units, s.cartons + s.pallets);
        return Map.of("id", id);
    }

    @GetMapping("/orders")
    List<Map<String, Object>> orders(
        @RequestParam(defaultValue = "") String search,
        @RequestParam(defaultValue = "0") int offset
    ) {
        return db.queryForList(
            """
            SELECT o.id,o.order_no AS orderNo,o.units,o.cartons,o.pallets,o.`generated`,o.quantity,o.mode,o.status,
                   o.delivered,o.lost,o.created_at AS createdAt,o.message,o.print_count AS printCount,
                   p.name,b.batch_no AS batchNo, o.actor IS NULL AS demo
            FROM print_order o LEFT JOIN production_batch b ON b.id=o.batch_id LEFT JOIN product p ON b.product_id=p.id
            WHERE o.tenant_id=? AND CONCAT_WS(' ',o.order_no,p.name,p.sku,b.batch_no) LIKE ?
            ORDER BY o.id DESC LIMIT 51 OFFSET ?
            """,
            tenant(),
            "%" + search.strip() + "%",
            Math.max(0, offset)
        );
    }

    @GetMapping("/balances")
    Map<String, Object> balances() {
        return ledger.balances(tenant());
    }

    private static final String PUBLIC_COLUMNS = """
        SELECT l.id,l.seq,l.item_id AS itemId,l.container_id AS containerId,l.kind,l.mode,l.token,l.status,
            i.serial,o.order_no AS orderNo,o.site,p.name,p.sku,b.batch_no AS batchNo,b.produced_on AS producedOn
        """;
    private static final String LABEL_JOINS = """
        FROM print_label l
          JOIN print_order o ON o.id=l.order_id AND o.tenant_id=l.tenant_id
          LEFT JOIN item i ON i.id=l.item_id
          LEFT JOIN production_batch b ON b.id=o.batch_id
          LEFT JOIN product p ON p.id=b.product_id
        """;

    @GetMapping("/orders/{id}")
    Map<String, Object> details(@PathVariable long id, @RequestParam(defaultValue = "0") int offset) {
        long t = tenant();
        var order = store.one(
            """
            SELECT id,order_no AS orderNo,quantity,units,cartons,pallets,`generated`,delivered,lost,status,mode,
              site, CAST(layout AS CHAR) AS layout,actor IS NULL AS demo,print_count AS printCount
            FROM print_order WHERE tenant_id=? AND id=?
            """,
            t,
            id
        );
        if ("READY".equals(order.get("status"))) {
            var issued = issuedRanges(t, id);
            order.put("issued", issued.cardinality());
            order.put("nextStart", issued.nextClearBit(1));
        }
        order.put(
            "labels",
            db.queryForList(
                PUBLIC_COLUMNS +
                    LABEL_JOINS +
                    """
                    WHERE l.tenant_id=? AND l.order_id=? ORDER BY l.id LIMIT 51 OFFSET ?
                    """,
                t,
                id,
                Math.max(offset, 0)
            )
        );
        order.put(
            "events",
            db.queryForList(
                """
                SELECT e.action,e.detail,a.name AS actor,e.created_at AS time
                FROM print_event e LEFT JOIN app_user a ON a.id=e.actor
                WHERE e.tenant_id=? AND e.order_id=? ORDER BY e.id DESC LIMIT 40
                """,
                t,
                id
            )
        );
        return order;
    }

    // Ranges are written by the export endpoint in the same transaction as each successful file request.
    private static final java.util.regex.Pattern FILE_RANGE = java.util.regex.Pattern.compile(
        "(?:PDF|PNG|SVG|CSV|PRINT) · ([0-9]+)–([0-9]+)"
    );

    private BitSet issuedRanges(long tenant, long order) {
        BitSet issued = new BitSet();
        var details = db.queryForList(
            """
            SELECT detail FROM print_event WHERE tenant_id=? AND order_id=? AND action='领取印刷文件'
            """,
            String.class,
            tenant,
            order
        );
        for (String row : details) {
            var range = FILE_RANGE.matcher(row);
            if (range.matches()) issued.set(Integer.parseInt(range.group(1)), Integer.parseInt(range.group(2)) + 1);
        }
        return issued;
    }

    @PostMapping("/orders/{id}/export")
    @Transactional
    public Map<String, Object> export(@PathVariable long id, @Valid @RequestBody Export x) {
        Account a = write("print.write");
        long t = a.tenantId;
        var o = lock(t, id);
        boolean demo = o.get("actor") == null;
        if (demo) check(o, "DELIVERED");
        else check(o, "READY");
        if (x.start > (int) o.get("quantity")) throw invalid("起始序号超出范围");
        int end = Math.min((int) o.get("quantity"), x.start + x.count - 1);
        String detail = x.format + " · " + x.start + "–" + end;
        var data = new LinkedHashMap<String, Object>();
        if ("CSV".equals(x.format) && !demo && (x.start - 1) % 250 == 0 && x.count == 250) {
            // This manifest was assembled atomically by the worker together with its allocation.
            byte[] file = db.queryForObject(
                "SELECT content FROM print_file WHERE order_id=? AND start_seq=?",
                byte[].class,
                id,
                x.start
            );
            data.put("csv", new String(file, java.nio.charset.StandardCharsets.UTF_8));
        } else {
            data.put(
                "labels",
                db.queryForList(
                    PUBLIC_COLUMNS +
                        ", l.inner_token AS innerToken,m.scratch_code AS scratch " +
                        LABEL_JOINS +
                        """
                        LEFT JOIN print_material m ON m.label_id=l.id
                        WHERE l.tenant_id=? AND l.order_id=? AND l.seq BETWEEN ? AND ?
                          AND l.status IN ('PENDING','ACTIVE') ORDER BY l.seq
                        """,
                    t,
                    id,
                    x.start,
                    end
                )
            );
        }
        db.update("UPDATE print_order SET print_count=print_count+1 WHERE id=?", id);
        engine.log(t, id, a.id, "领取印刷文件", detail);
        gate.audit(a, t, "PRINT_EXPORT", o.get("order_no").toString(), detail);
        return data;
    }

    record DeviceReceipt(
        @NotBlank @Pattern(regexp = "[A-Za-z0-9-]{1,40}") String device,
        @NotBlank @Pattern(regexp = "[A-Za-z0-9-]{1,64}") String reference,
        @NotBlank @Pattern(regexp = "PRINTED|FAILED") String state,
        @Min(1) int start,
        @Min(1) int count
    ) {}

    // The adapter records a print event. Only an operator can confirm delivery and activate labels.
    @PostMapping("/orders/{id}/device-receipts")
    @Transactional
    public Map<String, Boolean> acknowledge(@PathVariable long id, @Valid @RequestBody DeviceReceipt receipt) {
        var a = write("print.write");
        var order = lock(a.tenantId, id);
        String key = receipt.device + "/" + receipt.reference + " ";
        String message = key + receipt.state + " " + receipt.start + "+" + receipt.count;
        var previous = db.queryForList(
            "SELECT detail FROM print_event WHERE tenant_id=? AND order_id=? AND action='设备回执' AND detail LIKE ?",
            String.class,
            a.tenantId,
            id,
            key + "%"
        );
        if (!previous.isEmpty()) {
            if (!previous.getFirst().equals(message)) throw Failure.conflict("回执号已用于其他内容");
            return Map.of("recorded", false);
        }
        check(order, "READY");
        if ((long) receipt.start + receipt.count - 1 > (int) order.get("quantity")) throw invalid("回执超出工单范围");
        engine.log(a.tenantId, id, a.id, "设备回执", message);
        return Map.of("recorded", true);
    }

    @PostMapping("/orders/{id}/retry")
    @Transactional
    public void retry(@PathVariable long id) {
        Account a = write("print.write");
        var order = lock(a.tenantId, id);
        check(order, "FAILED");
        db.update("UPDATE print_order SET status='QUEUED',message=NULL WHERE id=?", id);
        engine.log(a.tenantId, id, a.id, "重试任务", "从已提交的配码进度继续");
    }

    @PostMapping("/orders/{id}/cancel")
    @Transactional
    public void cancel(@PathVariable long id) {
        Account a = write("print.write");
        long t = a.tenantId;
        var order = lock(t, id);
        if ("CANCELLED".equals(order.get("status"))) return;
        check(order, "QUEUED", "PRINTING", "READY", "FAILED");
        db.update("UPDATE print_label SET status='VOID' WHERE order_id=? AND status='PENDING'", id);
        db.update("UPDATE item SET status='VOID' WHERE order_id=? AND status='PENDING'", id);
        engine.clearRawMaterial(id);
        int units = (int) order.get("units");
        ledger.settle(t, id, 0, 0, units, (int) order.get("quantity") - units);
        db.update("UPDATE print_order SET status='CANCELLED' WHERE id=?", id);
        engine.log(t, id, a.id, "取消工单", "已作废所有待交付标签，释放预占");
    }

    @PostMapping("/orders/{id}/deliver")
    @Transactional
    public void deliver(@PathVariable long id, @Valid @RequestBody Finish data) {
        Account a = write("print.write");
        long t = a.tenantId;
        var order = lock(t, id);
        if ("DELIVERED".equals(order.get("status"))) {
            var loss = db.queryForList(
                "SELECT seq FROM print_label WHERE order_id=? AND seq IS NOT NULL AND status='VOID'",
                Integer.class,
                id
            );
            if (data.lost.equals(new HashSet<>(loss))) return;
            throw Failure.conflict("该工单已交付，损耗序号无法变更");
        }
        check(order, "READY");
        int total = (int) order.get("quantity");
        int units = (int) order.get("units");
        if ((int) order.get("print_count") == 0) throw Failure.conflict("请先获取印刷文件并抽检样张");
        if (data.lost.size() >= total) throw invalid("全部损耗时请取消工单");
        if (!data.lost.isEmpty() && (data.reason == null || data.reason.isBlank())) throw invalid("请填写损耗原因");
        var accounted = issuedRanges(t, id);
        int lostUnits = 0;
        List<Object[]> rejected = new ArrayList<>();
        for (int seq : data.lost) {
            if (seq > total) throw invalid("损耗序号超出工单数量");
            accounted.set(seq);
            if (seq <= units) lostUnits++;
            rejected.add(new Object[] { id, seq });
        }
        if (accounted.nextClearBit(1) <= total) throw Failure.conflict(
            "序号 " + accounted.nextClearBit(1) + " 尚未领取，请先下载剩余标签或登记损耗"
        );
        if (!rejected.isEmpty()) db.batchUpdate(
            """
            UPDATE print_label SET status='VOID' WHERE order_id=? AND seq=? AND status='PENDING'
            """,
            rejected
        );
        int delivered = db.update("UPDATE print_label SET status='ACTIVE' WHERE order_id=? AND status='PENDING'", id);
        if (delivered != total - data.lost.size()) throw Failure.conflict("标签清单与工单数量不一致");
        db.update(
            """
            UPDATE item i JOIN print_label l ON i.id=l.item_id AND l.order_id=i.order_id
            SET i.status=l.status WHERE i.order_id=? AND i.status='PENDING'
            """,
            id
        );
        int lostLogistics = data.lost.size() - lostUnits;
        ledger.settle(t, id, units - lostUnits, total - units - lostLogistics, lostUnits, lostLogistics);
        db.update(
            "UPDATE print_order SET status='DELIVERED',delivered=?,lost=? WHERE id=?",
            delivered,
            data.lost.size(),
            id
        );
        engine.clearRawMaterial(id);
        String detail =
            "交付 " +
            delivered +
            " 套，损耗 " +
            data.lost.size() +
            " 套" +
            (data.reason == null ? "" : " · " + data.reason);
        engine.log(t, id, a.id, "确认交付", detail);
        gate.audit(
            a,
            t,
            "PRINT_DELIVER",
            order.get("order_no").toString(),
            "交付 " + delivered + "，损耗 " + data.lost.size()
        );
    }

    @GetMapping("/labels")
    List<Map<String, Object>> labels(
        @RequestParam(defaultValue = "") String search,
        @RequestParam(defaultValue = "0") int offset
    ) {
        String value = search.trim();
        if (value.contains("/s/")) value = value.substring(value.lastIndexOf("/s/") + 3);
        return db.queryForList(
            PUBLIC_COLUMNS +
                LABEL_JOINS +
                """
                WHERE l.tenant_id=? AND l.status IN ('ACTIVE','REPLACED','VOID')
                  AND CONCAT_WS(' ',l.token,i.serial,o.order_no,b.batch_no,p.name) LIKE ?
                ORDER BY l.id DESC LIMIT 51 OFFSET ?
                """,
            tenant(),
            "%" + value + "%",
            Math.max(0, offset)
        );
    }

    @GetMapping("/changes")
    List<Map<String, Object>> changes(@RequestParam(defaultValue = "0") int offset) {
        return db.queryForList(
            """
            SELECT c.id,c.reason,c.action,c.status,c.recovered,c.intact,c.created_at AS createdAt,
                   c.applicant,u.name AS createdBy,r.name AS reviewedBy,c.reviewed_at AS reviewedAt,
                   l.token,l.kind,x.token AS replacementToken,o.order_no AS orderNo,x.status AS labelStatus
            FROM print_change c JOIN print_label l ON c.label_id=l.id
            JOIN print_order o ON l.order_id=o.id
            LEFT JOIN print_label x ON x.id=c.replacement_id
            JOIN app_user u ON u.id=c.applicant LEFT JOIN app_user r ON r.id=c.reviewer
            WHERE c.tenant_id=? ORDER BY c.id DESC LIMIT 51 OFFSET ?
            """,
            tenant(),
            Math.max(0, offset)
        );
    }

    @PostMapping("/labels/{id}/changes")
    @Transactional
    public Map<String, Long> apply(@PathVariable long id, @Valid @RequestBody Change data) {
        Account a = write("print.write");
        long t = a.tenantId;
        var label = store.one("SELECT * FROM print_label WHERE tenant_id=? AND id=? FOR UPDATE", t, id);
        if (!"ACTIVE".equals(label.get("status"))) throw Failure.conflict("仅可为已启用的标签申请换标");
        if (
            "REPRINT".equals(data.action) && ("UNIT".equals(label.get("kind")) || !data.recovered || !data.intact)
        ) throw invalid("仅原包装完整、清单无误且旧标已收回的物流标签可补印原码");
        if (
            !db
                .queryForList(
                    """
                    SELECT id FROM print_change WHERE (label_id=? AND status='WAITING')
                        OR (replacement_id=? AND status='APPROVED')
                    """,
                    id,
                    id
                )
                .isEmpty()
        ) throw Failure.conflict("该标签已有待审批或待领取的申请");
        long change = store.insert(
            """
            INSERT INTO print_change(tenant_id,label_id,action,reason,recovered,intact,applicant)
            VALUES(?,?,?,?,?,?,?)
            """,
            t,
            id,
            data.action,
            data.reason.trim(),
            data.recovered,
            data.intact,
            a.id
        );
        engine.log(
            t,
            (long) label.get("order_id"),
            a.id,
            data.action.equals("REPRINT") ? "申请补印" : "申请换码",
            data.reason
        );
        return Map.of("id", change);
    }

    @PostMapping("/changes/{id}/review")
    @Transactional
    public void review(@PathVariable long id, @RequestBody @Valid Review data) {
        Account a = write("print.approve");
        long t = a.tenantId;
        var c = store.one("SELECT * FROM print_change WHERE tenant_id=? AND id=? FOR UPDATE", t, id);
        if (!"WAITING".equals(c.get("status"))) throw Failure.conflict("此申请已处理");
        if (Objects.equals(c.get("applicant"), a.id)) throw new Failure(403, "请由其他审批人处理该申请");
        long labelId = (long) c.get("label_id");
        var label = store.one("SELECT * FROM print_label WHERE tenant_id=? AND id=? FOR UPDATE", t, labelId);
        if (!"ACTIVE".equals(label.get("status"))) throw Failure.conflict("标签已失效");
        long orderId = (long) label.get("order_id");
        Long replacement = null;
        if (data.approve) {
            if ("REPRINT".equals(c.get("action"))) replacement = labelId;
            else {
                String mode = (String) label.get("mode");
                String pin = mode.equals("SCRATCH") ? "S" + PrintSecrets.code(15) : null;
                db.update("UPDATE print_label SET status='REPLACED' WHERE id=?", labelId);
                db.update("DELETE FROM print_material WHERE label_id=?", labelId);
                replacement = store.insert(
                    """
                    INSERT INTO print_label(tenant_id,order_id,item_id,container_id,kind,mode,token,inner_token,scratch_hash,status)
                    VALUES(?,?,?,?,?,?,?,?,?,'ACTIVE')
                    """,
                    t,
                    orderId,
                    label.get("item_id"),
                    label.get("container_id"),
                    label.get("kind"),
                    mode,
                    PrintSecrets.code(26),
                    mode.equals("INNER") ? PrintSecrets.code(26) : null,
                    pin == null ? null : PrintSecrets.hash(pin)
                );
                if (pin != null) db.update(
                    "INSERT INTO print_material(label_id,scratch_code) VALUES(?,?)",
                    replacement,
                    pin
                );
            }
        }
        String result = data.approve ? "APPROVED" : "REJECTED";
        db.update(
            "UPDATE print_change SET status=?,reviewer=?,reviewed_at=NOW(),replacement_id=? WHERE id=?",
            result,
            a.id,
            replacement,
            id
        );
        engine.log(t, orderId, a.id, data.approve ? "通过审批" : "驳回申请", "申请 " + id + " · " + c.get("reason"));
        gate.audit(a, t, "PRINT_REVIEW", String.valueOf(id), result);
    }

    // Only the applicant can retrieve the approved replacement. A second physical reprint requires new approval.
    @PostMapping("/changes/{id}/export")
    @Transactional
    public Map<String, Object> replacement(@PathVariable long id) {
        Account a = write("print.write");
        var c = store.one(
            "SELECT * FROM print_change WHERE tenant_id=? AND id=? AND applicant=? FOR UPDATE",
            a.tenantId,
            id,
            a.id
        );
        if (!"APPROVED".equals(c.get("status"))) throw Failure.conflict("当前申请不可领取");
        long label = (long) c.get("replacement_id");
        var row = store.one(
            PUBLIC_COLUMNS +
                ", l.inner_token AS innerToken,m.scratch_code AS scratch,CAST(o.layout AS CHAR) layout " +
                LABEL_JOINS +
                " LEFT JOIN print_material m ON m.label_id=l.id WHERE l.tenant_id=? AND l.id=? AND l.status='ACTIVE'",
            a.tenantId,
            label
        );
        db.update("UPDATE print_change SET status='ISSUED' WHERE id=?", id);
        db.update("DELETE FROM print_material WHERE label_id=?", label);
        gate.audit(a, a.tenantId, "PRINT_REISSUE", String.valueOf(id), "ISSUED");
        return row;
    }
}
