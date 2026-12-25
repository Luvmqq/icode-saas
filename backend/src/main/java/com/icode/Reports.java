package com.icode;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.RequestContextHolder;

@RestController
@Profile("!worker")
@RequestMapping("/api/v2/reports")
public class Reports {

    private final Store store;
    private final Gate gate;
    private final JdbcTemplate db;
    private final ObjectMapper mapper;
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");

    Reports(Store store, Gate gate, ObjectMapper mapper) {
        this.store = store;
        this.gate = gate;
        this.mapper = mapper;
        this.db = store.db;
    }

    record Filter(
        @NotBlank String topic,
        LocalDate from,
        LocalDate to,
        @Size(max = 100) String search,
        @Size(max = 100) String category,
        @Size(max = 100) String area,
        @Min(0) int offset
    ) {}

    record Download(@Valid @NotNull Filter filter, @Pattern(regexp = "XLSX|PDF") @NotNull String kind) {}

    record Tile(
        @NotBlank String metric,
        @NotNull @Pattern(regexp = "number|line|bar|map|pie") String chart,
        @Min(1) @Max(3) int width,
        @Min(1) @Max(2) int height
    ) {}

    record Board(
        Long id,
        Integer version,
        @Size(max = 72) @NotBlank String name,
        boolean shared,
        @Size(min = 1, max = 16) @NotNull List<@Valid @NotNull Tile> tiles
    ) {}

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new Failure(400, "无法保存当前配置");
        }
    }

    private static long tenant(Account a) {
        return a.tenantId == null ? 0 : a.tenantId;
    }

    private String kind(Account a) {
        var req = RequestContextHolder.currentRequestAttributes();
        String key = "reports.kind." + a.tenantId;
        if (req.getAttribute(key, 0) instanceof String kind) return kind;
        String result = db.queryForObject("SELECT kind FROM tenant WHERE id=?", String.class, a.tenantId);
        req.setAttribute(key, result, 0);
        return result;
    }

    private boolean available(Account a, ReportsSource t) {
        if (t.platform() != (a.tenantId == null)) return false;
        var permissions = gate.permissions(a);
        if (t.platform()) {
            return switch (t.key()) {
                case "orders", "renew" -> permissions.contains("platform.sales") ||
                permissions.contains("platform.finance");
                case "cash", "refund" -> permissions.contains("platform.finance");
                default -> permissions.contains("platform.tenants");
            };
        }
        if (!permissions.contains(t.access())) return false;
        return switch (t.key()) {
            case "recall", "risk", "scans", "coupons", "redeemed" -> "MAKER".equals(kind(a));
            case "store", "sales" -> "STORE".equals(kind(a));
            default -> true;
        };
    }

    private boolean allowed(Account a, ReportsSource t, long maker, long wh, long shop, boolean export) {
        if (t.platform()) return a.tenantId == null && available(a, t);
        // A scoped role must match the complete dimension tuple. A missing dimension cannot match a restricted grant.
        long m = maker == 0 ? -1 : maker,
            w = wh == 0 ? -1 : wh,
            s = shop == 0 ? -1 : shop;
        return (
            gate.allowed(a, "report.read", m, w, s) &&
            gate.allowed(a, t.access(), m, w, s) &&
            (!export || gate.allowed(a, "report.export", m, w, s))
        );
    }

    private Map<String, Object> clock() {
        return store.one(
            """
            SELECT DATE_FORMAT(last_sync+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') AS synced,
                   DATE_FORMAT(last_full+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') AS rebuilt,
                   requested FROM report_refresh WHERE id=1
            """
        );
    }

    @GetMapping("/catalog")
    Map<String, Object> catalog() {
        Account a = gate.require("report.read");
        var topics = ReportsSource.ALL.stream()
            .filter(t -> available(a, t))
            .map(t -> Map.of("key", t.key(), "title", t.title(), "unit", t.unit(), "cached", t.cached()))
            .toList();
        return Map.of("topics", topics, "clock", clock());
    }

    @PostMapping("/rebuild")
    @Transactional
    public void rebuild() {
        Account a = gate.require("report.read");
        if (a.tenantId != null || !Boolean.TRUE.equals(a.isOwner)) throw Gate.forbidden();
        db.update("UPDATE report_refresh SET requested=1 WHERE id=1");
        gate.audit(a, null, "REPORT_REBUILD", "全量汇总", "已排队");
    }

    private record Acc(TreeMap<String, Long> numbers, Map<String, Long> counts) {
        Acc() {
            this(new TreeMap<>(), new TreeMap<>());
        }

        void add(String key, long value, long count) {
            numbers.merge(key, value, Long::sum);
            counts.merge(key, count, Long::sum);
        }

        Map<String, Number> asMap(ReportsSource t) {
            Map<String, Number> values = new LinkedHashMap<>();
            numbers.forEach((key, value) -> values.put(key, t.value(value, counts.get(key))));
            return values;
        }
    }

    private static final class Totals {

        long amount = 0,
            count = 0;
        Acc days = new Acc(),
            regions = new Acc(),
            states = new Acc();
        Set<Long> distinct = new HashSet<>();

        void add(String day, String region, long value, long n) {
            amount += value;
            count += n;
            days.add(day, value, n);
            regions.add(region, value, n);
        }

        Map<String, Object> summary(ReportsSource t) {
            var result = new LinkedHashMap<String, Object>();
            result.put("total", t.value(amount, count));
            result.put("count", count);
            result.put("days", days.asMap(t));
            result.put("areas", regions.asMap(t));
            if (!states.numbers.isEmpty()) result.put("categories", states.asMap(t));
            if (t.key().equals("scans") && !states.numbers.isEmpty()) result.put("distinct", distinct.size());
            return result;
        }
    }

    private record Scope(long maker, long warehouse, long shop) {}

    private Map<String, Totals> rollups(Account a, LocalDate from, LocalDate to, List<ReportsSource> topics) {
        var result = new LinkedHashMap<String, Totals>();
        Map<String, ReportsSource> types = new HashMap<>();
        for (var t : topics)
            if (t.cached() && available(a, t)) {
                types.put(t.key(), t);
                result.put(t.key(), new Totals());
            }
        if (types.isEmpty()) return result;
        var access = new HashMap<String, Map<Scope, Boolean>>();
        var sql = new StringBuilder("SELECT * FROM report_day WHERE tenant_id=?");
        var args = new ArrayList<Object>();
        args.add(tenant(a));
        if (from != null) {
            sql.append(" AND day_on>=?");
            args.add(from);
        }
        if (to != null) {
            sql.append(" AND day_on<=?");
            args.add(to);
        }
        db.query(
            sql.toString(),
            (RowCallbackHandler) rs -> {
                var t = types.get(rs.getString("series"));
                if (t == null) return;
                var s = new Scope(rs.getLong("maker_id"), rs.getLong("warehouse_id"), rs.getLong("shop_id"));
                if (
                    !access
                        .computeIfAbsent(t.key(), k -> new HashMap<>())
                        .computeIfAbsent(s, k -> allowed(a, t, k.maker, k.warehouse, k.shop, false))
                ) return;
                result
                    .get(t.key())
                    .add(rs.getString("day_on"), rs.getString("area"), rs.getLong("amount"), rs.getLong("measures"));
            },
            args.toArray()
        );
        return result;
    }

    private static String clean(String s) {
        return s == null ? "" : s.strip();
    }

    private Map<String, Object> query(Account a, Filter f, boolean download, boolean dashboard) {
        var t = ReportsSource.find(f.topic);
        if (!available(a, t)) throw Gate.forbidden();
        if (f.from != null && f.to != null && f.to.isBefore(f.from)) throw new Failure(
            400,
            "结束日期应晚于或等于开始日期"
        );
        StringBuilder sql = new StringBuilder(
            "SELECT q.*,DATE_FORMAT(q.happened+INTERVAL 8 HOUR,'%Y-%m-%d %H:%i:%s') local_time FROM ("
        );
        sql.append(t.sql()).append(") q WHERE q.tenant_id=?");
        var args = new ArrayList<Object>();
        args.add(tenant(a));
        if (f.from != null) {
            sql.append(" AND q.happened>=?");
            args.add(f.from.atStartOfDay().minusHours(8));
        }
        if (f.to != null) {
            sql.append(" AND q.happened<?");
            args.add(f.to.plusDays(1).atStartOfDay().minusHours(8));
        }
        if (!clean(f.search).isEmpty()) {
            sql.append(" AND LOCATE(?,CONCAT_WS(' ',q.ref,q.subject,q.note,q.event_type,q.area))>0");
            args.add(clean(f.search));
        }
        if (!clean(f.category).isEmpty()) {
            sql.append(" AND q.event_type=?");
            args.add(clean(f.category));
        }
        if (!clean(f.area).isEmpty()) {
            sql.append(" AND q.area=?");
            args.add(clean(f.area));
        }
        sql.append(" ORDER BY q.happened DESC,q.ref DESC,q.entity DESC");
        var rows = new ArrayList<Map<String, Object>>();
        var totals = new Totals();
        var checks = new HashMap<Scope, Boolean>();
        db.query(
            sql.toString(),
            (RowCallbackHandler) rs -> {
                var s = new Scope(rs.getLong("maker_id"), rs.getLong("warehouse_id"), rs.getLong("shop_id"));
                if (!checks.computeIfAbsent(s, k -> allowed(a, t, k.maker, k.warehouse, k.shop, download))) return;
                String time = rs.getString("local_time"),
                    area = rs.getString("area"),
                    category = rs.getString("event_type");
                long amount = rs.getLong("amount");
                totals.add(time.substring(0, 10), area, amount, 1);
                totals.states.add(category, amount, 1);
                if (t.key().equals("scans")) totals.distinct.add(rs.getLong("entity"));
                if (dashboard) return;
                if (!download && (totals.count <= f.offset || rows.size() >= 40)) return;
                if (rows.size() >= 5000) throw new Failure(400, "导出超过 5,000 行，请缩小日期或筛选范围");
                var r = new LinkedHashMap<String, Object>();
                r.put("time", time);
                r.put("ref", rs.getString("ref"));
                r.put("subject", rs.getString("subject"));
                r.put("category", category);
                r.put("area", area);
                r.put("value", t.value(amount, 1));
                r.put("note", rs.getString("note"));
                rows.add(r);
            },
            args.toArray()
        );
        var out = totals.summary(t);
        out.put("rows", rows);
        out.put("topic", t.key());
        out.put("title", t.title());
        out.put("unit", t.unit());
        if (
            !dashboard &&
            !download &&
            t.cached() &&
            clean(f.search).isEmpty() &&
            clean(f.category).isEmpty() &&
            clean(f.area).isEmpty()
        ) {
            var day = rollups(a, f.from, f.to, List.of(t)).get(t.key());
            out.put("rollup", t.value(day.amount, day.count));
            out.put("consistent", day.amount == totals.amount && day.count == totals.count);
            out.put("clock", clock());
        }
        return out;
    }

    @PostMapping("/query")
    Map<String, Object> query(@Valid @RequestBody Filter f) {
        return query(gate.require("report.read"), f, false, false);
    }

    @PostMapping("/downloads")
    @Transactional
    public Map<String, Long> create(@Valid @RequestBody Download d) {
        var a = gate.require("report.export");
        gate.require("report.read");
        if (!available(a, ReportsSource.find(d.filter.topic))) throw Gate.forbidden();
        return Map.of(
            "id",
            store.insert(
                "INSERT INTO report_download(tenant_id,actor_id,request_json,kind) VALUES(?,?,?,?)",
                a.tenantId,
                a.id,
                json(d.filter),
                d.kind
            )
        );
    }

    @PostMapping("/downloads/{id}")
    @Transactional
    public Map<String, Object> fetch(@PathVariable long id) throws JsonProcessingException {
        var a = gate.require("report.export");
        gate.require("report.read");
        var request = store.one(
            """
            SELECT CAST(request_json AS CHAR) config,kind FROM report_download
            WHERE id=? AND actor_id=? AND tenant_id<=>? AND consumed_at IS NULL
              AND created_at>=CURRENT_TIMESTAMP-INTERVAL 5 MINUTE FOR UPDATE
            """,
            id,
            a.id,
            a.tenantId
        );
        Filter f = mapper.readValue((String) request.get("config"), Filter.class);
        Map<String, Object> output = query(a, f, true, false);
        db.update("UPDATE report_download SET consumed_at=NOW() WHERE id=?", id);
        gate.audit(a, a.tenantId, "REPORT_EXPORT", f.topic, request.get("kind") + " " + output.get("count") + " 行");
        return output;
    }

    @GetMapping("/summary")
    Map<String, Object> summary(
        @RequestParam(defaultValue = "30") int days,
        @RequestParam(defaultValue = "") String metrics
    ) {
        var a = gate.require("report.read");
        var keys = new HashSet<>(List.of(metrics.split(",")));
        var topics = ReportsSource.ALL.stream()
            .filter(t -> available(a, t) && (metrics.isBlank() || keys.contains(t.key())))
            .toList();
        LocalDate today = LocalDate.now(ZONE),
            from = today.minusDays(Math.clamp(days, 1, 365) - 1L);
        var values = new LinkedHashMap<String, Object>();
        var stats = rollups(a, from, today, topics);
        for (var t : topics) {
            if (t.cached()) values.put(t.key(), stats.get(t.key()).summary(t));
            else values.put(t.key(), query(a, new Filter(t.key(), null, null, null, null, null, 0), false, true));
        }
        return Map.of("data", values, "clock", clock(), "from", from, "to", today);
    }

    private boolean canDesign(Account a, Tile item) {
        return available(a, ReportsSource.find(item.metric));
    }

    @GetMapping("/boards")
    List<Map<String, Object>> boards() throws JsonProcessingException {
        var a = gate.require("report.read");
        var boards = db.queryForList(
            """
            SELECT id,name,version,owner_id AS ownerId,is_shared AS shared,CAST(layout AS CHAR) tiles
            FROM report_board WHERE tenant_id<=>? AND (owner_id=? OR is_shared=1)
            ORDER BY updated_at DESC,id DESC
            """,
            a.tenantId,
            a.id
        );
        for (var b : boards) {
            var list = mapper.readValue((String) b.get("tiles"), Tile[].class);
            b.put(
                "tiles",
                Arrays.stream(list)
                    .filter(tile -> canDesign(a, tile))
                    .toList()
            );
        }
        return boards;
    }

    @PostMapping("/boards")
    @Transactional
    public Map<String, Long> save(@Valid @RequestBody Board b) {
        var a = gate.require("report.design");
        gate.require("report.read");
        if (!b.tiles.stream().allMatch(item -> canDesign(a, item))) throw Gate.forbidden();
        long id;
        if (b.id == null) {
            id = store.insert(
                "INSERT INTO report_board(tenant_id,owner_id,name,layout,is_shared) VALUES(?,?,?,?,?)",
                a.tenantId,
                a.id,
                b.name.strip(),
                json(b.tiles),
                b.shared
            );
        } else {
            id = b.id;
            if (
                db.update(
                    """
                    UPDATE report_board SET name=?,layout=?,is_shared=?,version=version+1
                    WHERE id=? AND owner_id=? AND tenant_id<=>? AND version=?
                    """,
                    b.name.strip(),
                    json(b.tiles),
                    b.shared,
                    id,
                    a.id,
                    a.tenantId,
                    b.version
                ) !=
                1
            ) throw Failure.conflict("大屏版本已变更或当前账号无编辑权");
        }
        gate.audit(a, a.tenantId, "REPORT_BOARD", b.name, b.shared ? "发布" : "保存");
        return Map.of("id", id);
    }

    @DeleteMapping("/boards/{id}")
    @Transactional
    public void delete(@PathVariable long id) {
        var a = gate.require("report.design");
        if (
            db.update("DELETE FROM report_board WHERE id=? AND owner_id=? AND tenant_id<=>?", id, a.id, a.tenantId) !=
            1
        ) throw Failure.missing();
        gate.audit(a, a.tenantId, "REPORT_BOARD", String.valueOf(id), "删除");
    }
}
