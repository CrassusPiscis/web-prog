package com.example.webprog.controller;
import com.example.webprog.service.*;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import java.security.Principal;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.*;
@RestController
public class RealtimeController {
 private final DSLContext db;private final StudentEvents events;private final StudentImport importer;private final String secret;
 public RealtimeController(DSLContext db,StudentEvents events,StudentImport importer,@Value("${REALTIME_SERVICE_TOKEN:}") String secret){this.db=db;this.events=events;this.importer=importer;this.secret=secret;}
 @GetMapping("/api/realtime/revision") public Map<String,Long> revision(){return Map.of("revision",events.revision());}
 @PostMapping("/api/realtime/import") public Map<String,Object> apply(@RequestBody StudentImport.Batch body,Principal p){return importer.apply(body,p.getName());}
 @GetMapping("/internal/student-events") public List<Map<String,Object>> events(@RequestHeader(value="X-Service-Token",defaultValue="") String token,@RequestParam(defaultValue="0") long after){
  if(secret.isBlank()||!MessageDigest.isEqual(secret.getBytes(StandardCharsets.UTF_8),token.getBytes(StandardCharsets.UTF_8)))throw new ResponseStatusException(HttpStatus.FORBIDDEN);
  if(after<0)throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
  return db.fetch("SELECT id,action,student_id,student_name,actor,created_at FROM student_outbox WHERE id>? ORDER BY id LIMIT 100",after).intoMaps();
 }
}
