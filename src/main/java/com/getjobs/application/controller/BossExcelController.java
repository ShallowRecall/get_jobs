package com.getjobs.application.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.getjobs.application.service.BossExcelBatchService;
import com.getjobs.worker.dto.JobProgressMessage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;

@Slf4j
@RestController
@RequestMapping("/api/boss/excel")
@CrossOrigin(origins = "*")
@RequiredArgsConstructor
public class BossExcelController {
    private final BossExcelBatchService service;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final List<SseEmitter> emitters = new CopyOnWriteArrayList<>();

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> upload(@RequestParam("file") MultipartFile file) {
        try { return ResponseEntity.ok(service.upload(file)); }
        catch (IllegalArgumentException e) { return ResponseEntity.badRequest().body(error(e)); }
        catch (IllegalStateException e) { return ResponseEntity.badRequest().body(error(e)); }
        catch (Exception e) { log.error("Excel上传失败", e); return ResponseEntity.internalServerError().body(Map.of("success", false, "message", "上传失败")); }
    }

    @PostMapping("/start")
    public ResponseEntity<?> start(@RequestBody StartRequest request) {
        try {
            return ResponseEntity.ok(service.start(
                    request == null ? null : request.batchId(),
                    request == null ? null : request.rowNumbers(),
                    request == null ? null : request.delaySeconds(),
                    request != null && Boolean.TRUE.equals(request.includeManualRows())));
        }
        catch (IllegalArgumentException e) { return ResponseEntity.badRequest().body(error(e)); }
        catch (IllegalStateException e) { return ResponseEntity.badRequest().body(error(e)); }
        catch (Exception e) { log.error("Excel投递启动失败", e); return ResponseEntity.internalServerError().body(error(e)); }
    }

    @PostMapping("/stop")
    public ResponseEntity<?> stop() { return ResponseEntity.ok(service.stop()); }
    @GetMapping("/status")
    public ResponseEntity<?> status() { return ResponseEntity.ok(service.status()); }

    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream() {
        SseEmitter emitter = new SseEmitter(0L); emitters.add(emitter);
        var listener = (java.util.function.Consumer<JobProgressMessage>) message -> {
            try { emitter.send(SseEmitter.event().name("progress").data(write(message))); }
            catch (Exception e) { emitters.remove(emitter); try { emitter.complete(); } catch (Exception ignored) {} }
        };
        service.addListener(listener);
        emitter.onCompletion(() -> { service.removeListener(listener); emitters.remove(emitter); });
        emitter.onTimeout(() -> { service.removeListener(listener); emitters.remove(emitter); });
        try { emitter.send(SseEmitter.event().name("connected").data("{\"message\":\"已连接Excel投递进度\"}")); } catch (IOException ignored) {}
        return emitter;
    }

    private String write(Object value) { try { return objectMapper.writeValueAsString(value); } catch (Exception e) { return "{}"; } }
    private Map<String, Object> error(Exception e) {
        return Map.of("success", false, "message", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
    }
    public record StartRequest(String batchId, Collection<Integer> rowNumbers, Integer delaySeconds,
                               Boolean includeManualRows) {}
}
