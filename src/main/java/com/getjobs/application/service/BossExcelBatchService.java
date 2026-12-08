package com.getjobs.application.service;

import com.getjobs.worker.boss.Boss;
import com.getjobs.worker.boss.BossConfig;
import com.getjobs.worker.dto.JobProgressMessage;
import com.getjobs.worker.manager.PlaywrightManager;
import com.getjobs.worker.service.BossJobService;
import com.getjobs.worker.utils.Job;
import lombok.Getter;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.net.URI;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Excel 批次投递服务。上传只在本地解析并生成预览；只有 start 接口才会操作 Boss 页面。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BossExcelBatchService {
    private static final String PLATFORM = "boss-excel";
    private static final int MAX_ROWS = 500;
    private final ConfigService configService;
    private final PlaywrightManager playwrightManager;
    private final BossJobService bossJobService;
    private final ObjectProvider<Boss> bossProvider;

    private volatile Batch batch;
    private volatile boolean running;
    private volatile long startedAt;
    private final AtomicBoolean stopRequested = new AtomicBoolean();
    private final List<Consumer<JobProgressMessage>> listeners = new CopyOnWriteArrayList<>();

    public void addListener(Consumer<JobProgressMessage> listener) { listeners.add(listener); }
    public void removeListener(Consumer<JobProgressMessage> listener) { listeners.remove(listener); }

    public synchronized Map<String, Object> upload(MultipartFile file) {
        if (file == null || file.isEmpty()) throw new IllegalArgumentException("请选择 Excel 文件");
        String name = Optional.ofNullable(file.getOriginalFilename()).orElse("").toLowerCase(Locale.ROOT);
        if (!name.endsWith(".xlsx") && !name.endsWith(".xls")) {
            throw new IllegalArgumentException("仅支持 .xlsx 或 .xls 文件");
        }
        if (running) throw new IllegalStateException("当前批次正在投递，请先停止任务");
        try (InputStream in = file.getInputStream(); Workbook workbook = WorkbookFactory.create(in)) {
            Sheet sheet = findJobsSheet(workbook);
            if (sheet == null) throw new IllegalArgumentException("未找到包含公司、岗位名称和打招呼话术的岗位清单工作表");
            Batch parsed = parse(sheet, file.getOriginalFilename());
            if (parsed.rows.size() > MAX_ROWS) throw new IllegalArgumentException("一次最多处理 " + MAX_ROWS + " 条岗位");
            if (parsed.rows.isEmpty()) throw new IllegalArgumentException("岗位清单中没有可识别的数字序号数据行");
            batch = parsed;
            return preview(parsed);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            log.warn("解析 Excel 失败", e);
            throw new IllegalArgumentException("Excel 解析失败：" + firstMessage(e));
        }
    }

    public synchronized Map<String, Object> start(String batchId, Collection<Integer> rowNumbers, Integer delaySeconds,
                                                   boolean includeManualRows) {
        Batch current = batch;
        // batchId 是可选的并发保护字段，兼容旧版前端只提交 rowNumbers 的请求。
        if (current == null || (batchId != null && !batchId.equals(current.id))) throw new IllegalArgumentException("批次已失效，请重新上传");
        if (running) throw new IllegalStateException("Excel 投递任务已在运行中");
        if (bossJobService.isRunning()) throw new IllegalStateException("已有 Boss 投递任务正在运行，请先停止后再开始 Excel 代投");
        if (playwrightManager.isPlaywrightBusy()) throw new IllegalStateException("已有其他 Boss 投递任务正在运行，请先停止后再开始 Excel 代投");
        if (!playwrightManager.isLoggedIn("boss")) throw new IllegalStateException("请先登录Boss直聘");
        Set<Integer> requested = rowNumbers == null ? Set.of() : new LinkedHashSet<>(rowNumbers);
        List<ExcelRow> selected = current.rows.stream()
                .filter(r -> requested.contains(r.getSourceRow())
                        && r.getResult() == null
                        && (r.isEligible() || (includeManualRows && r.canBeManuallySelected())))
                .toList();
        if (selected.isEmpty()) throw new IllegalArgumentException("没有可执行的岗位，请勾选有效链接且状态为未投递的行");
        running = true;
        stopRequested.set(false);
        startedAt = System.currentTimeMillis();
        int delay = delaySeconds == null ? 8 : Math.max(2, Math.min(delaySeconds, 120));
        emit(JobProgressMessage.info(PLATFORM, "Excel 批次开始，共 " + selected.size() + " 个岗位"));
        Thread worker = new Thread(() -> runBatch(current, selected, delay), "boss-excel-batch");
        worker.setDaemon(true);
        worker.start();
        return Map.of("success", true, "status", "started", "batchId", current.id, "total", selected.size(), "delaySeconds", delay);
    }

    private void runBatch(Batch current, List<ExcelRow> selected, int delaySeconds) {
        try {
            playwrightManager.ensureReady();
            BossConfig config = configService.getBossConfig();
            Boss boss = bossProvider.getObject();
            boss.setPage(playwrightManager.getBossPage());
            boss.setConfig(config);
            boss.setShouldStopCallback(stopRequested::get);
            boss.setProgressCallback((message, cur, total) -> emit(JobProgressMessage.info(PLATFORM, message)));
            boss.prepare();
            playwrightManager.pauseBossMonitoring();
            playwrightManager.callOnPlaywright(() -> {
                for (int i = 0; i < selected.size(); i++) {
                    if (stopRequested.get()) break;
                    ExcelRow row = selected.get(i);
                    JobProgressMessage started = JobProgressMessage.progress(PLATFORM,
                            "正在投递：" + row.getCompany() + " / " + row.getJobName(), i, selected.size());
                    started.setRowNumber(row.getSourceRow());
                    emit(started);
                    Job job = row.toJob();
                    boolean success;
                    try {
                        success = boss.submitByUrl(row.getJobUrl(), job, row.getGreeting());
                    } catch (Exception e) {
                        success = false;
                        log.warn("Excel 行 {} 投递异常", row.getSourceRow(), e);
                    }
                    row.setResult(success ? "已投递" : "投递失败");
                    JobProgressMessage finished = JobProgressMessage.progress(PLATFORM,
                            (success ? "已投递：" : "投递失败：") + row.getCompany() + " / " + row.getJobName(), i + 1, selected.size());
                    finished.setRowNumber(row.getSourceRow());
                    emit(finished);
                    if (i + 1 < selected.size() && !stopRequested.get()) {
                        try { Thread.sleep(delaySeconds * 1000L); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                    }
                }
                return null;
            });
            emit(stopRequested.get() ? JobProgressMessage.warning(PLATFORM, "Excel 投递已停止")
                    : JobProgressMessage.success(PLATFORM, "Excel 批次完成"));
        } catch (Exception e) {
            log.error("Excel 批次执行失败", e);
            emit(JobProgressMessage.error(PLATFORM, "Excel 投递失败：" + firstMessage(e)));
        } finally {
            running = false;
            startedAt = 0L;
            stopRequested.set(false);
            try { playwrightManager.resumeBossMonitoring(); } catch (Exception ignored) {}
        }
    }

    public synchronized Map<String, Object> stop() {
        if (!running) return Map.of("success", false, "status", "idle", "message", "没有正在运行的Excel投递任务");
        stopRequested.set(true);
        return Map.of("success", true, "status", "stopping", "message", "已发送停止请求");
    }

    public Map<String, Object> status() {
        Batch current = batch;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("success", true); out.put("running", running); out.put("isRunning", running);
        out.put("batchId", current == null ? null : current.id);
        out.put("total", current == null ? 0 : current.rows.size());
        out.put("startedAt", startedAt == 0 ? null : startedAt);
        out.put("rows", current == null ? List.of() : current.rows.stream().map(ExcelRow::toMap).toList());
        return out;
    }

    private void emit(JobProgressMessage message) { for (Consumer<JobProgressMessage> listener : listeners) try { listener.accept(message); } catch (Exception ignored) {} }

    private Map<String, Object> preview(Batch b) {
        Map<String, Object> out = new LinkedHashMap<>(); out.put("success", true); out.put("batchId", b.id); out.put("filename", b.filename);
        out.put("total", b.rows.size()); out.put("eligible", b.rows.stream().filter(ExcelRow::isEligible).count()); out.put("rows", b.rows.stream().map(ExcelRow::toMap).toList()); return out;
    }

    private Sheet findJobsSheet(Workbook workbook) {
        for (Sheet sheet : workbook) {
            for (int r = 0; r < Math.min(sheet.getLastRowNum() + 1, 30); r++) {
                Map<String, Integer> headers = headerMap(sheet.getRow(r));
                if (headers.containsKey("sequence") && headers.containsKey("company")
                        && headers.containsKey("jobname") && headers.containsKey("greeting")) return sheet;
            }
        }
        return null;
    }

    private Batch parse(Sheet sheet, String filename) {
        int headerRow = -1; Map<String, Integer> h = Map.of();
        for (int r = 0; r <= Math.min(sheet.getLastRowNum(), 30); r++) {
            Map<String, Integer> candidate = headerMap(sheet.getRow(r));
            if (candidate.containsKey("sequence") && candidate.containsKey("company")
                    && candidate.containsKey("jobname") && candidate.containsKey("greeting")) { headerRow = r; h = candidate; break; }
        }
        if (headerRow < 0) throw new IllegalArgumentException("未找到岗位清单表头");
        List<ExcelRow> rows = new ArrayList<>(); DataFormatter formatter = new DataFormatter(Locale.CHINA);
        for (int r = headerRow + 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r); if (row == null) continue;
            String sequence = value(row, h.get("sequence"), formatter);
            if (!sequence.matches("\\d+")) continue;
            String priority = value(row, h.get("priority"), formatter);
            String company = value(row, h.get("company"), formatter), jobName = value(row, h.get("jobname"), formatter);
            String location = value(row, h.get("location"), formatter), experience = value(row, h.get("experience"), formatter), degree = value(row, h.get("degree"), formatter), salary = value(row, h.get("salary"), formatter);
            String match = value(row, h.get("match"), formatter);
            String risk = value(row, h.get("risk"), formatter), greeting = value(row, h.get("greeting"), formatter), status = value(row, h.get("status"), formatter);
            Cell urlCell = h.containsKey("joburl") ? row.getCell(h.get("joburl")) : null;
            String url = hyperlink(urlCell, formatter);
            String reason = null;
            if (url == null) reason = "没有有效的 Boss 直达链接";
            else if (greeting.isBlank()) reason = "缺少打招呼话术";
            else if (!status.startsWith("未投递")) reason = "状态不是未投递";
            else if (status.contains("经验超标") || status.contains("仅参考") || status.contains("需确认") || status.contains("需核实")) reason = "状态含需人工确认标记";
            boolean eligible = reason == null;
            rows.add(new ExcelRow(r + 1, Integer.parseInt(sequence), priority, company, jobName, location, experience, degree, salary, match, risk, url, greeting, status, eligible, reason));
        }
        return new Batch(UUID.randomUUID().toString(), filename, rows);
    }

    private Map<String, Integer> headerMap(Row row) {
        if (row == null) return Map.of(); Map<String, Integer> out = new HashMap<>(); DataFormatter f = new DataFormatter(Locale.CHINA);
        for (Cell c : row) { String key = normalize(f.formatCellValue(c)); if (!key.isBlank()) out.put(key, c.getColumnIndex()); } return out;
    }
    private String normalize(String s) {
        if (s == null) return "";
        String raw = s.replaceAll("[\\s\\n\\r（）()：:【】、/\\\\]+", "");
        if (raw.contains("岗位JD直达链接")) return "joburl";
        if (raw.contains("打招呼话术")) return "greeting";
        if (raw.contains("岗位名称")) return "jobname";
        if (raw.contains("公司")) return "company";
        if (raw.contains("序号")) return "sequence";
        if (raw.contains("优先级")) return "priority";
        if (raw.contains("区域")) return "location";
        if (raw.contains("经验要求")) return "experience";
        if (raw.contains("学历要求")) return "degree";
        if (raw.contains("薪资") && raw.contains("BOSS")) return "salary";
        if (raw.contains("匹配点")) return "match";
        if (raw.contains("风险") || raw.contains("不足")) return "risk";
        if (raw.equals("状态")) return "status";
        return raw.toLowerCase(Locale.ROOT);
    }
    private String value(Row row, Integer index, DataFormatter f) { return index == null || index < 0 || row.getCell(index) == null ? "" : f.formatCellValue(row.getCell(index)).trim(); }
    private String hyperlink(Cell cell, DataFormatter f) {
        if (cell == null) return null;
        Hyperlink link = cell.getHyperlink();
        String target = link == null ? null : link.getAddress();
        if (target == null || target.isBlank()) target = f.formatCellValue(cell).trim();
        if (target == null || target.isBlank()) return null;
        try {
            URI uri = URI.create(target.trim());
            String path = uri.getPath();
            String host = uri.getHost();
            if (!"https".equalsIgnoreCase(uri.getScheme())
                    || host == null || !host.equalsIgnoreCase("www.zhipin.com")
                    || path == null || !path.startsWith("/job_detail/")) return null;
            return target.trim();
        } catch (Exception e) {
            return null;
        }
    }
    private String firstMessage(Throwable e) { return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage().split("\\n")[0]; }

    private record Batch(String id, String filename, List<ExcelRow> rows) {}
    @Getter
    private static final class ExcelRow {
        private final int sourceRow, sequence; private final String priority, company, jobName, location, experience, degree, salary, match, risk, jobUrl, greeting, status, reason; private final boolean eligible; private volatile String result;
        ExcelRow(int sourceRow,int sequence,String priority,String company,String jobName,String location,String experience,String degree,String salary,String match,String risk,String jobUrl,String greeting,String status,boolean eligible,String reason){this.sourceRow=sourceRow;this.sequence=sequence;this.priority=priority;this.company=company;this.jobName=jobName;this.location=location;this.experience=experience;this.degree=degree;this.salary=salary;this.match=match;this.risk=risk;this.jobUrl=jobUrl;this.greeting=greeting;this.status=status;this.eligible=eligible;this.reason=reason;}
        void setResult(String result){this.result=result;}
        boolean canBeManuallySelected(){
            return jobUrl != null && !jobUrl.isBlank() && greeting != null && !greeting.isBlank()
                    && status != null && status.startsWith("未投递");
        }
        Job toJob(){ Job j=new Job(); j.setHref(jobUrl); j.setCompanyName(company); j.setJobName(jobName); j.setJobArea(location); j.setSalary(salary); return j; }
        Map<String,Object> toMap(){ Map<String,Object> m=new LinkedHashMap<>(); m.put("rowNumber",sourceRow);m.put("sourceRow",sourceRow);m.put("sequence",sequence);m.put("priority",priority);m.put("company",company);m.put("jobTitle",jobName);m.put("jobName",jobName);m.put("location",location);m.put("experience",experience);m.put("degree",degree);m.put("salary",salary);m.put("match",match);m.put("risk",risk);m.put("jobUrl",jobUrl);m.put("greeting",greeting);m.put("status",result==null?status:result);m.put("eligible",eligible);m.put("autoEligible",eligible);m.put("skipReason",reason);m.put("result",result); return m; }
    }
}
