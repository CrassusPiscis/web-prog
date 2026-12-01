package com.example.webprog.service;

import com.example.webprog.dto.StudentCreateRequest;
import com.example.webprog.dto.StudentResponse;
import com.example.webprog.exception.BadRequestException;
import com.example.webprog.repository.StudentRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.core.context.SecurityContextHolder;
import java.util.*;

@Service
public class StudentTransferService {
    private final StudentRepository repository;
    private final StudentService students;
    private final StudentRevisionService revisions;
    private final DSLContext db;
    public StudentTransferService(StudentRepository repository, StudentService students, StudentRevisionService revisions, DSLContext db) {
        this.repository = repository; this.students = students; this.revisions = revisions; this.db = db;
    }
    @Transactional
    public Snapshot snapshot() {
        long revision = revisions.lock();
        var rows = repository.snapshot();
        if (rows.size() > 2000) throw new BadRequestException("CSV поддерживает не более 2000 студентов");
        return new Snapshot(revision, rows);
    }
    @Transactional
    public Result apply(Batch batch) {
        long current = revisions.lock();
        String actor = SecurityContextHolder.getContext().getAuthentication().getName();
        var receipt = db.fetchOne("select actor, created_count, updated_count, skipped_count, revision from student_import_receipts where request_id = ?", batch.requestId());
        if (receipt != null) {
            if (!actor.equals(receipt.get("actor", String.class))) throw new Conflict("Идентификатор импорта уже используется");
            return new Result(receipt.get("created_count", Integer.class), receipt.get("updated_count", Integer.class),
                    receipt.get("skipped_count", Integer.class), receipt.get("revision", Long.class));
        }
        if (current != batch.revision()) throw new Conflict("Список изменился после предпросмотра. Выполните предпросмотр снова.");
        Map<Long, StudentResponse> existing = new HashMap<>();
        repository.snapshot().forEach(s -> existing.put(s.isuId(), s));
        Set<Long> seen = new HashSet<>();
        int created = 0, updated = 0, skipped = 0;
        for (var row : batch.rows()) {
            if (!seen.add(row.isuId())) throw new Conflict("Повтор ИСУ в файле: " + row.isuId());
            var old = existing.get(row.isuId());
            if (old == null) { students.createStudent(row); created++; }
            else if (batch.mode().equals("skip")) skipped++;
            else if (batch.mode().equals("update")) { students.replaceStudent(old.id(), row); updated++; }
            else throw new Conflict("ИСУ уже существует: " + row.isuId());
        }
        long revision = revisions.current();
        db.execute("insert into student_import_receipts(request_id, actor, created_count, updated_count, skipped_count, revision) values (?, ?, ?, ?, ?, ?)",
                batch.requestId(), actor, created, updated, skipped, revision);
        return new Result(created, updated, skipped, revision);
    }
    public record Snapshot(long revision, List<StudentResponse> students) {}
    public record Batch(@NotBlank @Pattern(regexp="[a-f0-9-]{36}") String requestId,
                        @Min(0) long revision, @NotNull @Pattern(regexp="reject|skip|update") String mode,
                        @NotEmpty @Size(max=2000) List<@NotNull @Valid StudentCreateRequest> rows) {}
    public record Result(int created, int updated, int skipped, long revision) {}
    public static class Conflict extends RuntimeException {
        public Conflict(String message) { super(message); }
    }
}
