package com.example.webprog.controller;

import com.example.webprog.service.StudentRevisionService;
import com.example.webprog.service.StudentTransferService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api/realtime")
public class RealtimeController {
    private final StudentRevisionService revisions;
    private final StudentTransferService transfer;
    public RealtimeController(StudentRevisionService revisions, StudentTransferService transfer) {
        this.revisions = revisions;
        this.transfer = transfer;
    }
    @GetMapping("/revision")
    public Map<String, Long> revision() { return Map.of("revision", revisions.current()); }
    @GetMapping("/snapshot")
    public StudentTransferService.Snapshot snapshot() { return transfer.snapshot(); }
    @PostMapping("/batch")
    public StudentTransferService.Result batch(@Valid @RequestBody StudentTransferService.Batch batch) {
        return transfer.apply(batch);
    }
}
