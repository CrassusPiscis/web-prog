package com.example.webprog.controller;

import com.example.webprog.service.StudentEvents;
import com.example.webprog.service.StudentTransferService;
import com.example.webprog.exception.UnauthorizedException;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

@RestController
public class RealtimeController {
    private final StudentEvents events;
    private final StudentTransferService transfer;
    private final String secret;
    public RealtimeController(StudentEvents events, StudentTransferService transfer,
                              @Value("${REALTIME_SERVICE_TOKEN:}") String secret) {
        this.events = events; this.transfer = transfer; this.secret = secret;
    }
    @GetMapping("/api/realtime/revision")
    public Map<String, Long> revision() { return Map.of("revision", events.revision()); }
    @GetMapping("/api/realtime/snapshot")
    public StudentTransferService.Snapshot snapshot() { return transfer.snapshot(); }
    @PostMapping("/api/realtime/batch")
    public StudentTransferService.Result batch(@Valid @RequestBody StudentTransferService.Batch batch) { return transfer.apply(batch); }
    @GetMapping("/internal/student-events")
    public List<StudentEvents.Event> outbox(@RequestHeader(value="X-Service-Token", defaultValue="") String token,
                                          @RequestParam(defaultValue="0") long after) {
        if (secret.isBlank() || !MessageDigest.isEqual(secret.getBytes(StandardCharsets.UTF_8), token.getBytes(StandardCharsets.UTF_8)))
            throw new UnauthorizedException("Недопустимое служебное подключение");
        return events.after(Math.max(0, after));
    }
}
